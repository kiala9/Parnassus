import type {
  AgentMessage,
  AgentReasoningEffort,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
} from '@muses/writing-core'
import type { ToolCall } from '@earendil-works/pi-ai'
import type {
  FoundationCommentResolution,
  FoundationInterviewV1,
} from '../../shared/session'
import {
  FOUNDATION_BRIEF_V2_TOOLS,
  FOUNDATION_BRIEF_V3_COMMENT_TOOLS,
  FOUNDATION_BRIEF_V3_SYNTHESIS_TOOLS,
  FOUNDATION_BRIEF_TOOLS,
  FOUNDATION_INTERVIEW_TOOLS,
  FOUNDATION_READY_TOOLS,
  FoundationBriefV2DraftParamsSchema,
  FoundationBriefV3DraftParamsSchema,
  FoundationBriefV3SynthesisParamsSchema,
  FoundationCommentResolutionsV3ParamsSchema,
  FoundationEvidenceQueryParamsSchema,
  FoundationEvidenceReadParamsSchema,
  addFoundationUsage,
  buildFoundationBriefMessages,
  buildFoundationBriefV2Messages,
  buildFoundationBriefV3CommentResolutionMessages,
  buildFoundationBriefV3SynthesisMessages,
  buildFoundationMessages,
  buildFoundationReadinessMessages,
  foundationCommentWorkItems,
  foundationBriefV2DraftTool,
  foundationBriefV3DraftTool,
  foundationCommentResolutionsV3Tool,
  foundationEvidenceQueryTool,
  foundationEvidenceReadTool,
  parseFoundationToolCall,
  type ParsedFoundationToolCall,
} from '../sessions/foundation-interview'
import {
  queryFoundationEvidence,
  readFoundationEvidence,
  type FoundationEvidenceHit,
} from '../sessions/foundation-evidence'
import { streamWithStallGuard } from './streaming-turn'

export class FoundationCallError extends Error {
  constructor(
    message: string,
    readonly interview: FoundationInterviewV1,
  ) {
    super(message)
    this.name = 'FoundationCallError'
  }
}

/** Bound raw archive disclosure across the entire V3 comment phase, not per LLM turn. */
export const FOUNDATION_BRIEF_V3_COMMENT_MAX_RETRIEVAL_CALLS = 3
export const FOUNDATION_BRIEF_V3_COMMENT_MAX_DISCLOSED_HITS = 8

export async function runFoundationModelCall(input: {
  runtime: AgentRuntime
  interview: FoundationInterviewV1
  action: string
  expected: 'interview' | 'readiness' | 'brief' | 'fusion'
  route: AgentRuntimeRequest['route']
  reasoningEffort?: AgentReasoningEffort
  signal?: AbortSignal
  validateParsed?: (parsed: ParsedFoundationToolCall) => void
}): Promise<{
  parsed: ParsedFoundationToolCall
  result: AgentRuntimeResult
  interview: FoundationInterviewV1
}> {
  let interview = input.interview
  let lastError = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const action = attempt === 0
      ? input.action
      : `${input.action}\n上一次工具输出无效：${lastError}。这是唯一一次修复机会；必须调用一个合法工具。`
    const result = await streamWithStallGuard(
      input.runtime,
      {
        agent: 'chat',
        stage: 'chat',
        bookId: 'scratch',
        messages: input.expected === 'brief'
          ? buildFoundationBriefMessages(interview)
          : input.expected === 'readiness'
            ? buildFoundationReadinessMessages(interview, { repair: attempt > 0 })
            : buildFoundationMessages(interview, action),
        route: input.route,
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
        tools: input.expected === 'brief'
          ? FOUNDATION_BRIEF_TOOLS
          : input.expected === 'readiness'
            ? FOUNDATION_READY_TOOLS
            : FOUNDATION_INTERVIEW_TOOLS,
        toolChoice: 'required',
        cacheBoundaryMessageIndex: 0,
        ...(input.signal ? { signal: input.signal } : {}),
      },
      {},
    )
    interview = addFoundationUsage(interview, result)
    const calls = result.toolCalls ?? []
    if (calls.length === 1) {
      try {
        const parsed = parseFoundationToolCall(calls[0]!, input.expected)
        input.validateParsed?.(parsed)
        return {
          parsed,
          result,
          interview,
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
      }
    } else {
      lastError = calls.length === 0
        ? '模型没有调用工具'
        : `模型调用了 ${calls.length} 个工具，预期恰好 1 个`
    }
  }
  throw new FoundationCallError(`立项访谈工具输出无效：${lastError}`, interview)
}

