import type { AgentMessage, AgentRuntime, AgentRuntimeResult, Tool, ToolCall } from '@muses/writing-core'
import { computeStructuredSectionAnchor, type ResolvedRoute } from '@muses/writing-contracts'
import {
  bookBibleDraftStore,
  type BookBibleDraft,
  type EditableField,
} from '../sessions/bookbible-draft-store'
import type { IpcRequest, MarkerIssue, RendererEvents, WorkingSidecar } from '../../shared/ipc-contract'
import { STREAM_STALL_TIMEOUT_MS, streamWithStallGuard } from './streaming-turn'

interface ActiveRevisionStream {
  readonly controller: AbortController
  readonly batchId?: string
}

interface RevisionCandidate {
  readonly draftIndex: number
  readonly baseRevision: number
  readonly issueId: string
  readonly section: EditableField
  readonly content: string
  readonly batchId?: string
}

export interface AnchorRange {
  readonly start: number
  readonly end: number
}

export interface AnchorContext {
  readonly anchorStart: number
  readonly anchorEnd: number
  readonly contextStart: number
  readonly contextEnd: number
  readonly before: string
  readonly anchor: string
  readonly after: string
}

const INITIAL_CONTEXT_WINDOW_CHARS = 300
const DEFAULT_READ_CHARS = 500
const MAX_REVISION_TOOL_ROUNDS = 5

const REVISION_READ_TOOLS: Tool[] = [
  {
    name: 'read_surrounding',
    description: '读取被标注位置附近的更多上下文。默认读取前后各 500 字。',
    parameters: {
      type: 'object',
      properties: {
        direction: {
          type: 'string',
          enum: ['before', 'after', 'both'],
          description: '读取锚点前、后或两侧上下文',
        },
        chars: {
          type: 'integer',
          minimum: 1,
          maximum: 4000,
          description: '每个方向读取的字符数，默认 500',
        },
      },
      required: ['direction'],
      additionalProperties: false,
    } as Tool['parameters'],
  },
  {
    name: 'read_full_section',
    description: '读取当前设定稿 section 全文。仅在局部上下文不足以判断时使用。',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    } as Tool['parameters'],
  },
]

export interface BookBibleRevisionStreamDeps {
  readonly bookRoot: string
  readonly runtime: AgentRuntime
  readonly parentSignal?: AbortSignal
  readonly resolveRoute: () => ResolvedRoute
  readonly broadcast: <K extends keyof RendererEvents>(
    channel: K,
    payload: RendererEvents[K],
  ) => void
  readonly genId: () => string
  readonly nextSaveSeq: () => number
  readonly revisionCandidates: Map<string, RevisionCandidate>
  readonly activeStreams: Map<string, ActiveRevisionStream>
  readonly activeBatches: Map<string, AbortController>
}

export interface StartedBookBibleRevisionStream {
  readonly streamId: string
  readonly done: Promise<void>
}

export interface StartedBookBibleBatchRevision {
  readonly batchId: string
  readonly done: Promise<void>
}

export function startBookBibleRevisionStream(
  input: IpcRequest['pipeline:start-bookbible-revision-stream'],
  deps: BookBibleRevisionStreamDeps,
): StartedBookBibleRevisionStream {
  const streamId = deps.genId()
  const controller = new AbortController()
  linkParentAbort(controller, deps.parentSignal)
  deps.activeStreams.set(streamId, { controller })
  const done = runOneIssue(input, deps, { streamId, controller })
  return { streamId, done }
}

export function startBookBibleBatchRevision(
  input: IpcRequest['pipeline:start-bookbible-batch-revision'],
  deps: BookBibleRevisionStreamDeps,
): StartedBookBibleBatchRevision {
  const batchId = deps.genId()
  const controller = new AbortController()
  linkParentAbort(controller, deps.parentSignal)
  deps.activeBatches.set(batchId, controller)

  const done = (async (): Promise<void> => {
    try {
      for (const issueId of input.issueIds) {
        if (controller.signal.aborted) break
        const issue = resolveIssue(input.draftIndex, input.baseRevision, issueId, deps)
        const streamId = deps.genId()
        deps.activeStreams.set(streamId, { controller, batchId })
        await runOneIssue(
          {
            bookId: input.bookId,
            draftIndex: input.draftIndex,
            baseRevision: input.baseRevision,
            section: issue.section,
            issueId,
            prompt: '',
          },
          deps,
          { streamId, batchId, controller },
        )
      }
    } finally {
      deps.activeBatches.delete(batchId)
    }
  })()

  return { batchId, done }
}

