import { createHash } from 'node:crypto'
import type { ToolCall } from '@earendil-works/pi-ai'
import {
  askUserQuestionTool,
  AskQuestionOptionSchema,
  AskUserQuestionParamsSchema,
  defineToolDefinition,
  toPiAiTool,
  type AskUserQuestionParams,
} from '@muses/writing-tools'
import type {
  AgentMessage,
  AgentRuntimeResult,
} from '@muses/writing-core'
import { genId, nowIso } from '@muses/writing-core'
import * as z from 'zod'
import type {
  AskQuestionSegment,
  AskQuestionResponse,
  ChatMessage,
  FoundationAnchorDecision,
  FoundationAnchorKey,
  FoundationBriefAnchor,
  FoundationBriefV1,
  FoundationFusionDraft,
  FoundationFusionGeneration,
  FoundationFusionProvenance,
  FoundationFusionStrategy,
  FoundationInterviewV1,
  FoundationUsageTotals,
  ReasoningEffort,
} from '../../shared/session'
import {
  FOUNDATION_ANCHOR_KEYS,
  FOUNDATION_FUSION_STRATEGIES,
} from '../../shared/session'
import { foldEditorAttachments } from './fold-attachments'
import { messageContentForModel } from '../oracle/oracle-context'

export const FOUNDATION_ANCHOR_LABELS: Record<FoundationAnchorKey, string> = {
  premise_hook: '前提钩子',
  protagonist_core: '主角身份与欲望',
  conflict_mechanism: '冲突机制',
  win_loss_conditions: '胜负条件',
  irreversible_cost: '不可逆代价',
  long_term_opponent: '长期对手',
  escalation_engine: '连载升级引擎',
  emotional_promise: '情绪承诺与最终去向',
}

const FoundationReadyParamsSchema = z.object({
  readinessRationale: z.string().min(1),
  unresolved: z.array(z.enum(FOUNDATION_ANCHOR_KEYS)).default([]),
  conflicts: z.array(z.string().min(1)).default([]),
}).strict()

const FoundationBriefDraftParamsSchema = z.object({
  sourceSummary: z.string().min(1),
  narrativeSummary: z.string().min(1),
}).strict()

const FoundationFusionCandidateParamsSchema = AskQuestionOptionSchema
  .omit({ slotId: true })
  .extend({
    structureLabel: z.string().min(1),
    consequence: z.string().min(1),
  })
  .strict()

const FoundationFusionParamsSchema = z.object({
  questionId: z.string().min(1),
  revision: z.number().int().positive(),
  candidates: z.array(FoundationFusionCandidateParamsSchema).min(1).max(3),
}).strict()

export const foundationReadyTool = defineToolDefinition({
  name: 'propose_foundation_ready',
  description: '当立项锚点已经足以支撑立项时，提交可立项建议、未决项和冲突。',
  params: FoundationReadyParamsSchema,
})

export const foundationBriefDraftTool = defineToolDefinition({
  name: 'submit_foundation_brief',
  description: '根据已经确认的锚点账本，生成来源摘要和连贯的立项摘要。不得改写或遗漏账本中的明确决定。',
  params: FoundationBriefDraftParamsSchema,
})

export const foundationFusionTool = defineToolDefinition({
  name: 'submit_foundation_fusion',
  description:
    '按作者指定的有序来源、融合关系和补充说明，提交调用指令要求数量的真正不同融合候选（1–3 张）。不得改写原始卡，也不得输出普通文字。',
  params: FoundationFusionParamsSchema,
})

export const FOUNDATION_INTERVIEW_TOOLS = [
  toPiAiTool(askUserQuestionTool),
  toPiAiTool(foundationReadyTool),
  toPiAiTool(foundationFusionTool),
]

export const FOUNDATION_BRIEF_TOOLS = [
  toPiAiTool(foundationBriefDraftTool),
]

const EMPTY_USAGE: FoundationUsageTotals = {
  calls: 0,
  promptTokens: 0,
  completionTokens: 0,
  costReportedCalls: 0,
  cacheReadReportedCalls: 0,
  cacheWriteReportedCalls: 0,
}