function describeCalls(calls: readonly ToolCall[]): string {
  return calls.map((call) => `[tool ${call.name}] ${JSON.stringify(call.arguments)}`).join('\n')
}

export async function runFoundationBriefToolLoop(input: {
  runtime: AgentRuntime
  interview: FoundationInterviewV1
  basisFingerprint: string
  route: AgentRuntimeRequest['route']
  reasoningEffort?: AgentReasoningEffort
  signal?: AbortSignal
  onUsage?: (result: AgentRuntimeResult) => void
  validateFinal?: (
    value: ReturnType<typeof FoundationBriefV2DraftParamsSchema.parse>,
    disclosedRefs: ReadonlySet<string>,
  ) => void
}): Promise<{
  value: ReturnType<typeof FoundationBriefV2DraftParamsSchema.parse>
  interview: FoundationInterviewV1
  disclosedRefs: ReadonlySet<string>
}> {
  const archive = input.interview.evidenceArchive
  if (!archive) throw new FoundationCallError('Foundation V2 缺少证据档案', input.interview)
  let interview = input.interview
  const messages = buildFoundationBriefV2Messages(interview, input.basisFingerprint)
  const disclosedRefs = new Set<string>()
  let retrievalRounds = 0
  let finalRepairUsed = false
  let protocolRepairUsed = false

  const recordHits = (hits: readonly FoundationEvidenceHit[]): void => {
    for (const hit of hits) {
      disclosedRefs.add(`${hit.ref.artifactId}:${hit.ref.excerptHash}`)
    }
  }

  for (let round = 1; round <= 6; round++) {
    const result = await streamWithStallGuard(
      input.runtime,
      {
        agent: 'chat',
        stage: 'chat',
        bookId: 'scratch',
        messages,
        route: input.route,
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
        tools: FOUNDATION_BRIEF_V2_TOOLS,
        toolChoice: 'required',
        cacheBoundaryMessageIndex: 0,
        ...(input.signal ? { signal: input.signal } : {}),
      },
      {},
    )
    interview = addFoundationUsage(interview, result)
    input.onUsage?.(result)
    const calls = result.toolCalls ?? []
    if (calls.length === 0) {
      if (protocolRepairUsed) {
        throw new FoundationCallError('Foundation Brief V2 模型连续两次没有调用工具', interview)
      }
      protocolRepairUsed = true
      messages.push({ role: 'assistant', content: result.content })
      messages.push({ role: 'user', content: '必须调用检索工具或 submit_foundation_brief_v2，不要只输出文字。' })
      continue
    }
    messages.push({
      role: 'assistant',
      content: [result.content, describeCalls(calls)].filter(Boolean).join('\n\n'),
    })

    const finalCalls = calls.filter((call) => call.name === foundationBriefV2DraftTool.name)
    if (finalCalls.length > 0) {
      if (calls.length !== 1 || finalCalls.length !== 1) {
        if (finalRepairUsed) {
          throw new FoundationCallError('最终 Brief 工具必须单独且恰好调用一次', interview)
        }
        finalRepairUsed = true
        messages.push({
          role: 'user',
          content: '最终提交必须单独调用一次 submit_foundation_brief_v2；这是唯一一次修复机会。',
        })
        continue
      }
      try {
        const value = FoundationBriefV2DraftParamsSchema.parse(finalCalls[0]!.arguments)
        input.validateFinal?.(value, disclosedRefs)
        return {
          value,
          interview,
          disclosedRefs,
        }
      } catch (error) {
        if (finalRepairUsed) {
          throw new FoundationCallError(
            `Foundation Brief V2 工具输出无效：${error instanceof Error ? error.message : String(error)}`,
            interview,
          )
        }
        finalRepairUsed = true
        messages.push({
          role: 'user',
          content: `最终工具 Schema 无效：${error instanceof Error ? error.message : String(error)}。这是唯一一次修复机会。`,
        })
        continue
      }
    }

    const retrievalCalls = calls.filter((call) =>
      call.name === foundationEvidenceQueryTool.name || call.name === foundationEvidenceReadTool.name)
    if (retrievalCalls.length !== calls.length) {
      if (protocolRepairUsed) {
        throw new FoundationCallError('Foundation Brief V2 模型连续返回未知或混合工具', interview)
      }
      protocolRepairUsed = true
      messages.push({ role: 'user', content: '出现未知工具。只允许检索工具或最终 Brief 工具。' })
      continue
    }
    if (retrievalRounds >= 3) {
      messages.push({
        role: 'user',
        content: '检索预算已经用尽。对仍无证据的 comment 标记 unresolved，并立即提交最终 Brief。',
      })
      continue
    }
    retrievalRounds += 1
    for (const call of retrievalCalls) {
      try {
        const output = call.name === foundationEvidenceQueryTool.name
          ? queryFoundationEvidence(archive, FoundationEvidenceQueryParamsSchema.parse(call.arguments))
          : {
              hits: readFoundationEvidence(
                archive,
                FoundationEvidenceReadParamsSchema.parse(call.arguments).artifactIds,
              ),
            }
        recordHits(output.hits)
        messages.push({
          role: 'user',
          content: `[tool ${call.name} result]\n${JSON.stringify(output)}`,
        })
      } catch (error) {
        messages.push({
          role: 'user',
          content: `[tool ${call.name} result]\nERROR: ${error instanceof Error ? error.message : String(error)}`,
        })
      }
    }
  }
  throw new FoundationCallError('Foundation Brief V2 检索循环超过最大轮数', interview)
}