function linkParentAbort(controller: AbortController, parentSignal: AbortSignal | undefined): void {
  if (!parentSignal) return
  if (parentSignal.aborted) {
    controller.abort()
    return
  }
  parentSignal.addEventListener('abort', () => controller.abort(), { once: true })
}

export function stopBookBibleRevisionStream(
  input: IpcRequest['pipeline:stop-bookbible-revision-stream'],
  deps: Pick<BookBibleRevisionStreamDeps, 'activeStreams' | 'activeBatches'>,
): void {
  if (input.streamId) deps.activeStreams.get(input.streamId)?.controller.abort()
  if (input.batchId) deps.activeBatches.get(input.batchId)?.abort()
}

export function acceptBookBibleRevision(
  input: IpcRequest['pipeline:accept-bookbible-revision'],
  deps: Pick<BookBibleRevisionStreamDeps, 'bookRoot' | 'nextSaveSeq' | 'revisionCandidates'>,
): void {
  const candidate = deps.revisionCandidates.get(input.streamId)
  if (!candidate) throw new Error(`Revision candidate ${input.streamId} not found`)
  if (candidate.draftIndex !== input.draftIndex) {
    throw new Error('Revision candidate draftIndex mismatch')
  }

  const draft = bookBibleDraftStore.read(deps.bookRoot, input.draftIndex)
  if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
  const revision = findRevision(draft, candidate.baseRevision)
  const existing = bookBibleDraftStore.readWorkingSidecar(deps.bookRoot, input.draftIndex)?.content
    ?? revision.content
  bookBibleDraftStore.writeWorkingSidecar(deps.bookRoot, input.draftIndex, {
    baseRevision: candidate.baseRevision,
    content: {
      ...existing,
      [candidate.section]: candidate.content,
    },
    dirtyFields: [candidate.section],
    updatedAt: new Date().toISOString(),
    clientSessionId: 'bookbible-reviser',
    saveSeq: deps.nextSaveSeq(),
  })
}

async function runOneIssue(
  input: IpcRequest['pipeline:start-bookbible-revision-stream'],
  deps: BookBibleRevisionStreamDeps,
  context: {
    readonly streamId: string
    readonly batchId?: string
    readonly controller: AbortController
  },
): Promise<void> {
  let section: EditableField = input.section
  let issueId = input.issueId
  try {
    const draft = readDraft(input.draftIndex, deps)
    const revision = findRevision(draft, input.baseRevision)
    const issue = resolveIssueFromRevision(revision, input.issueId)
    section = issue.section
    issueId = issue.id
    const currentContent = currentEditableContent(input.draftIndex, revision.content, deps)
    const sectionText = currentContent[issue.section]
    const anchorRange = resolveAnchorRange(sectionText, issue)
    const prompt = buildRevisionPrompt(sectionText, issue, input.prompt, anchorRange)
    const route = deps.resolveRoute()
    let accumulated = ''
    const replacement = await runTargetedRevisionLoop({
      runtime: deps.runtime,
      request: {
        agent: 'reviser',
        stage: 'revising',
        bookId: input.bookId,
        messages: buildMessages(prompt),
        route,
        signal: context.controller.signal,
      },
      sectionText,
      anchorRange,
      onFinalTextDelta: (delta) => {
        const charIndex = accumulated.length
        accumulated += delta
        deps.broadcast('event:bookbible-revision-delta', {
          streamId: context.streamId,
          ...(context.batchId ? { batchId: context.batchId } : {}),
          issueId,
          section,
          delta,
          charIndex,
        })
      },
    })
    const revisedSection = applyReplacement(sectionText, anchorRange, replacement)
    deps.revisionCandidates.set(context.streamId, {
      draftIndex: input.draftIndex,
      baseRevision: input.baseRevision,
      issueId,
      section,
      content: revisedSection,
      ...(context.batchId ? { batchId: context.batchId } : {}),
    })
    deps.broadcast('event:bookbible-revision-done', {
      streamId: context.streamId,
      ...(context.batchId ? { batchId: context.batchId } : {}),
      issueId,
      section,
      status: 'complete',
    })
  } catch {
    deps.broadcast('event:bookbible-revision-done', {
      streamId: context.streamId,
      ...(context.batchId ? { batchId: context.batchId } : {}),
      issueId,
      section,
      status: context.controller.signal.aborted ? 'aborted' : 'error',
    })
  } finally {
    deps.activeStreams.delete(context.streamId)
  }
}