function emptyAnchors(): Record<FoundationAnchorKey, FoundationAnchorDecision> {
  return Object.fromEntries(
    FOUNDATION_ANCHOR_KEYS.map((key) => [
      key,
      { key, label: FOUNDATION_ANCHOR_LABELS[key], status: 'unanswered' },
    ]),
  ) as Record<FoundationAnchorKey, FoundationAnchorDecision>
}

function sourceContent(message: ChatMessage): string {
  if (message.role === 'user') {
    return foldEditorAttachments(message.content, message.metadata?.attachments)
  }
  return messageContentForModel(message)
}

export function snapshotFoundationSource(messages: readonly ChatMessage[]): {
  sourceSnapshot: string
  sourceHash: string
  sourceMessageIds: string[]
} {
  const active = messages
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .filter((message) =>
      !message.segments?.some(
        (segment) => segment.kind === 'askQuestion' && segment.interviewId !== undefined,
      ))
    .slice(-40)
  const sourceSnapshot = active
    .map((message) => `[${message.role}]\n${sourceContent(message)}`)
    .join('\n\n')
    .trim() || '（当前 Scratch 尚无其他材料）'
  return {
    sourceSnapshot,
    sourceHash: createHash('sha256').update(sourceSnapshot).digest('hex'),
    sourceMessageIds: active.map((message) => message.id),
  }
}

export function createFoundationInterview(input: {
  messages: readonly ChatMessage[]
  providerId: string
  modelSlug: string
  reasoningLevel?: ReasoningEffort
}): FoundationInterviewV1 {
  const source = snapshotFoundationSource(input.messages)
  const now = nowIso()
  const cacheLineageId = genId('cache')
  return {
    version: 1,
    id: genId('foundation'),
    status: 'active',
    ...source,
    model: {
      providerId: input.providerId,
      modelSlug: input.modelSlug,
      ...(input.reasoningLevel ? { reasoningLevel: input.reasoningLevel } : {}),
    },
    cacheLineageId,
    anchors: emptyAnchors(),
    negativePreferences: [],
    usage: EMPTY_USAGE,
    interactionMode: { kind: 'explore' },
    usageLineages: [{
      id: cacheLineageId,
      providerId: input.providerId,
      modelSlug: input.modelSlug,
      usage: EMPTY_USAGE,
      createdAt: now,
    }],
    createdAt: now,
    updatedAt: now,
  }
}

export function normalizeFoundationFusionDraft(
  segment: Pick<AskQuestionSegment, 'options'>,
  draft: FoundationFusionDraft,
  options: { requireReady?: boolean } = {},
): FoundationFusionDraft {
  if (!Array.isArray(draft.sourceOptionIds)) {
    throw new Error('Fusion 来源必须是有序卡片 ID 列表')
  }
  const sourceOptionIds = draft.sourceOptionIds.map((id) => {
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error('Fusion 来源包含无效卡片 ID')
    }
    return id
  })
  if (sourceOptionIds.length > 3) throw new Error('Fusion 最多选择三张来源卡')
  if (options.requireReady && sourceOptionIds.length < 2) {
    throw new Error('Fusion 至少需要两张来源卡')
  }
  if (new Set(sourceOptionIds).size !== sourceOptionIds.length) {
    throw new Error('Fusion 来源卡不能重复')
  }
  const knownOptionIds = new Set(segment.options.map((option) => option.id))
  const unknown = sourceOptionIds.find((id) => !knownOptionIds.has(id))
  if (unknown) throw new Error(`Fusion 来源卡不存在或已经失效：${unknown}`)
  // 旧存档的 explore（探索三种结构）已更名为 free（自由融合）
  const strategy = (draft.strategy as string) === 'explore'
    ? 'free' as const
    : draft.strategy
  if (!Object.prototype.hasOwnProperty.call(FOUNDATION_FUSION_STRATEGIES, strategy)) {
    throw new Error(`未知 Fusion 关系：${String(draft.strategy)}`)
  }
  const instruction = draft.instruction?.trim()
  return {
    sourceOptionIds,
    strategy,
    ...(instruction ? { instruction } : {}),
  }
}