/**
 * V3 has two deliberately separated phases:
 *
 * 1. bounded archive retrieval resolves author comments and may see raw bodies;
 * 2. a clean synthesis call sees only host-validated supplements and the
 *    canonical ledger. It never inherits raw evidence or comment text.
 *
 * This keeps V2's retrieval behavior intact while preventing V3 source-only
 * facts from being laundered into a derived claim by attaching a decisionRef.
 */
export async function runFoundationBriefV3ToolLoop(input: {
  runtime: AgentRuntime
  interview: FoundationInterviewV1
  basisFingerprint: string
  route: AgentRuntimeRequest['route']
  reasoningEffort?: AgentReasoningEffort
  signal?: AbortSignal
  onUsage?: (result: AgentRuntimeResult) => void
  /**
   * Main validates disclosure, exact snapshots, and evidence authority before
   * any resolution can enter the clean synthesis workset.
   */
  validateCommentResolutions: (
    value: ReturnType<typeof FoundationCommentResolutionsV3ParamsSchema.parse>['commentResolutions'],
    disclosedRefs: ReadonlySet<string>,
  ) => readonly FoundationCommentResolution[]
  validateFinal?: (
    value: ReturnType<typeof FoundationBriefV3DraftParamsSchema.parse>,
    disclosedRefs: ReadonlySet<string>,
  ) => void
}): Promise<{
  value: ReturnType<typeof FoundationBriefV3DraftParamsSchema.parse>
  interview: FoundationInterviewV1
  disclosedRefs: ReadonlySet<string>
}> {
  const archive = input.interview.evidenceArchive
  if (!archive) throw new FoundationCallError('Foundation Brief V3 缺少证据档案', input.interview)
  let interview = input.interview
  const disclosedRefs = new Set<string>()

  const recordHits = (hits: readonly FoundationEvidenceHit[]): void => {
    for (const hit of hits) {
      disclosedRefs.add(`${hit.ref.artifactId}:${hit.ref.excerptHash}`)
    }
  }

  const execute = async (
    messages: AgentMessage[],
    tools: NonNullable<AgentRuntimeRequest['tools']>,
  ): Promise<AgentRuntimeResult> => {
    const result = await streamWithStallGuard(
      input.runtime,
      {
        agent: 'chat',
        stage: 'chat',
        bookId: 'scratch',
        messages,
        route: input.route,
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
        tools,
        toolChoice: 'required',
        cacheBoundaryMessageIndex: 0,
        ...(input.signal ? { signal: input.signal } : {}),
      },
      {},
    )
    interview = addFoundationUsage(interview, result)
    input.onUsage?.(result)
    return result
  }

  // Returned to Main solely as exact archive-backed audit receipts. The clean
  // synthesis workset below receives `validatedResolutions`, never this raw
  // tool payload or its excerpt snapshots.
  let rawCommentResolutions: ReturnType<typeof FoundationCommentResolutionsV3ParamsSchema.parse>['commentResolutions'] = []
  let validatedResolutions: readonly FoundationCommentResolution[] = []

  if (foundationCommentWorkItems(interview).length > 0) {
    const messages = buildFoundationBriefV3CommentResolutionMessages(
      interview,
      input.basisFingerprint,
    )
    let retrievalRounds = 0
    let retrievalCallsUsed = 0
    let disclosedHitCount = 0
    let finalRepairUsed = false
    let protocolRepairUsed = false
    let resolved = false

    for (let round = 1; round <= 6; round++) {
      const result = await execute(messages, FOUNDATION_BRIEF_V3_COMMENT_TOOLS)
      const calls = result.toolCalls ?? []
      if (calls.length === 0) {
        if (protocolRepairUsed) {
          throw new FoundationCallError('Foundation Brief V3 comment 阶段连续两次没有调用工具', interview)
        }
        protocolRepairUsed = true
        messages.push({ role: 'assistant', content: result.content })
        messages.push({ role: 'user', content: '必须调用检索工具或 resolve_foundation_comments_v3，不要只输出文字。' })
        continue
      }
      messages.push({
        role: 'assistant',
        content: [result.content, describeCalls(calls)].filter(Boolean).join('\n\n'),
      })

      const resolutionCalls = calls.filter((call) =>
        call.name === foundationCommentResolutionsV3Tool.name)
      if (resolutionCalls.length > 0) {
        if (calls.length !== 1 || resolutionCalls.length !== 1) {
          if (finalRepairUsed) {
            throw new FoundationCallError('comment 提交工具必须单独且恰好调用一次', interview)
          }
          finalRepairUsed = true
          messages.push({
            role: 'user',
            content: 'comment 提交必须单独调用一次 resolve_foundation_comments_v3；这是唯一一次修复机会。',
          })
          continue
        }
        try {
          const value = FoundationCommentResolutionsV3ParamsSchema.parse(resolutionCalls[0]!.arguments)
          validatedResolutions = input.validateCommentResolutions(value.commentResolutions, disclosedRefs)
          rawCommentResolutions = value.commentResolutions
          resolved = true
          break
        } catch (error) {
          if (finalRepairUsed) {
            throw new FoundationCallError(
              `Foundation Brief V3 comment 工具输出无效：${error instanceof Error ? error.message : String(error)}`,
              interview,
            )
          }
          finalRepairUsed = true
          messages.push({
            role: 'user',
            content: `comment 工具 Schema 或证据门无效：${error instanceof Error ? error.message : String(error)}。这是唯一一次修复机会。`,
          })
          continue
        }
      }

      const retrievalCalls = calls.filter((call) =>
        call.name === foundationEvidenceQueryTool.name || call.name === foundationEvidenceReadTool.name)
      if (retrievalCalls.length !== calls.length) {
        if (protocolRepairUsed) {
          throw new FoundationCallError('Foundation Brief V3 comment 阶段连续返回未知或混合工具', interview)
        }
        protocolRepairUsed = true
        messages.push({ role: 'user', content: '出现未知工具。只允许检索工具或 comment 提交工具。' })
        continue
      }
      if (
        retrievalRounds >= 3
        || retrievalCallsUsed >= FOUNDATION_BRIEF_V3_COMMENT_MAX_RETRIEVAL_CALLS
        || disclosedHitCount >= FOUNDATION_BRIEF_V3_COMMENT_MAX_DISCLOSED_HITS
      ) {
        messages.push({
          role: 'user',
          content: '检索预算已经用尽（最多 '
            + String(FOUNDATION_BRIEF_V3_COMMENT_MAX_RETRIEVAL_CALLS)
            + ' 次调用、'
            + String(FOUNDATION_BRIEF_V3_COMMENT_MAX_DISCLOSED_HITS)
            + ' 条摘录）。对仍无证据的 comment 标记 unresolved，并立即提交 comment 结论。',
        })
        continue
      }
      retrievalRounds += 1
      const retrievalCallsBefore = retrievalCallsUsed
      for (const call of retrievalCalls) {
        if (
          retrievalCallsUsed >= FOUNDATION_BRIEF_V3_COMMENT_MAX_RETRIEVAL_CALLS
          || disclosedHitCount >= FOUNDATION_BRIEF_V3_COMMENT_MAX_DISCLOSED_HITS
        ) break
        retrievalCallsUsed += 1
        try {
          const output: { hits: FoundationEvidenceHit[]; nextCursor?: number } = call.name === foundationEvidenceQueryTool.name
            ? queryFoundationEvidence(archive, FoundationEvidenceQueryParamsSchema.parse(call.arguments))
            : {
                hits: readFoundationEvidence(
                  archive,
                  FoundationEvidenceReadParamsSchema.parse(call.arguments).artifactIds,
                ),
              }
          const disclosedHits = output.hits.slice(
            0,
            FOUNDATION_BRIEF_V3_COMMENT_MAX_DISCLOSED_HITS - disclosedHitCount,
          )
          disclosedHitCount += disclosedHits.length
          recordHits(disclosedHits)
          messages.push({
            role: 'user',
            content: '[tool ' + call.name + ' result]\n' + JSON.stringify({
              hits: disclosedHits,
              ...(output.nextCursor !== undefined && disclosedHits.length === output.hits.length
                ? { nextCursor: output.nextCursor }
                : {}),
            }),
          })
        } catch (error) {
          messages.push({
            role: 'user',
            content: `[tool ${call.name} result]\nERROR: ${error instanceof Error ? error.message : String(error)}`,
          })
        }
      }
      if (
        retrievalCallsUsed - retrievalCallsBefore < retrievalCalls.length
        && (
          retrievalCallsUsed >= FOUNDATION_BRIEF_V3_COMMENT_MAX_RETRIEVAL_CALLS
          || disclosedHitCount >= FOUNDATION_BRIEF_V3_COMMENT_MAX_DISCLOSED_HITS
        )
      ) {
        messages.push({
          role: 'user',
          content: '本轮其余检索请求未执行：V3 comment 阶段最多披露 '
            + String(FOUNDATION_BRIEF_V3_COMMENT_MAX_RETRIEVAL_CALLS)
            + ' 次调用和 '
            + String(FOUNDATION_BRIEF_V3_COMMENT_MAX_DISCLOSED_HITS)
            + ' 条摘录。对仍无证据的 comment 标记 unresolved，并立即提交 comment 结论。',
        })
      }
    }
    if (!resolved) {
      throw new FoundationCallError('Foundation Brief V3 comment 检索循环超过最大轮数', interview)
    }
  } else {
    validatedResolutions = input.validateCommentResolutions([], disclosedRefs)
  }

  const synthesisMessages = buildFoundationBriefV3SynthesisMessages(
    interview,
    input.basisFingerprint,
    validatedResolutions,
  )
  let synthesisRepairUsed = false
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await execute(synthesisMessages, FOUNDATION_BRIEF_V3_SYNTHESIS_TOOLS)
    const calls = result.toolCalls ?? []
    const finalCalls = calls.filter((call) => call.name === foundationBriefV3DraftTool.name)
    if (calls.length === 1 && finalCalls.length === 1) {
      try {
        const synthesis = FoundationBriefV3SynthesisParamsSchema.parse(finalCalls[0]!.arguments)
        const value = FoundationBriefV3DraftParamsSchema.parse({
          synthesis: synthesis.synthesis,
          commentResolutions: rawCommentResolutions,
        })
        input.validateFinal?.(value, disclosedRefs)
        return { value, interview, disclosedRefs }
      } catch (error) {
        if (synthesisRepairUsed) {
          throw new FoundationCallError(
            `Foundation Brief V3 synthesis 工具输出无效：${error instanceof Error ? error.message : String(error)}`,
            interview,
          )
        }
        synthesisRepairUsed = true
        synthesisMessages.push({
          role: 'assistant',
          content: [result.content, describeCalls(calls)].filter(Boolean).join('\n\n'),
        })
        synthesisMessages.push({
          role: 'user',
          content: `最终 synthesis 工具 Schema 或约束无效：${error instanceof Error ? error.message : String(error)}。这是唯一一次修复机会。`,
        })
        continue
      }
    }
    if (synthesisRepairUsed) {
      throw new FoundationCallError('Foundation Brief V3 synthesis 必须单独且恰好调用一次 submit_foundation_brief_v3', interview)
    }
    synthesisRepairUsed = true
    synthesisMessages.push({
      role: 'assistant',
      content: [result.content, describeCalls(calls)].filter(Boolean).join('\n\n'),
    })
    synthesisMessages.push({
      role: 'user',
      content: '最终 synthesis 必须单独调用一次 submit_foundation_brief_v3；这是唯一一次修复机会。',
    })
  }
  throw new FoundationCallError('Foundation Brief V3 synthesis 超过修复次数', interview)
}