function buildMessages(prompt: string): AgentMessage[] {
  return [
    {
      role: 'system',
      content: [
        '你是设定稿编辑助手。你将看到设定稿中被标注的一段文字及其上下文。',
        '你的任务是根据审阅意见修改被标注的部分。',
        '',
        '规则：',
        '1. 只输出修改后的文字，替换 <<<ANCHOR_START>>> 到 <<<ANCHOR_END>>> 之间的内容',
        '2. 不要输出标记符号本身',
        '3. 如果上下文不够判断，使用 read_surrounding 或 read_full_section 工具获取更多信息',
        '4. 最小化修改，只改需要改的，保持原文风格和语气',
        '5. 直接输出替换文本，不要解释、不要 markdown 包裹',
      ].join('\n'),
    },
    { role: 'user', content: prompt },
  ]
}

function buildRevisionPrompt(
  sectionText: string,
  issue: MarkerIssue,
  userPrompt: string,
  anchorRange: AnchorRange,
): string {
  const context = extractAnchorContext(
    sectionText,
    anchorRange.start,
    anchorRange.end,
    INITIAL_CONTEXT_WINDOW_CHARS,
  )
  return [
    '请只改写标注范围内的原文。',
    '',
    '## 标注上下文',
    renderAnchorContext(context),
    '',
    '## 审阅意见',
    `dimension: ${issue.dimension}`,
    `severity: ${issue.severity}`,
    `description: ${issue.description}`,
    `suggestion: ${issue.suggestion}`,
    '',
    '## 用户补充指令',
    userPrompt.trim().length > 0 ? userPrompt : '（无）',
  ].join('\n')
}

async function runTargetedRevisionLoop(args: {
  readonly runtime: AgentRuntime
  readonly request: {
    readonly agent: 'reviser'
    readonly stage: 'revising'
    readonly bookId: string
    readonly messages: AgentMessage[]
    readonly route: ResolvedRoute
    readonly signal: AbortSignal
  }
  readonly sectionText: string
  readonly anchorRange: AnchorRange
  readonly onFinalTextDelta: (delta: string) => void
}): Promise<string> {
  const messages: AgentMessage[] = [...args.request.messages]
  let partialReplacement = ''
  for (let round = 0; round < MAX_REVISION_TOOL_ROUNDS; round += 1) {
    const textDeltas: string[] = []
    const result = await streamWithStallGuard(
      args.runtime,
      {
        ...args.request,
        messages,
        tools: REVISION_READ_TOOLS,
      },
      {
        onTextDelta: (delta) => {
          textDeltas.push(delta)
        },
      },
      STREAM_STALL_TIMEOUT_MS,
    )
    const toolCalls = result.toolCalls ?? []
    const replacement = result.content.length > 0 ? result.content : textDeltas.join('')
    if (isLengthResult(result)) {
      if (toolCalls.length === 0 && replacement.length > 0) {
        partialReplacement += replacement
      }
      const assistantContent = toolCalls.length > 0
        ? replacement.length > 0
          ? `${replacement}\n\n${describeToolCalls(toolCalls)}`
          : describeToolCalls(toolCalls)
        : replacement
      if (assistantContent.length > 0) {
        messages.push({ role: 'assistant', content: assistantContent })
      }
      messages.push({
        role: 'user',
        content: '你的输出被截断了，请从截断处继续输出替换文本。',
      })
      continue
    }
    if (toolCalls.length === 0 && replacement.length > 0) {
      const finalReplacement = partialReplacement + replacement
      emitFinalTextDeltas(
        finalReplacement,
        partialReplacement.length > 0 ? [finalReplacement] : textDeltas,
        args.onFinalTextDelta,
      )
      return finalReplacement
    }

    if (toolCalls.length === 0) {
      messages.push({
        role: 'user',
        content: '你刚才既没有输出替换文本，也没有调用读取工具。请直接输出替换文本；如果上下文不够，请调用 read_surrounding 或 read_full_section。',
      })
      continue
    }

    messages.push({
      role: 'assistant',
      content: result.content.length > 0
        ? `${result.content}\n\n${describeToolCalls(toolCalls)}`
        : describeToolCalls(toolCalls),
    })
    for (const call of toolCalls) {
      messages.push({
        role: 'user',
        content: `[tool ${call.name} result]\n${executeRevisionReadTool(call.name, call.arguments, {
          sectionText: args.sectionText,
          anchorRange: args.anchorRange,
        })}`,
      })
    }
  }
  throw new Error(`模型在 ${MAX_REVISION_TOOL_ROUNDS} 轮内未输出替换文本`)
}