export function foundationFusionInputFingerprint(
  segment: Pick<AskQuestionSegment, 'options'>,
  draft: FoundationFusionDraft,
): string {
  const normalized = normalizeFoundationFusionDraft(segment, draft)
  const byId = new Map(segment.options.map((option) => [option.id, option]))
  const sourceOptions = normalized.sourceOptionIds.map((id) => {
    const option = byId.get(id)
    if (!option) throw new Error(`Fusion 来源卡不存在或已经失效：${id}`)
    return {
      id: option.id,
      label: option.label,
      description: option.description,
      ...(option.consequence ? { consequence: option.consequence } : {}),
      ...(option.slotId ? { slotId: option.slotId } : {}),
    }
  })
  return createHash('sha256').update(JSON.stringify({
    sourceOptions,
    strategy: normalized.strategy,
    instruction: normalized.instruction ?? '',
  })).digest('hex')
}

export function foundationFusionGenerationIsCurrent(
  segment: Pick<AskQuestionSegment, 'options' | 'foundationFusion'>,
): boolean {
  const fusion = segment.foundationFusion
  if (!fusion?.generation) return false
  if (fusion.generation.stale) return false
  try {
    return foundationFusionInputFingerprint(segment, fusion.draft)
      === fusion.generation.inputFingerprint
  } catch {
    return false
  }
}

export function foundationFusionProvenance(
  generation: FoundationFusionGeneration,
): FoundationFusionProvenance {
  return {
    generation: generation.generation,
    sourceOptions: generation.sourceOptions.map((option) => ({ ...option })),
    strategy: generation.strategy,
    ...(generation.instruction ? { instruction: generation.instruction } : {}),
  }
}

function anchorLedger(interview: FoundationInterviewV1): unknown {
  return FOUNDATION_ANCHOR_KEYS.map((key) => {
    const anchor = interview.anchors[key]
    return {
      key,
      label: anchor.label,
      status: anchor.status,
      ...(anchor.option ? { option: anchor.option } : {}),
      ...(anchor.customText ? { customText: anchor.customText } : {}),
      ...(anchor.reason ? { reason: anchor.reason } : {}),
      ...(anchor.fusion ? { fusion: anchor.fusion } : {}),
      ...(anchor.reviewReason ? { reviewReason: anchor.reviewReason } : {}),
    }
  })
}

const FOUNDATION_SYSTEM_PROMPT = `你正在主持中文网文立项访谈。必须通过提供的工具行动，不要输出普通说明文字。

八个核心锚点：前提钩子、主角身份与欲望、冲突机制、胜负条件、不可逆代价、长期对手、连载升级引擎、情绪承诺与最终去向。

规则：
1. 一次只问一道题。动态选择最值得先确定的未回答或 needs_review 锚点。
2. 调用 ask_user_question(mode="new") 时必须给恰好三张候选；每张包含短标题、可操作的机制描述、长期影响或代价。anchorKey 必须使用账本中的英文 key。
3. 候选要彼此真正不同，不能只是措辞变化；必须尊重已确认答案和否定偏好。
4. 若动作是 reroll，只调用 ask_user_question(mode="reroll")，只返回请求的 slotId。
5. 只有当前动作明确要求 Fusion 时，才调用 submit_foundation_fusion；必须严格尊重作者给定的 A → B → C 顺序、融合关系和原文说明。
6. 回改早期锚点时，在下一次 new 问题的 impactReview 中列出真正受影响的其他锚点及原因；不要把所有下游项一律推倒。
7. 仅当所有适用锚点均已回答且没有 needs_review，或你能明确说明未决项为何不阻碍立项时，调用 propose_foundation_ready。
8. 不得写 Bible，不得调用章节 pipeline。`

