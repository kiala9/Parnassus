import type {
  AgentReasoningEffort,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
} from '@muses/writing-core'
import type { ToolCall } from '@earendil-works/pi-ai'
import type { FoundationInterviewV1 } from '../../shared/session'
import {
  FOUNDATION_BRIEF_V2_TOOLS,
  FOUNDATION_BRIEF_TOOLS,
  FOUNDATION_INTERVIEW_TOOLS,
  FoundationBriefV2DraftParamsSchema,
  FoundationEvidenceQueryParamsSchema,
  FoundationEvidenceReadParamsSchema,
  addFoundationUsage,
  buildFoundationBriefMessages,
  buildFoundationBriefV2Messages,
  buildFoundationMessages,
  foundationBriefV2DraftTool,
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

export async function runFoundationModelCall(input: {
  runtime: AgentRuntime
  interview: FoundationInterviewV1
  action: string
  expected: 'interview' | 'brief' | 'fusion'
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
          : buildFoundationMessages(interview, action),
        route: input.route,
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
        tools: input.expected === 'brief'
          ? FOUNDATION_BRIEF_TOOLS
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