function isLengthResult(result: AgentRuntimeResult): boolean {
  return result.stopReason === 'length'
}

function emitFinalTextDeltas(
  replacement: string,
  textDeltas: readonly string[],
  onDelta: (delta: string) => void,
): void {
  const deltas = textDeltas.length > 0 ? textDeltas : [replacement]
  for (const delta of deltas) onDelta(delta)
}

function describeToolCalls(calls: readonly ToolCall[]): string {
  return calls
    .map((call) => {
      let args: string
      try {
        args = JSON.stringify(call.arguments)
      } catch {
        args = String(call.arguments)
      }
      return `[tool call ${call.name} (${call.id})]\n${args}`
    })
    .join('\n\n')
}

function resolveAnchorRange(sectionText: string, issue: MarkerIssue): AnchorRange {
  const sectionAnchor = issue.section === 'roles' || issue.section === 'bookRules'
    ? computeStructuredSectionAnchor(issue.evidence, sectionText, issue.section, issue.anchor)
    : issue.anchor
  const start = sectionAnchor.charStart
  const end = sectionAnchor.charEnd
  if (
    typeof start === 'number' &&
    typeof end === 'number' &&
    start >= 0 &&
    end >= start &&
    end <= sectionText.length
  ) {
    return { start, end }
  }
  if (typeof start === 'number' && start >= 0 && start <= sectionText.length) {
    const fallbackEnd = Math.min(sectionText.length, start + issue.evidence.length)
    return { start, end: fallbackEnd }
  }
  if (issue.evidence.length > 0) {
    const evidenceStart = sectionText.indexOf(issue.evidence)
    if (evidenceStart >= 0) {
      return { start: evidenceStart, end: evidenceStart + issue.evidence.length }
    }
  }
  return { start: 0, end: sectionText.length }
}

function applyReplacement(
  sectionText: string,
  range: AnchorRange,
  replacement: string,
): string {
  return sectionText.slice(0, range.start) + replacement + sectionText.slice(range.end)
}

export function extractAnchorContext(
  sectionText: string,
  charStart: number,
  charEnd: number,
  windowChars: number = INITIAL_CONTEXT_WINDOW_CHARS,
): AnchorContext {
  const anchorStart = clampInt(Math.min(charStart, charEnd), 0, sectionText.length)
  const anchorEnd = clampInt(Math.max(charStart, charEnd), anchorStart, sectionText.length)
  const desiredStart = Math.max(0, anchorStart - Math.max(0, windowChars))
  const desiredEnd = Math.min(sectionText.length, anchorEnd + Math.max(0, windowChars))
  const contextStart = desiredStart === 0
    ? 0
    : firstBoundaryEndBetween(sectionText, desiredStart, anchorStart) ?? desiredStart
  const contextEnd = desiredEnd === sectionText.length
    ? sectionText.length
    : lastBoundaryEndBetween(sectionText, anchorEnd, desiredEnd) ?? desiredEnd
  return {
    anchorStart,
    anchorEnd,
    contextStart,
    contextEnd,
    before: sectionText.slice(contextStart, anchorStart),
    anchor: sectionText.slice(anchorStart, anchorEnd),
    after: sectionText.slice(anchorEnd, contextEnd),
  }
}

function renderAnchorContext(context: AnchorContext): string {
  return [
    context.before,
    '<<<ANCHOR_START>>>',
    context.anchor,
    '<<<ANCHOR_END>>>',
    context.after,
  ].join('\n')
}

export function executeRevisionReadTool(
  name: string,
  rawArgs: unknown,
  ctx: { readonly sectionText: string; readonly anchorRange: AnchorRange },
): string {
  switch (name) {
    case 'read_surrounding':
      return readSurrounding(rawArgs, ctx)
    case 'read_full_section':
      console.warn('bookbible revision read_full_section called')
      return [
        '[read_full_section]',
        renderAnchorContext({
          anchorStart: ctx.anchorRange.start,
          anchorEnd: ctx.anchorRange.end,
          contextStart: 0,
          contextEnd: ctx.sectionText.length,
          before: ctx.sectionText.slice(0, ctx.anchorRange.start),
          anchor: ctx.sectionText.slice(ctx.anchorRange.start, ctx.anchorRange.end),
          after: ctx.sectionText.slice(ctx.anchorRange.end),
        }),
      ].join('\n')
    default:
      return `ERROR: unknown read tool ${name}`
  }
}