export function buildFoundationMessages(
  interview: FoundationInterviewV1,
  action: string,
): AgentMessage[] {
  return [
    { role: 'system', content: FOUNDATION_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `<foundation_source hash="${interview.sourceHash}">\n${interview.sourceSnapshot}\n</foundation_source>`,
    },
    {
      role: 'user',
      content: [
        `<foundation_ledger interview="${interview.id}" cache_lineage="${interview.cacheLineageId}">`,
        JSON.stringify({
          anchors: anchorLedger(interview),
          negativePreferences: interview.negativePreferences,
        }),
        '</foundation_ledger>',
        `<current_action>${action}</current_action>`,
      ].join('\n'),
    },
  ]
}

export function buildFoundationBriefMessages(
  interview: FoundationInterviewV1,
): AgentMessage[] {
  return [
    {
      role: 'system',
      content:
        '你负责把已确认的立项账本收束为简洁摘要。必须调用 submit_foundation_brief；不得添加账本没有的事实，不得隐藏 unresolved。',
    },
    {
      role: 'user',
      content: `<foundation_source hash="${interview.sourceHash}">\n${interview.sourceSnapshot}\n</foundation_source>`,
    },
    {
      role: 'user',
      content: JSON.stringify({
        anchors: anchorLedger(interview),
        negativePreferences: interview.negativePreferences,
        unresolved: unresolvedAnchors(interview),
      }),
    },
  ]
}

export type ParsedFoundationToolCall =
  | { kind: 'question'; value: AskUserQuestionParams }
  | {
      kind: 'ready'
      value: z.infer<typeof FoundationReadyParamsSchema>
    }
  | {
      kind: 'brief'
      value: z.infer<typeof FoundationBriefDraftParamsSchema>
    }
  | {
      kind: 'fusion'
      value: z.infer<typeof FoundationFusionParamsSchema>
    }

export function validateFoundationFusionResult(input: {
  value: Extract<ParsedFoundationToolCall, { kind: 'fusion' }>['value']
  questionId: string
  revision: number
  sourceOptionIds: ReadonlySet<string>
  strategy: FoundationFusionStrategy
  expectedCandidateCount?: number
  enforceDistinctStructures?: boolean
}): void {
  if (
    input.value.questionId !== input.questionId
    || input.value.revision !== input.revision
  ) {
    throw new Error('Fusion 返回了错误的问题或 revision')
  }
  const candidateIds = input.value.candidates.map((candidate) => candidate.id)
  const expectedCandidateCount = input.expectedCandidateCount ?? 3
  if (input.value.candidates.length !== expectedCandidateCount) {
    throw new Error(`Fusion 必须返回 ${expectedCandidateCount} 张候选`)
  }
  if (
    new Set(candidateIds).size !== candidateIds.length
    || candidateIds.some((id) => input.sourceOptionIds.has(id))
  ) {
    throw new Error('Fusion 候选 ID 重复或与原始卡冲突')
  }
  if (
    (input.enforceDistinctStructures ?? input.strategy === 'free')
    && new Set(
      input.value.candidates.map((candidate) =>
        candidate.structureLabel.trim().toLocaleLowerCase(),
      ),
    ).size !== input.value.candidates.length
  ) {
    throw new Error('自由融合的三张 Fusion 候选必须使用不同关系结构')
  }
}

export function parseFoundationToolCall(
  call: ToolCall,
  expected: 'interview' | 'brief' | 'fusion',
): ParsedFoundationToolCall {
  if (expected === 'brief') {
    if (call.name !== foundationBriefDraftTool.name) {
      throw new Error(`Expected ${foundationBriefDraftTool.name}, got ${call.name}`)
    }
    return { kind: 'brief', value: FoundationBriefDraftParamsSchema.parse(call.arguments) }
  }
  if (expected === 'fusion') {
    if (call.name !== foundationFusionTool.name) {
      throw new Error(`Expected ${foundationFusionTool.name}, got ${call.name}`)
    }
    return { kind: 'fusion', value: FoundationFusionParamsSchema.parse(call.arguments) }
  }
  if (call.name === askUserQuestionTool.name) {
    return { kind: 'question', value: AskUserQuestionParamsSchema.parse(call.arguments) }
  }
  if (call.name === foundationReadyTool.name) {
    return { kind: 'ready', value: FoundationReadyParamsSchema.parse(call.arguments) }
  }
  throw new Error(`Unexpected foundation tool: ${call.name}`)
}