function readSurrounding(
  rawArgs: unknown,
  ctx: { readonly sectionText: string; readonly anchorRange: AnchorRange },
): string {
  const args = asRecord(rawArgs)
  const direction = args.direction === 'before' || args.direction === 'after' || args.direction === 'both'
    ? args.direction
    : 'both'
  const chars = typeof args.chars === 'number' && Number.isFinite(args.chars)
    ? clampInt(Math.floor(args.chars), 1, 4000)
    : DEFAULT_READ_CHARS
  const beforeStart = Math.max(0, ctx.anchorRange.start - chars)
  const afterEnd = Math.min(ctx.sectionText.length, ctx.anchorRange.end + chars)
  const before = direction === 'before' || direction === 'both'
    ? ctx.sectionText.slice(beforeStart, ctx.anchorRange.start)
    : ''
  const after = direction === 'after' || direction === 'both'
    ? ctx.sectionText.slice(ctx.anchorRange.end, afterEnd)
    : ''
  return [
    `[read_surrounding direction=${direction} chars=${chars}]`,
    renderAnchorContext({
      anchorStart: ctx.anchorRange.start,
      anchorEnd: ctx.anchorRange.end,
      contextStart: direction === 'after' ? ctx.anchorRange.start : beforeStart,
      contextEnd: direction === 'before' ? ctx.anchorRange.end : afterEnd,
      before,
      anchor: ctx.sectionText.slice(ctx.anchorRange.start, ctx.anchorRange.end),
      after,
    }),
  ].join('\n')
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function firstBoundaryEndBetween(text: string, start: number, end: number): number | null {
  for (let index = start; index < end; index += 1) {
    if (isBoundaryChar(text[index] ?? '')) return index + 1
  }
  return null
}

function lastBoundaryEndBetween(text: string, start: number, end: number): number | null {
  let found: number | null = null
  for (let index = start; index < end; index += 1) {
    if (isBoundaryChar(text[index] ?? '')) found = index + 1
  }
  return found
}

function isBoundaryChar(char: string): boolean {
  return char === '\n' || char === '。' || char === '！' || char === '？' || char === '.' || char === '!' || char === '?'
}

function readDraft(draftIndex: number, deps: BookBibleRevisionStreamDeps): BookBibleDraft {
  const draft = bookBibleDraftStore.read(deps.bookRoot, draftIndex)
  if (!draft) throw new Error(`Draft ${draftIndex} not found`)
  return draft
}

function findRevision(
  draft: BookBibleDraft,
  version: number,
): NonNullable<BookBibleDraft['revisions']>[number] {
  const revision = draft.revisions?.find((candidate) => candidate.version === version)
  if (!revision) throw new Error(`Revision ${version} not found`)
  return revision
}

function resolveIssue(
  draftIndex: number,
  baseRevision: number,
  issueId: string,
  deps: BookBibleRevisionStreamDeps,
): MarkerIssue {
  return resolveIssueFromRevision(
    findRevision(readDraft(draftIndex, deps), baseRevision),
    issueId,
  )
}

function resolveIssueFromRevision(
  revision: NonNullable<BookBibleDraft['revisions']>[number],
  issueId: string,
): MarkerIssue {
  const issue = revision.markerResult?.issues.find((candidate) => candidate.id === issueId)
  if (!issue) throw new Error(`Marker issue ${issueId} not found`)
  return issue
}

function currentEditableContent(
  draftIndex: number,
  revisionContent: WorkingSidecar['content'],
  deps: BookBibleRevisionStreamDeps,
): WorkingSidecar['content'] {
  const content = {
    ...revisionContent,
    ...(bookBibleDraftStore.readWorkingSidecar(deps.bookRoot, draftIndex)?.content ?? {}),
  }
  for (const candidate of deps.revisionCandidates.values()) {
    if (candidate.draftIndex !== draftIndex) continue
    content[candidate.section] = candidate.content
  }
  return content
}