export function askSegmentFromTool(input: {
  toolCallId: string
  params: Extract<AskUserQuestionParams, { mode: 'new' }>
  interviewId?: string
  revision?: number
}): AskQuestionSegment {
  return {
    kind: 'askQuestion',
    toolCallId: input.toolCallId,
    questionId: input.params.questionId,
    ...(input.interviewId ? { interviewId: input.interviewId } : {}),
    ...(isFoundationAnchorKey(input.params.anchorKey)
      ? { anchorKey: input.params.anchorKey }
      : {}),
    question: input.params.question,
    options: input.params.options.map((option, index) => ({
      id: option.id,
      label: option.label,
      description: option.description,
      ...(option.consequence ? { consequence: option.consequence } : {}),
      slotId: option.slotId ?? `slot-${index + 1}`,
    })),
    ...(input.params.progress
      ? {
          progress: {
            current: input.params.progress.current,
            total: input.params.progress.total,
            ...(input.params.progress.label ? { label: input.params.progress.label } : {}),
          },
        }
      : {}),
    allowFreeform: input.params.allowFreeform ?? true,
    allowSkip: input.params.allowSkip ?? true,
    allowCancel: input.params.allowCancel ?? true,
    revision: input.revision ?? 1,
    state: 'waiting',
    lockedOptionIds: [],
    rerollCount: 0,
  }
}

export function applyImpactReview(
  interview: FoundationInterviewV1,
  params: Extract<AskUserQuestionParams, { mode: 'new' }>,
): FoundationInterviewV1 {
  if (!params.impactReview) return interview
  const now = nowIso()
  const anchors = { ...interview.anchors }
  for (const impact of params.impactReview.affected) {
    if (!isFoundationAnchorKey(impact.key)) continue
    const current = anchors[impact.key]
    if (current.status === 'unanswered' || current.status === 'skipped') continue
    anchors[impact.key] = {
      ...current,
      status: 'needs_review',
      reviewReason: impact.reason,
      updatedAt: now,
    }
  }
  return { ...interview, anchors, updatedAt: now }
}

export function recordFoundationResponse(
  interview: FoundationInterviewV1,
  segment: AskQuestionSegment,
  response: AskQuestionResponse,
): FoundationInterviewV1 {
  if (!segment.anchorKey) return { ...interview, updatedAt: nowIso() }
  const current = interview.anchors[segment.anchorKey]
  const now = nowIso()
  let next: FoundationAnchorDecision
  if (response.kind === 'option') {
    const option = segment.options.find((candidate) => candidate.id === response.optionId)
      ?? segment.foundationFusion?.generation?.candidates
        .find((candidate) => candidate.id === response.optionId)
    if (!option) throw new Error(`Unknown option ${response.optionId}`)
    const fusionGeneration = segment.foundationFusion?.generation
    const isFusionOption = fusionGeneration?.candidates
      .some((candidate) => candidate.id === option.id) ?? false
    const fusionProvenance = isFusionOption && fusionGeneration
      ? fusionGeneration.candidateProvenance?.[option.id]
        ?? foundationFusionProvenance(fusionGeneration)
      : undefined
    next = {
      key: current.key,
      label: current.label,
      status: 'answered',
      option,
      ...(response.note ? { reason: response.note } : {}),
      ...(fusionProvenance
        ? { fusion: fusionProvenance }
        : {}),
      updatedAt: now,
    }
  } else if (response.kind === 'freeform') {
    next = {
      key: current.key,
      label: current.label,
      status: 'custom',
      customText: response.text,
      updatedAt: now,
    }
  } else if (response.kind === 'skipped') {
    next = {
      ...current,
      status: 'skipped',
      updatedAt: now,
    }
  } else {
    const { currentQuestion: _currentQuestion, ...withoutQuestion } = interview
    void _currentQuestion
    return {
      ...withoutQuestion,
      status: 'paused',
      updatedAt: now,
    }
  }
  const { currentQuestion: _currentQuestion, ...withoutQuestion } = interview
  void _currentQuestion
  return {
    ...withoutQuestion,
    anchors: { ...interview.anchors, [segment.anchorKey]: next },
    updatedAt: now,
  }
}

export function addFoundationUsage(
  interview: FoundationInterviewV1,
  result: AgentRuntimeResult,
): FoundationInterviewV1 {
  const addUsage = (usage: FoundationUsageTotals): FoundationUsageTotals => {
    const cacheReadReported = result.tokens?.cacheRead !== undefined
    const cacheWriteReported = result.tokens?.cacheWrite !== undefined
    const costReported = result.cost !== undefined
    return {
      calls: usage.calls + 1,
      promptTokens: usage.promptTokens + (result.tokens?.prompt ?? 0),
      completionTokens: usage.completionTokens + (result.tokens?.completion ?? 0),
      ...(costReported || usage.costUsd !== undefined
        ? { costUsd: (usage.costUsd ?? 0) + (result.cost ?? 0) }
        : {}),
      costReportedCalls: usage.costReportedCalls + (costReported ? 1 : 0),
      ...(cacheReadReported || usage.cacheReadTokens !== undefined
        ? { cacheReadTokens: (usage.cacheReadTokens ?? 0) + (result.tokens?.cacheRead ?? 0) }
        : {}),
      cacheReadReportedCalls: usage.cacheReadReportedCalls + (cacheReadReported ? 1 : 0),
      ...(cacheWriteReported || usage.cacheWriteTokens !== undefined
        ? { cacheWriteTokens: (usage.cacheWriteTokens ?? 0) + (result.tokens?.cacheWrite ?? 0) }
        : {}),
      cacheWriteReportedCalls: usage.cacheWriteReportedCalls + (cacheWriteReported ? 1 : 0),
    }
  }
  const usage = addUsage(interview.usage)
  return {
    ...interview,
    usage,
    usageLineages: (interview.usageLineages ?? []).map((lineage) =>
      lineage.id === interview.cacheLineageId
        ? { ...lineage, usage: addUsage(lineage.usage) }
        : lineage),
    updatedAt: nowIso(),
  }
}

export function unresolvedAnchors(interview: FoundationInterviewV1): FoundationAnchorKey[] {
  return FOUNDATION_ANCHOR_KEYS.filter((key) => {
    const status = interview.anchors[key].status
    return status === 'unanswered' || status === 'skipped' || status === 'needs_review'
  })
}

export function createFoundationBrief(
  interview: FoundationInterviewV1,
  draft: { sourceSummary: string; narrativeSummary: string },
): FoundationBriefV1 {
  const anchors: FoundationBriefAnchor[] = []
  for (const key of FOUNDATION_ANCHOR_KEYS) {
    const anchor = interview.anchors[key]
    if (anchor.status === 'answered' && anchor.option) {
      anchors.push({
        key,
        label: anchor.label,
        status: 'answered',
        value: [
          anchor.option.label,
          anchor.option.description,
          anchor.option.consequence,
        ].filter(Boolean).join('：'),
        ...(anchor.reason ? { reason: anchor.reason } : {}),
        ...(anchor.fusion ? { fusion: anchor.fusion } : {}),
      })
    } else if (anchor.status === 'custom' && anchor.customText) {
      anchors.push({
        key,
        label: anchor.label,
        status: 'custom',
        value: anchor.customText,
        ...(anchor.reason ? { reason: anchor.reason } : {}),
      })
    } else if (anchor.status === 'na') {
      anchors.push({ key, label: anchor.label, status: 'na', value: '不适用' })
    }
  }
  return {
    version: 1,
    createdAt: nowIso(),
    sourceSummary: draft.sourceSummary,
    narrativeSummary: draft.narrativeSummary,
    anchors,
    negativePreferences: [...interview.negativePreferences],
    unresolved: unresolvedAnchors(interview),
  }
}

export function isFoundationAnchorKey(value: unknown): value is FoundationAnchorKey {
  return typeof value === 'string'
    && (FOUNDATION_ANCHOR_KEYS as readonly string[]).includes(value)
}
