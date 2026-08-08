import { ipcMain, BrowserWindow } from 'electron'
import type {
  AgentMessage,
  AgentReasoningEffort,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
  EventBus,
  FactUsageEvent,
  RunArchiveStore,
} from '@muses/writing-core'
import {
  buildAuthorClueAppendIntent,
  buildAuthorSecretCreateIntent,
  buildNarrativeReadModel,
  buildPlannerInput,
  buildDecisionDelta,
  buildTasteDelta,
  addPlan,
  convertPlannerOutputToPlan,
  createNode,
  findByPipelineChapter,
  foldUsageEvents,
  genId,
  parseChapterRange,
  seedDefaultTasteRules,
  setActivePlan,
  setPlanDerivedVersion,
  type ExecuteAuthorCodexTransactionResult,
  type RecordClueArgs,
  type RecordDecisionArgs,
  type RecordSecretArgs,
  type RecordTasteArgs,
} from '@muses/writing-core'
import {
  emptyRuntimeState,
  type CodexEntry,
  type OutlineDocument,
  type RuntimeState,
  type SecretClue,
  type RuntimeStateDelta,
  type StagedOutline,
} from '@muses/writing-contracts'
import {
  AskQuestionResponseSchema,
  AskUserQuestionParamsSchema,
  askUserQuestionTool,
  toPiAiTool,
} from '@muses/writing-tools'
import type { CodexChangedEvent } from '../../shared/ipc-contract'
import type { AuthorCodexCommitInput } from '../book/author-codex-commit'
import { authorCodexId } from './author-codex-identity'
import type { ReasoningEffort } from '../../shared/session'
import { resolveDefaultReasoningLevel } from '../providers/reasoning-efforts'

/** Map our Composer-side ReasoningEffort vocabulary to pi-ai's ThinkingLevel.
 * - 'default' / 'none': skip — upstream falls back to server-side default
 * - concrete levels pass through; writing-core uses live model metadata to
 *   decide whether native `max` is supported. */
function mapReasoningEffort(level: ReasoningEffort | undefined): AgentReasoningEffort | undefined {
  if (!level || level === 'default' || level === 'none') return undefined
  return level
}
import type {
  BookSummary,
  FoundationLifecycleExpectation,
  IpcRequest,
  IpcResponse,
  RendererEvents,
} from '../../shared/ipc-contract'
import { recordOpenedBook } from '../book/book-open-recorder'
import type { BookshelfStore } from '../book/bookshelf-store'
import type {
  ChatMessage,
  ChatMessageMetadata,
  ChatSegment,
  AskQuestionSegment,
  AskQuestionOption,
  AskQuestionResponse,
  FoundationAnchorKey,
  FoundationAnchorStatus,
  FoundationFusionCandidate,
  FoundationFusionDraft,
  FoundationFusionGeneration,
  FoundationCommentResolution,
  FoundationBriefRevision,
  FoundationBriefRefV1,
  FoundationInterviewV1,
  FoundationInterviewV3,
  ModelOverrideKey,
  Session,
  SessionRef,
  SessionScope,
  ToolCallChecklistItem,
} from '../../shared/session'
import { FOUNDATION_ANCHOR_KEYS, FOUNDATION_FUSION_STRATEGIES } from '../../shared/session'
import { appendStreamDelta, dropTrailingThinking, withThinkingTitles } from '../../shared/segment-reducer'
import {
  createFoundationContract,
  renderFoundationBriefMarkdown,
} from '../../shared/foundation-brief-markdown'
import type { SessionStore } from '../sessions/session-store'
import { appendOrchestratorSuffix, buildProjectHeader, lookupSystemPrompt } from '../sessions/system-prompts'
import {
  ORCHESTRATOR_TOOLS,
  READ_TOOLS,
  isReadTool,
  modelSupportsTools,
  summarizeToolCall,
} from '../sessions/orchestrator-tools'
import { executeReadTool, type ReadToolContext } from '../sessions/orchestrator-read-tools'
import { isAbortError, runStreamingTurn } from './streaming-turn'
import { runOrchestratorTurn, type ConsentDecision } from './orchestrator-chat-loop'
import {
  registerToolCallGate,
  resolveToolCallGate,
} from '../sessions/tool-call-gates'
import { RunRecorder } from './run-recorder'
import { PLANNING_RUN_PREFIX } from './runs-handlers'
import { foldEditorAttachments } from '../sessions/fold-attachments'
import { messageContentForModel } from '../oracle/oracle-context'
import { loadOutlineBridgeDocument, type PipelineOutlineBridge } from './outline-bridge-shared.js'
import {
  applyImpactReview,
  addFoundationUsage,
  askSegmentFromTool,
  createFoundationBriefV3,
  createFoundationInterview,
  foundationCommentWorkItems,
  foundationFusionInputFingerprint,
  foundationFusionProvenance,
  isFoundationAnchorKey,
  normalizeFoundationBriefV3SynthesisDecisionRefs,
  normalizeFoundationFusionDraft,
  recordFoundationResponse,
  unresolvedAnchors,
  validateFoundationFusionResult,
  validateFoundationBriefV3Draft,
} from '../sessions/foundation-interview'
import {
  FoundationCallError,
  runFoundationBriefV3ToolLoop,
  runFoundationModelCall,
} from './foundation-interview-runner'
import {
  archiveFoundationBrief,
  archiveFoundationDecision,
  archiveFoundationQuestion,
  ensureFoundationEvidenceArchive,
  foundationStructuredHash,
  isExternalFoundationCommentEvidence,
  validateFoundationEvidenceRef,
} from '../sessions/foundation-evidence'
import {
  addFoundationBriefConfirmation,
  addFoundationWeakLinkDisposition,
  foundationBasisSnapshot,
  reconcileFoundationBriefLifecycle,
  withFoundationBriefLifecycle,
} from '../sessions/foundation-brief-lifecycle'
import { isSafeFoundationV3Text } from '../sessions/foundation-session-normalize'

const activeStreams = new Map<string, AbortController>()
const readUsageBuffer = new Map<string, FactUsageEvent[]>()
/** Ship 1: sessions whose one-shot auto-title call already fired (in-process). */
const autoTitleFired = new Set<string>()
const SCRATCH_ASK_TOOL = toPiAiTool(askUserQuestionTool)

const SCRATCH_ASK_PROMPT = `Scratch 可以使用 ask_user_question 向作者提出一个真正需要作者判断的问题。
一次只问一道；提供 2-3 个互斥候选，并允许自由回答、跳过或取消。不要用它替代普通澄清，也不要连续批量提问。
当用户输入 /grill 时，由应用进入专用立项访谈；普通对话不要假装执行 /grill。`

const AUTO_TITLE_PROMPT = '为以下对话起一个不超过16个字的标题。只输出标题本身，不要解释、不要引号。'
/** Each side of the conversation fed to the title call, whitespace-collapsed. */
const AUTO_TITLE_SOURCE_MAX_LEN = 400

type DispatchableToolAgent = 'planner' | 'auditor'
type StandaloneDispatchStage = 'planning' | 'auditing'
interface StandalonePipelineLike {
  runtimeState?(): RuntimeState
  applyDecisionDelta?(delta: RuntimeStateDelta): RuntimeState
  applyStagedOutlineDelta?(delta: RuntimeStateDelta): RuntimeState
  applyTasteDelta?(delta: RuntimeStateDelta): RuntimeState
  /**
   * Required for planner standalone: real Pipeline.enrichPlannerInputWithCodex
   * rebuilds recentSummaries from this.outlineDocument (deletes caller slots).
   */
  setOutlineDocument?(doc: OutlineDocument | undefined): void
  dispatchStandalone(input: {
    agent: DispatchableToolAgent
    stage: StandaloneDispatchStage
    chapter?: number
    signal?: AbortSignal
    input: unknown
  }): Promise<unknown>
  /** Attached by book-manager (book-manager.ts:228); used to record synthetic
   *  planner-preview runs the transcript can render. */
  readonly runArchiveStore?: RunArchiveStore
}

const PLAN_PER_CHAPTER_TIMEOUT_MS = 180_000

interface PlannerOutputLike {
  readonly body?: unknown
  /** Full raw planner text incl. `---` YAML frontmatter (PlanCards-parseable);
   *  distinct from `body`, which has the frontmatter stripped. */
  readonly rawResponse?: unknown
  readonly frontmatter?: {
    readonly goal?: unknown
    readonly isGoldenOpening?: unknown
    readonly chapterTag?: unknown
    readonly threadRefs?: unknown
    readonly wordBudget?: unknown
  }
}

interface PlannerFailure {
  readonly chapter: number
  readonly error: string
}

/**
 * Internal-only identity for one approved author tool call. Assembled by the
 * chat turn from state the model never sees, so the public recordSecret /
 * recordClue schemas stay unchanged.
 */
export interface AuthorToolCallContext {
  /**
   * Book this turn was started against, frozen BEFORE consent. Consent is
   * async: the author can switch books between seeing the proposal and
   * approving it. Re-reading the current book at execution time would then
   * land the write on whatever is open now, so the write is validated against
   * this frozen id and refused on mismatch.
   */
  readonly bookId: string
  readonly sessionId: string
  readonly assistantMsgId: string
  readonly toolCallId: string
  /** Durable pending-assistant createdAt — frozen, so retries stay identical. */
  readonly now: string
}

/** Narrow slice of the renderer broadcast used for durable Codex changes. */
type CodexChangedBroadcast = (
  channel: 'event:codex-changed',
  payload: CodexChangedEvent,
) => void

// Type-only interfaces matching the shapes we need from existing stores.
interface BookManagerLike {
  getCurrent(): {
    summary: {
      path: string
      bookId: string
      chapterWordCount?: number
      genre?: string
    }
    pipeline?: StandalonePipelineLike
    codexStore?: { list(): readonly CodexEntry[] }
  } | null
  /**
   * Manager-owned author Codex commit. Optional so minimal test mocks and
   * non-author call paths need not provide it; author writes fail closed when
   * it is absent rather than silently falling back to a runtime-state write.
   */
  commitAuthorCodexTransaction?: (
    input: AuthorCodexCommitInput,
  ) => ExecuteAuthorCodexTransactionResult
}
interface ProviderLike {
  id: string
  defaultModel: string
  temperature: number
  // Optional reasoning-capability fields. Absent in minimal test mocks; the
  // real providerStore returns full ProviderProfiles that carry them, so
  // resolveDefaultReasoningLevel can derive pi-ai-supported levels at runtime.
  kind?: 'preset' | 'custom'
  presetId?: string
  useOauth?: boolean
  oauthTokenRef?: string
  models?: ReadonlyArray<{
    slug: string
    capabilities?: string[]
    metadataStatus?: 'complete' | 'partial'
    profile?: { reasoningEfforts?: ReasoningEffort[] }
  }>
}
interface ProviderStoreLike {
  getActive(): ProviderLike | null
  /**
   * P5-6: list all enabled providers (id-resolvable) so per-message Model
   * override metadata can re-resolve a provider profile by its id. Returns
   * the same shape getActive() does.
   */
  list?: () => ProviderLike[]
}
interface PipelineHostLike {
  buildAgentRuntime(bus: EventBus): AgentRuntime
  resolveRuntimeModel?: (
    providerId: string,
    modelSlug: string,
  ) => { readonly api: string } | undefined
}

function activeMessages(session: Session): ChatMessage[] {
  const active = session.activeVersionByGroup ?? {}
  return session.messages.filter(
    (m) => !m.versionGroupId || m.versionIndex === active[m.versionGroupId],
  )
}

export interface SessionHandlersDeps {
  store: SessionStore
  bookManager: BookManagerLike
  providerStore: ProviderStoreLike
  pipelineHost: PipelineHostLike
  bus: EventBus
  /**
   * Bound reference to bookManager.create. Optional because only adoptToBook
   * needs it; basic-channel handlers don't. Production passes
   * `bookManager.create` wrapper from main/index; tests can omit when not adopting.
   */
  bookManagerCreate?: (input: IpcRequest['book:create']) => Promise<BookSummary>
  bookshelfStore?: BookshelfStore | null
  /**
   * Optional broader lookup: bookId → bookRoot, consulting both the in-memory
   * `bookManager.current` AND the persisted `bookStore.recent` list. When
   * provided, used in preference to the legacy "current must match" check —
   * which is needed for cross-book listByBook / createInBook (multi-book
   * sidebar renders WorkspaceFolder for every recent book; only the current
   * one would otherwise resolve, leaving all others with empty session lists).
   */
  resolveBookRoot?: (bookId: string) => string | null
  outlineHandlers?: PipelineOutlineBridge
  /**
   * Side-channel for tests; in prod this is a webContents broadcast wrapper.
   */
  broadcast: <K extends keyof RendererEvents>(
    channel: K,
    payload: RendererEvents[K],
  ) => void
}

interface RunStreamingChatTurnArgs {
  sessionId: string
  scope: SessionScope
  bookRoot?: string
  bookId: string
  userText: string
  userMetadata?: ChatMessageMetadata
  newUserMessage: boolean
  history: AgentMessage[]
  route: AgentRuntimeRequest['route']
  reasoningEffort?: AgentReasoningEffort
  respondedModelKey: ModelOverrideKey
  versionGroupId?: string
  versionIndex?: number
  broadcast: SessionHandlersDeps['broadcast']
  store: SessionStore
  runtime: AgentRuntime
  toolsActive: boolean
  allowAskTool?: boolean
  bookManager: BookManagerLike
  outlineHandlers?: PipelineOutlineBridge
}

interface RunStreamingChatTurnResult {
  userMsg?: ChatMessage
  assistantMsg: ChatMessage
}

export function bufferReadUsage(key: string, factIds: string[], atChapter: number): void {
  const buf = readUsageBuffer.get(key) ?? []
  for (const factId of factIds) {
    buf.push({
      factId,
      signal: 'retrieved',
      purpose: 'context_compile',
      consumer: 'orchestrator',
      atChapter,
    })
  }
  readUsageBuffer.set(key, buf)
}

export function flushReadUsageAtApprove(
  key: string,
  state: RuntimeState,
  atChapter: number,
): RuntimeStateDelta | null {
  const buf = readUsageBuffer.get(key)
  if (!buf || buf.length === 0) return null
  const upgraded: FactUsageEvent[] = buf.map((event) => ({
    ...event,
    signal: 'used_in_writer_output',
    atChapter,
  }))
  readUsageBuffer.delete(key)
  return foldUsageEvents(state, upgraded)
}

function runtimeStateFromBookManager(bookManager: BookManagerLike): RuntimeState {
  return bookManager.getCurrent()?.pipeline?.runtimeState?.() ?? emptyRuntimeState()
}

async function buildProjectHeaderForSession(
  deps: SessionHandlersDeps,
  state: RuntimeState,
  bookId: string,
): Promise<string> {
  const current = deps.bookManager.getCurrent()
  const outlineDocument = bookId !== 'scratch'
    ? await loadOutlineBridgeDocument(deps.outlineHandlers, bookId, 'session-project-header')
    : undefined
  const readModel = current?.summary.bookId === bookId && current.codexStore
    ? buildNarrativeReadModel({
        state,
        codexEntries: current.codexStore.list(),
        ...(outlineDocument ? { outlineDocument } : {}),
      })
    : undefined
  return buildProjectHeader(state, readModel)
}

function aggregateRuntimeResults(results: readonly AgentRuntimeResult[]): {
  tokens?: { prompt: number; completion: number }
  cost?: number
} {
  if (results.length === 0) return {}
  const prompt = results.reduce((sum, result) => sum + (result.tokens?.prompt ?? 0), 0)
  const completion = results.reduce((sum, result) => sum + (result.tokens?.completion ?? 0), 0)
  const costResults = results.filter((result) => result.cost !== undefined)
  return {
    tokens: { prompt, completion },
    ...(costResults.length > 0
      ? { cost: costResults.reduce((sum, result) => sum + (result.cost ?? 0), 0) }
      : {}),
  }
}

/**
 * Ship 3: map a runtime result's terminal status onto the ChatMessage
 * `finish` field. pi-runner attaches `status` only to degraded completions
 * (stopReason 'length' = truncated by max tokens; other stopReasons such as
 * 'silent_failure' stay 'degraded'); a clean result carries no status and
 * maps to no finish field at all.
 */
function finishFromRuntimeResult(
  result: AgentRuntimeResult | undefined,
): ChatMessage['finish'] | undefined {
  if (result?.status !== 'degraded') return undefined
  return result.stopReason === 'length'
    ? { status: 'length', stopReason: result.stopReason }
    : {
        status: 'degraded',
        ...(result.stopReason !== undefined ? { stopReason: result.stopReason } : {}),
      }
}

function emptyFoundationUsage(): FoundationInterviewV1['usage'] {
  return {
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    costReportedCalls: 0,
    cacheReadReportedCalls: 0,
    cacheWriteReportedCalls: 0,
  }
}

function withoutFoundationCurrentQuestion(
  interview: FoundationInterviewV1,
): FoundationInterviewV1 {
  const { currentQuestion: _currentQuestion, ...withoutQuestion } = interview
  void _currentQuestion
  return withoutQuestion
}

function withoutFoundationBrief(
  interview: FoundationInterviewV1,
): FoundationInterviewV1 {
  const {
    briefDraft: _briefDraft,
    confirmedBrief: _confirmedBrief,
    readinessRationale: _readinessRationale,
    readinessConflicts: _readinessConflicts,
    readinessConflictsBasis: _readinessConflictsBasis,
    ...withoutBrief
  } = interview
  void _briefDraft
  void _confirmedBrief
  void _readinessRationale
  void _readinessConflicts
  void _readinessConflictsBasis
  return withoutBrief
}

type FoundationInteractionMode = NonNullable<FoundationInterviewV1['interactionMode']>
type FoundationBriefReviewMode = Extract<FoundationInteractionMode, { kind: 'brief_review' }>
type FoundationBriefRevisionMode = Extract<FoundationInteractionMode, { kind: 'brief_revision' }>
type FoundationSupplementalMode = Extract<FoundationInteractionMode, { kind: 'supplemental_question' }>
type FoundationQuestionMode = Exclude<FoundationInteractionMode, FoundationBriefReviewMode>

function pendingBriefAnchorKeys(interview: FoundationInterviewV1): FoundationAnchorKey[] {
  const mode = interview.interactionMode
  if (
    mode?.kind !== 'brief_review'
    && mode?.kind !== 'brief_revision'
    && mode?.kind !== 'supplemental_question'
  ) return []
  return [...(mode.pendingAnchorKeys ?? [])]
}

function appendPendingBriefAnchor(
  pending: readonly FoundationAnchorKey[],
  anchorKey: FoundationAnchorKey,
): FoundationAnchorKey[] {
  return pending.includes(anchorKey) ? [...pending] : [...pending, anchorKey]
}

function prepareFoundationBriefReview(
  interview: FoundationInterviewV1,
  mode: FoundationBriefRevisionMode,
): FoundationInterviewV1 {
  const {
    currentQuestion: _currentQuestion,
    readinessRationale: _readinessRationale,
    readinessConflicts: _readinessConflicts,
    readinessConflictsBasis: _readinessConflictsBasis,
    error: _error,
    ...reviewable
  } = interview
  void _currentQuestion
  void _readinessRationale
  void _readinessConflicts
  void _readinessConflictsBasis
  void _error
  return {
    ...reviewable,
    interactionMode: {
      kind: 'brief_review',
      briefCreatedAt: mode.briefCreatedAt,
      pendingAnchorKeys: appendPendingBriefAnchor(
        mode.pendingAnchorKeys ?? [],
        mode.anchorKey,
      ),
    },
    status: 'ready',
    updatedAt: new Date().toISOString(),
  }
}

function sameFoundationBriefRef(
  left: FoundationBriefRefV1 | undefined,
  right: FoundationBriefRefV1 | undefined,
): boolean {
  return Boolean(left && right
    && left.briefId === right.briefId
    && left.revision === right.revision
    && left.contentHash === right.contentHash)
}

function assertFoundationLifecycleExpectation(
  interview: FoundationInterviewV3,
  expectation: {
    expectedBasisRevision?: number
    expectedBasisFingerprint?: string
    expectedBriefRef?: FoundationBriefRefV1
    expectedConfirmationId?: string | null
  },
): void {
  const lifecycle = interview.briefLifecycle
  if (
    expectation.expectedBasisRevision !== undefined
    && expectation.expectedBasisRevision !== lifecycle.liveBasis.revision
  ) throw new Error('FOUNDATION_CONFLICT: Foundation 依据版本已经变化，请重新复核')
  if (
    expectation.expectedBasisFingerprint !== undefined
    && expectation.expectedBasisFingerprint !== lifecycle.liveBasis.fingerprint
  ) throw new Error('FOUNDATION_CONFLICT: Foundation 依据已经变化，请重新复核')
  if (
    expectation.expectedBriefRef !== undefined
    && !sameFoundationBriefRef(expectation.expectedBriefRef, lifecycle.view.displayBriefRef)
  ) throw new Error('FOUNDATION_CONFLICT: Foundation Brief 版本已经变化，请重新复核')
  if (
    expectation.expectedConfirmationId !== undefined
    && expectation.expectedConfirmationId !== (lifecycle.view.activeConfirmation?.confirmationId ?? null)
  ) throw new Error('FOUNDATION_CONFLICT: Foundation Brief 确认记录已经变化，请重新复核')
}

function assertFoundationLifecycleExpectationShape(
  expectation: FoundationLifecycleExpectation,
): void {
  if (
    !Number.isInteger(expectation.expectedBasisRevision)
    || expectation.expectedBasisRevision <= 0
    || typeof expectation.expectedBasisFingerprint !== 'string'
    || expectation.expectedBasisFingerprint.length === 0
    || !expectation.expectedBriefRef
    || typeof expectation.operationId !== 'string'
    || expectation.operationId.length === 0
    || (expectation.expectedConfirmationId !== null
      && typeof expectation.expectedConfirmationId !== 'string')
  ) throw new Error('FOUNDATION_CONFLICT: Foundation 确认请求缺少完整的复核依据')
}

function assertStrictFoundationLifecycleExpectation(
  interview: FoundationInterviewV3,
  expectation: FoundationLifecycleExpectation,
): void {
  assertFoundationLifecycleExpectationShape(expectation)
  assertFoundationLifecycleExpectation(interview, expectation)
}

function isFoundationConfirmationReplay(
  interview: FoundationInterviewV3,
  expectation: FoundationLifecycleExpectation,
): boolean {
  const receipt = interview.briefLifecycle.lastConfirmationOperation
  if (!receipt || receipt.operationId !== expectation.operationId) return false
  if (
    receipt.basisRevision !== expectation.expectedBasisRevision
    || receipt.basisFingerprint !== expectation.expectedBasisFingerprint
    || receipt.previousConfirmationId !== expectation.expectedConfirmationId
    || !sameFoundationBriefRef(receipt.briefRef, expectation.expectedBriefRef)
  ) throw new Error('FOUNDATION_CONFLICT: Foundation operationId 已用于不同的确认请求')
  return true
}

function normalizeFoundationCommentResolutions(input: {
  interview: FoundationInterviewV1
  resolutions: readonly {
    commentId: string
    commentHash: string
    status: 'self_contained' | 'grounded' | 'unresolved'
    interpretation?: string | undefined
    canonicalSupplement?: string | undefined
    evidenceRefs: FoundationCommentResolution['evidenceRefs']
    unresolvedReason?: string | undefined
  }[]
  disclosedRefs: ReadonlySet<string>
  /** V3 evidence refs must carry the exact tool-returned excerpt snapshot. */
  requireExcerptSnapshots?: boolean
}): FoundationCommentResolution[] {
  const archive = input.interview.evidenceArchive
  if (!archive) throw new Error('Foundation V2 缺少证据档案')
  const expected = foundationCommentWorkItems(input.interview)
  const byId = new Map<string, typeof input.resolutions[number]>()
  for (const resolution of input.resolutions) {
    if (byId.has(resolution.commentId)) {
      throw new Error(`comment resolution 重复：${resolution.commentId}`)
    }
    byId.set(resolution.commentId, resolution)
  }
  if (byId.size !== expected.length) {
    throw new Error(`comment resolution 数量错误：预期 ${expected.length}，收到 ${byId.size}`)
  }
  const now = new Date().toISOString()
  return expected.map((workItem) => {
    const resolution = byId.get(workItem.commentId)
    if (!resolution) throw new Error(`缺少 comment resolution：${workItem.commentId}`)
    if (resolution.commentHash !== workItem.commentHash) {
      throw new Error(`comment hash 不匹配：${workItem.commentId}`)
    }
    for (const ref of resolution.evidenceRefs) {
      if (!validateFoundationEvidenceRef(archive, ref, input.disclosedRefs, {
        requireExcerptSnapshot: input.requireExcerptSnapshots === true,
      })) {
        throw new Error(
          input.requireExcerptSnapshots
            ? `证据引用不存在、未披露、hash 不匹配或缺少精确摘录快照：${ref.artifactId}`
            : `证据引用不存在、未披露或 hash 不匹配：${ref.artifactId}`,
        )
      }
    }
    if (resolution.status === 'self_contained') {
      if (resolution.evidenceRefs.length > 0) {
        throw new Error(`self_contained 不能引用外部证据：${workItem.commentId}`)
      }
      if (!resolution.interpretation?.trim()) {
        throw new Error(`self_contained 缺少解释：${workItem.commentId}`)
      }
      if (!resolution.canonicalSupplement?.trim()) {
        throw new Error(`self_contained 缺少可交接的作者补充决定：${workItem.commentId}`)
      }
    } else if (resolution.status === 'grounded') {
      if (
        !resolution.interpretation?.trim()
        || !resolution.canonicalSupplement?.trim()
        || resolution.evidenceRefs.length === 0
      ) {
        throw new Error(`grounded 必须提供解释、可交接补充决定和证据：${workItem.commentId}`)
      }
      const authorities = resolution.evidenceRefs.map((ref) =>
        archive.artifacts.find((artifact) => artifact.artifactId === ref.artifactId)?.authority)
      if (authorities.every((authority) => authority === 'derived')) {
        throw new Error(`grounded 不能只依赖历史 Brief：${workItem.commentId}`)
      }
      const externallyGrounded = resolution.evidenceRefs.some((ref) => {
        const artifact = archive.artifacts.find((candidate) => candidate.artifactId === ref.artifactId)
        return artifact !== undefined && isExternalFoundationCommentEvidence(artifact, workItem, archive)
      })
      if (!externallyGrounded) {
        throw new Error(`grounded 必须引用当前 comment 与选中决定之外的证据：${workItem.commentId}`)
      }
    } else {
      if (resolution.canonicalSupplement !== undefined) {
        throw new Error(`unresolved 不得生成 canon 补充：${workItem.commentId}`)
      }
      if (!resolution.unresolvedReason?.trim()) {
        throw new Error(`unresolved 必须说明原因：${workItem.commentId}`)
      }
    }
    return {
      commentId: workItem.commentId,
      commentHash: workItem.commentHash,
      decisionHash: foundationStructuredHash(workItem.selectedDecision),
      authorCommentRaw: workItem.authorCommentRaw,
      status: resolution.status,
      ...(resolution.interpretation?.trim()
        ? { interpretation: resolution.interpretation.trim() }
        : {}),
      ...(resolution.canonicalSupplement?.trim()
        ? { canonicalSupplement: resolution.canonicalSupplement.trim() }
        : {}),
      evidenceRefs: resolution.evidenceRefs.map((ref) => ({ ...ref })),
      ...(resolution.unresolvedReason?.trim()
        ? { unresolvedReason: resolution.unresolvedReason.trim() }
        : {}),
      resolvedAt: now,
      model: {
        providerId: input.interview.model.providerId,
        modelSlug: input.interview.model.modelSlug,
        cacheLineageId: input.interview.cacheLineageId,
      },
    }
  })
}

function prepareFoundationAfterSupplemental(
  interview: FoundationInterviewV1,
  mode: FoundationSupplementalMode,
  changed: boolean,
): FoundationInterviewV1 {
  const {
    currentQuestion: _currentQuestion,
    error: _error,
    confirmedBrief: savedConfirmedBrief,
    readinessConflicts: priorReadinessConflicts,
    readinessConflictsBasis: priorReadinessConflictsBasis,
    ...withoutTransient
  } = interview
  void _currentQuestion
  void _error
  const page = Math.max(
    0,
    Math.ceil((FOUNDATION_ANCHOR_KEYS.length + (interview.supplementalQuestions?.length ?? 0)) / 8) - 1,
  )
  return {
    ...withoutTransient,
    ...(savedConfirmedBrief ? { confirmedBrief: savedConfirmedBrief } : {}),
    ...(!changed && priorReadinessConflicts && priorReadinessConflictsBasis === 'canonical_ledger'
      ? {
          readinessConflicts: priorReadinessConflicts,
          readinessConflictsBasis: priorReadinessConflictsBasis,
        }
      : {}),
    interactionMode: interview.briefDraft
      ? {
          kind: 'brief_review',
          briefCreatedAt: mode.briefCreatedAt ?? interview.briefDraft.createdAt,
          pendingAnchorKeys: mode.pendingAnchorKeys ?? [],
        }
      : { kind: 'explore' },
    status: changed || interview.status !== 'confirmed' ? 'ready' : 'confirmed',
    briefPage: page,
    updatedAt: new Date().toISOString(),
  }
}

function foundationInteractionModeForQuestion(
  interview: FoundationInterviewV1,
  segment: Pick<AskQuestionSegment, 'anchorKey'>,
): FoundationQuestionMode {
  if (interview.interactionMode?.kind === 'brief_review') {
    if (
      interview.briefDraft
      && segment.anchorKey
      && interview.anchors[segment.anchorKey].status === 'needs_review'
    ) {
      const returnStatus = interview.briefDraft.anchors.find(
        (anchor) => anchor.key === segment.anchorKey,
      )?.status
      return {
        kind: 'brief_revision',
        anchorKey: segment.anchorKey,
        briefCreatedAt: interview.briefDraft.createdAt,
        pendingAnchorKeys: interview.interactionMode.pendingAnchorKeys,
        ...(returnStatus ? { returnStatus } : {}),
      }
    }
    throw new Error('Foundation Brief review cannot own an active Ask question')
  }
  if (interview.interactionMode) return interview.interactionMode
  // Compatibility for sessions that were persisted while Brief revision was
  // inferred only from UI state. New writes always carry interactionMode.
  if (
    interview.briefDraft
    && segment.anchorKey
    && interview.anchors[segment.anchorKey].status === 'needs_review'
  ) {
    const returnStatus = interview.briefDraft.anchors.find(
      (anchor) => anchor.key === segment.anchorKey,
    )?.status
    return {
      kind: 'brief_revision',
      anchorKey: segment.anchorKey,
      briefCreatedAt: interview.briefDraft.createdAt,
      ...(returnStatus ? { returnStatus } : {}),
    }
  }
  return { kind: 'explore' }
}

function assertBriefRevisionQuestion(
  interview: FoundationInterviewV1,
  segment: Pick<AskQuestionSegment, 'anchorKey'>,
  mode: FoundationBriefRevisionMode,
): void {
  if (
    segment.anchorKey !== mode.anchorKey
    || interview.briefDraft?.createdAt !== mode.briefCreatedAt
  ) {
    throw new Error('This Foundation Brief revision is stale or targets another anchor')
  }
}

function prepareFoundationBriefRegeneration(
  interview: FoundationInterviewV1,
): FoundationInterviewV1 {
  const {
    briefDraft: _briefDraft,
    readinessRationale: _readinessRationale,
    error: _error,
    ...withoutConfirmation
  } = interview
  void _briefDraft
  void _readinessRationale
  void _error
  return {
    ...withoutConfirmation,
    interactionMode: { kind: 'explore' },
    status: 'active',
    updatedAt: new Date().toISOString(),
  }
}

function restoredAskState(segment: AskQuestionSegment): AskQuestionSegment['state'] {
  if (segment.response?.kind === 'skipped') return 'skipped'
  if (segment.response?.kind === 'cancelled' || !segment.response) return 'cancelled'
  return 'answered'
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Foundation command: ${JSON.stringify(value)}`)
}

function selectedModelExplicitlyLacksTools(provider: ProviderLike, modelSlug: string): boolean {
  const model = provider.models?.find((candidate) => candidate.slug === modelSlug)
  return model !== undefined
    && (provider.kind === 'preset' || model.metadataStatus === 'complete')
    && !(model.capabilities ?? []).includes('工具')
}

function composerModelSupportsTools(
  pipelineHost: PipelineHostLike,
  provider: ProviderLike,
  modelSlug: string,
): boolean {
  if (selectedModelExplicitlyLacksTools(provider, modelSlug)) return false

  const runtimeApi = pipelineHost.resolveRuntimeModel?.(provider.id, modelSlug)?.api
  if (runtimeApi) return modelSupportsTools(runtimeApi)

  // Compatibility for lightweight test/legacy hosts that do not expose the
  // runtime resolver yet. Complete fetched metadata is authoritative; custom
  // OpenAI-compatible profiles retain their historical tool-capable default.
  const model = provider.models?.find((candidate) => candidate.slug === modelSlug)
  if (model?.metadataStatus === 'complete') {
    return (model.capabilities ?? []).includes('工具')
  }
  return provider.kind === 'custom' && modelSupportsTools('openai-completions')
}

function findAskOption(
  segment: AskQuestionSegment,
  optionId: string,
): AskQuestionOption | FoundationFusionCandidate | undefined {
  return segment.options.find((candidate) => candidate.id === optionId)
    ?? segment.foundationFusion?.generation?.candidates
      .find((candidate) => candidate.id === optionId)
}

function askResponseText(segment: AskQuestionSegment, response: AskQuestionResponse): string {
  if (response.kind === 'option') {
    const option = findAskOption(segment, response.optionId)
    if (!option) throw new Error(`Unknown Ask option: ${response.optionId}`)
    const fusion = segment.foundationFusion?.generation
    const fusionCandidate = fusion?.candidates.find((candidate) => candidate.id === option.id)
    const fusionProvenance = fusionCandidate && fusion
      ? fusion.candidateProvenance?.[fusionCandidate.id]
        ?? foundationFusionProvenance(fusion)
      : undefined
    return [
      `我选择：${option.label}`,
      fusionProvenance
        ? `融合来源：${fusionProvenance.sourceOptions.map((source) => source.label).join(' → ')}`
        : '',
      fusionProvenance
        ? `融合关系：${FOUNDATION_FUSION_STRATEGIES[fusionProvenance.strategy].label}`
        : '',
      fusionProvenance?.instruction ? `融合说明：${fusionProvenance.instruction}` : '',
      response.note ? `补充理由：${response.note}` : '',
    ].filter(Boolean).join('\n')
  }
  if (response.kind === 'freeform') return response.text
  if (response.kind === 'skipped') return '我暂时跳过这个问题；请把它保留为未决项。'
  return '我先取消这个问题，回到普通对话。'
}

function withFoundationFusionDraft(
  segment: AskQuestionSegment,
  draft: FoundationFusionDraft,
): AskQuestionSegment {
  const normalized = normalizeFoundationFusionDraft(segment, draft)
  const inputFingerprint = foundationFusionInputFingerprint(segment, normalized)
  const previousGeneration = segment.foundationFusion?.generation
  return {
    ...segment,
    foundationFusion: {
      draft: normalized,
      ...(previousGeneration
        ? {
            generation: {
              ...previousGeneration,
              stale: previousGeneration.inputFingerprint !== inputFingerprint,
            },
          }
        : {}),
    },
  }
}

function sameIds(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
  const leftSet = new Set(left ?? [])
  const rightSet = new Set(right ?? [])
  return leftSet.size === rightSet.size && [...leftSet].every((id) => rightSet.has(id))
}

/**
 * Ship 1 (auto title): after the FIRST ok finalize of a session whose title
 * is still the machine placeholder (titleAuto === true), fire ONE non-blocking,
 * lightweight call on the composer's runtime/route (no tools) and persist the
 * result via store.setAutoTitle, broadcasting on the same channel rename uses.
 * Failure / empty output keeps the placeholder silently. One-shot per session
 * per process — the session is marked BEFORE firing so success and failure
 * alike never auto-retry (避免每轮烧 token). A successful write also locks the
 * title durably (titleAuto = false), so a completed one-shot never re-fires
 * after a restart; a failed one may fire once more after a full app restart —
 * a cheap second chance, not a per-turn burn.
 *
 * Must never throw: a failure here would otherwise turn an ok chat turn into
 * an error finalize in the caller's catch.
 */
function maybeAutoTitle(args: RunStreamingChatTurnArgs, assistantMsgId: string): void {
  try {
    if (autoTitleFired.has(args.sessionId)) return
    const session = readSessionByScope(args.store, args.sessionId, args.scope, args.bookRoot)
    if (session.titleAuto !== true) return
    autoTitleFired.add(args.sessionId)
    const firstUser = session.messages.find((m) => m.role === 'user')
    const assistant = session.messages.find((m) => m.id === assistantMsgId)
    if (!firstUser || !assistant) return
    const snippet = (text: string): string => {
      const flat = text.replace(/\s+/g, ' ').trim()
      return flat.length > AUTO_TITLE_SOURCE_MAX_LEN
        ? flat.slice(0, AUTO_TITLE_SOURCE_MAX_LEN) + '…'
        : flat
    }
    void (async () => {
      const result = await args.runtime.execute({
        agent: 'chat',
        stage: 'chat',
        bookId: args.bookId,
        messages: [
          { role: 'system', content: AUTO_TITLE_PROMPT },
          {
            role: 'user',
            content: `用户：${snippet(firstUser.content)}\n\n助手：${snippet(assistant.content)}`,
          },
        ],
        route: args.route,
      })
      const ref = args.store.setAutoTitle({
        id: args.sessionId,
        scope: args.scope,
        ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
        title: result.content,
      })
      if (ref) args.broadcast('event:session-updated', { id: args.sessionId, ref })
    })().catch((err: unknown) => {
      console.error(`[session] auto title call failed for ${args.sessionId}:`, err)
    })
  } catch (err) {
    // Never disturb the chat turn — the placeholder simply stays.
    console.error(`[session] auto title trigger failed for ${args.sessionId}:`, err)
  }
}

async function runStreamingChatTurn(
  args: RunStreamingChatTurnArgs,
): Promise<RunStreamingChatTurnResult> {
  const { sessionId, broadcast, store, runtime } = args
  let userMsgId: string | undefined
  let assistantMsgId: string
  /**
   * Durable creation stamp of the pending assistant message. Author Codex
   * writes freeze their `now` to this so a retry of the same approved tool
   * call reproduces the identical transaction payload instead of a new one.
   */
  let assistantCreatedAt: string

  if (args.newUserMessage) {
    const result = store.beginPendingAssistant({
      id: sessionId,
      scope: args.scope,
      ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
      userText: args.userText,
      ...(args.userMetadata ? { userMetadata: args.userMetadata } : {}),
    })
    userMsgId = result.userMsgId
    assistantMsgId = result.assistantMsgId
    assistantCreatedAt = result.assistantCreatedAt
  } else {
    const result = store.beginPendingAssistantOnly({
      id: sessionId,
      scope: args.scope,
      ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
      ...(args.versionGroupId !== undefined ? { versionGroupId: args.versionGroupId } : {}),
      ...(args.versionIndex !== undefined ? { versionIndex: args.versionIndex } : {}),
    })
    assistantMsgId = result.assistantMsgId
    assistantCreatedAt = result.assistantCreatedAt
  }

  emitSessionUpdated(store, broadcast, sessionId, args.scope, args.bookRoot)

  // Freeze Oracle active-book context at turn start (#101101 / #101371):
  // - book session → authoritative args.bookId (genre only if current summary matches)
  // - scratch → turn-start active book summary (may be null)
  // Never re-read getCurrent() at proposal/approve time.
  const turnActiveBook = args.bookManager.getCurrent()
  const turnOracleBook: import('../oracle/oracle-input-from-tool').ActiveBookOracleContext | null =
    (() => {
      const cur = turnActiveBook?.summary
      if (args.bookId && args.bookId !== 'scratch') {
        return {
          id: args.bookId,
          ...(cur?.bookId === args.bookId && typeof cur.genre === 'string' && cur.genre
            ? { genre: cur.genre }
            : {}),
        }
      }
      if (!cur?.bookId) return null
      return {
        id: cur.bookId,
        ...(typeof cur.genre === 'string' && cur.genre ? { genre: cur.genre } : {}),
      }
    })()

  // Author Codex writes pin their target book under the SAME freeze rule: a
  // scratch session still writes to whatever book was active when the turn
  // started, and consent arriving after a book switch must not retarget.
  const turnAuthorBookId = turnOracleBook?.id ?? ''

  // Freeze every read-tool input at turn start as well. A model may emit its
  // tool call much later, after the user has focused another book; re-reading
  // BookManager at execution time would then splice book B's Bible/Codex into
  // book A's conversation. Book sessions keep their authoritative root/id,
  // while Scratch binds to the book active at this exact turn boundary.
  const turnReadBookId = args.bookId !== 'scratch'
    ? args.bookId
    : turnActiveBook?.summary.bookId
  const turnReadMatchesActive =
    turnReadBookId !== undefined
    && turnActiveBook?.summary.bookId === turnReadBookId
  const turnReadState = turnReadMatchesActive
    ? turnActiveBook?.pipeline?.runtimeState?.() ?? emptyRuntimeState()
    : emptyRuntimeState()
  const turnReadCodexEntries = turnReadMatchesActive
    ? turnActiveBook?.codexStore?.list()
    : undefined
  const turnReadBookRoot = args.bookRoot
    ?? (turnReadMatchesActive ? turnActiveBook?.summary.path : undefined)

  // Ship 2: the streaming merge rule lives in shared/segment-reducer.ts and is
  // consumed verbatim by the renderer's use-session buffer — one
  // implementation, parity locked by shared/segment-reducer.test.ts.
  let segments: ChatSegment[] = []
  const append = (kind: 'text' | 'thinking', delta: string): void => {
    if (!delta) return
    segments = appendStreamDelta(segments, kind, delta)
    broadcast('event:chat-streaming', { sessionId, messageId: assistantMsgId, kind, delta })
  }

  // Ship 5 layer-1: pi-runner auto-retries a thinking-only attempt that died
  // on a transient stream error and signals the rollback here. Truncate the
  // failed attempt's trailing thinking run from the pending message (persisted
  // below) and from the renderer's streaming buffer (broadcast) — silent UX,
  // no retry marker in v1. Rollback eligibility guarantees the trailing run is
  // thinking-only; toolCall/askQuestion segments are natural barriers.
  const onAttemptRollback = (): void => {
    segments = dropTrailingThinking(segments)
    store.patchPendingAssistantSegments({
      id: sessionId,
      scope: args.scope,
      ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
      assistantMsgId,
      segments: withThinkingTitles(segments),
    })
    broadcast('event:chat-streaming-rollback', { sessionId, messageId: assistantMsgId })
  }

  const abortController = new AbortController()
  activeStreams.set(sessionId, abortController)
  let finalSession: Session | null = null
  try {
    if (args.toolsActive) {
      const startedAt = Date.now()
      const runtimeResults: AgentRuntimeResult[] = []
      const trackingRuntime: AgentRuntime = {
        execute: async (request) => {
          const result = await runtime.execute(request)
          runtimeResults.push(result)
          return result
        },
        stream: async (request, callbacks) => {
          const result = await runtime.stream(request, callbacks)
          runtimeResults.push(result)
          return result
        },
      }
      const tools = [
        ...ORCHESTRATOR_TOOLS,
        ...READ_TOOLS,
        ...(args.allowAskTool ? [SCRATCH_ASK_TOOL] : []),
      ]
      try {
        const turnReadOutlineDocument = turnReadBookId
          ? await loadOutlineBridgeDocument(
              args.outlineHandlers,
              turnReadBookId,
              'session-read-tool',
            )
          : undefined
        const turnReadContext: ReadToolContext = {
          state: turnReadState,
          currentChapter: turnReadState.worldClock.currentChapter,
          ...(turnReadCodexEntries ? { codexEntries: turnReadCodexEntries } : {}),
          ...(turnReadOutlineDocument ? { outlineDocument: turnReadOutlineDocument } : {}),
          ...(turnReadBookRoot ? { bookRoot: turnReadBookRoot } : {}),
        }
        await runOrchestratorTurn({
          runtime: trackingRuntime,
          baseRequest: {
            agent: 'chat',
            stage: 'chat',
            bookId: args.bookId,
            messages: args.history,
            route: args.route,
            signal: abortController.signal,
            ...(args.reasoningEffort !== undefined ? { reasoningEffort: args.reasoningEffort } : {}),
          },
          tools,
          handleInteractiveTool: async (call) => {
            if (!args.allowAskTool || call.name !== 'ask_user_question') return false
            const parsed = AskUserQuestionParamsSchema.safeParse(call.arguments)
            if (!parsed.success || parsed.data.mode !== 'new') {
              throw new Error('ask_user_question returned invalid parameters')
            }
            segments.push(askSegmentFromTool({
              toolCallId: call.id,
              params: parsed.data,
            }))
            store.patchPendingAssistantSegments({
              id: sessionId,
              scope: args.scope,
              ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
              assistantMsgId,
              segments: withThinkingTitles(segments),
            })
            return true
          },
          isReadTool,
          executeRead: async (name, toolArgs) => {
            const r = executeReadTool(name, toolArgs, turnReadContext)
            bufferReadUsage(
              turnReadBookId ?? args.bookId,
              r.usedFactIds,
              turnReadContext.currentChapter,
            )
            return { text: r.text }
          },
          dispatch: async (agent, input, onProgress, toolCallId) =>
            dispatchStandalone(
              args.bookManager,
              agent,
              input,
              sessionId,
              abortController.signal,
              onProgress,
              args.outlineHandlers,
              // Internal-only identity for durable author Codex writes. Never
              // reaches the model: the public tool schemas are unchanged.
              {
                bookId: turnAuthorBookId,
                sessionId,
                assistantMsgId,
                toolCallId,
                now: assistantCreatedAt,
              },
              broadcast,
            ),
          requestConsent: async (proposal) => {
            const call = {
              type: 'toolCall',
              id: proposal.toolCallId,
              name: proposal.name,
              arguments: proposal.args as Record<string, unknown>,
            } as const
            const summary = summarizeToolCall(call)
            // Enrich Oracle args with consentPreview for ToolCallCard rendering.
            // Fail closed on schema parse — never present consent without a
            // canonical OracleInput (#101427 / #101430).
            let enrichedArgs: unknown = proposal.args
            if (summary.agent === 'oracle') {
              const { buildOracleConsentPreview } = await import('../oracle/oracle-runner')
              const { buildOracleInputFromToolArgs } = await import('../oracle/oracle-input-from-tool')
              const raw = (proposal.args ?? {}) as Record<string, unknown>
              const oracleInput = buildOracleInputFromToolArgs(raw, turnOracleBook)
              enrichedArgs = {
                ...raw,
                input: oracleInput,
                consentPreview: buildOracleConsentPreview(oracleInput),
              }
            }
            const pendingSeg: Extract<ChatSegment, { kind: 'toolCall' }> = {
              kind: 'toolCall',
              toolCallId: proposal.toolCallId,
              agent: summary.agent,
              summary: summary.summary,
              args: enrichedArgs,
              state: 'pending',
            }
            segments.push(pendingSeg)
            // Durable pending on disk (not only memory/broadcast).
            store.patchPendingAssistantSegments({
              id: sessionId,
              scope: args.scope,
              ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
              assistantMsgId,
              segments: withThinkingTitles(segments),
            })
            // Gate BEFORE broadcast so sync approve cannot miss (#98379 C).
            // Normal approve must pin enriched Oracle args as editedArgs so
            // dispatch does not re-inject a later current book (#101101).
            const decision = new Promise<ConsentDecision>((resolve) => {
              registerToolCallGate(proposal.toolCallId, (d) => {
                if (d.decision === 'approve') {
                  resolve({
                    decision: 'approve',
                    editedArgs:
                      d.editedArgs !== undefined ? d.editedArgs : enrichedArgs,
                  })
                } else {
                  resolve({ decision: 'decline' })
                }
              })
            })
            broadcast('event:tool-call-proposal', {
              sessionId,
              messageId: assistantMsgId,
              toolCallId: proposal.toolCallId,
              agent: summary.agent,
              summary: summary.summary,
              args: enrichedArgs,
            })
            return decision
          },
          onSegment: (update) => {
            let segment = segments.find(
              (candidate): candidate is Extract<ChatSegment, { kind: 'toolCall' }> =>
                candidate.kind === 'toolCall' && candidate.toolCallId === update.toolCallId,
            )
            // Ship 2: consent-free read tools never pass requestConsent, so no
            // segment exists when their first update arrives. Auto-create one
            // (agent 'orchestrator', readonly) and publish a proposal-shaped
            // event so the renderer consumes it through the same uniform
            // proposal -> state channel as consent-gated calls.
            if (!segment && isReadTool(update.name)) {
              const call = {
                type: 'toolCall',
                id: update.toolCallId,
                name: update.name,
                arguments: (update.args ?? {}) as Record<string, unknown>,
              } as const
              const summary = summarizeToolCall(call)
              segment = {
                kind: 'toolCall',
                toolCallId: update.toolCallId,
                agent: summary.agent,
                summary: summary.summary,
                args: update.args,
                state: update.state,
                readonly: true,
              }
              segments.push(segment)
              broadcast('event:tool-call-proposal', {
                sessionId,
                messageId: assistantMsgId,
                toolCallId: segment.toolCallId,
                agent: segment.agent,
                summary: segment.summary,
                args: segment.args,
                readonly: true,
              })
            }
            if (segment) {
              segment.state = update.state
              segment.args = update.args
              if (update.resultText !== undefined) segment.resultText = update.resultText
              if (update.items !== undefined) {
                segment.items = update.items
                // Lift cancel identity from checklist item when not top-level.
                const itemRun = update.items.find((it) => it.runId)?.runId
                if (itemRun) segment.runId = itemRun
              }
              if (update.artifact !== undefined) segment.artifact = update.artifact
              if (update.runId !== undefined) segment.runId = update.runId
            }
            // Durable running/done (incl. artifact + runId) on SessionStore.
            store.patchPendingAssistantSegments({
              id: sessionId,
              scope: args.scope,
              ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
              assistantMsgId,
              segments: withThinkingTitles(segments),
            })
            const broadcastRunId =
              update.runId
              ?? (update.items?.find((it) => it.runId)?.runId)
              ?? (segment?.runId)
            broadcast('event:tool-call-state', {
              sessionId,
              messageId: assistantMsgId,
              toolCallId: update.toolCallId,
              state: update.state,
              ...(update.resultText !== undefined ? { resultText: update.resultText } : {}),
              ...(update.items !== undefined ? { items: update.items } : {}),
              ...(update.artifact !== undefined ? { artifact: update.artifact } : {}),
              ...(broadcastRunId !== undefined ? { runId: broadcastRunId } : {}),
            })
          },
          onTextDelta: (delta) => append('text', delta),
          onThinkingDelta: (delta) => append('thinking', delta),
          onAttemptRollback,
        })
        const aggregate = aggregateRuntimeResults(runtimeResults)
        // Ship 3: the tools path runs MULTIPLE model calls; finish reflects
        // the FINAL assistant-facing result. An earlier degraded call
        // followed by a clean final one stays invisible by design (v1).
        const finish = finishFromRuntimeResult(runtimeResults.at(-1))
        store.finalizePendingAssistant({
          id: sessionId,
          scope: args.scope,
          ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
          assistantMsgId,
          segments: withThinkingTitles(segments),
          ...(aggregate.tokens ? { tokens: aggregate.tokens } : {}),
          ...(aggregate.cost !== undefined ? { cost: aggregate.cost } : {}),
          llmCallDetail: {
            model: args.route.model,
            latencyMs: Date.now() - startedAt,
            ...(aggregate.tokens ? { tokens: aggregate.tokens } : {}),
            ...(aggregate.cost !== undefined ? { cost: aggregate.cost } : {}),
          },
          assistantMetadata: { respondedModel: args.respondedModelKey },
          outcome: { kind: 'ok', ...(finish ? { finish } : {}) },
        })
        // Ship 1: fire the one-shot, non-blocking auto-title call (no-op
        // unless this is the first ok finalize of an auto-titled session).
        maybeAutoTitle(args, assistantMsgId)
        broadcast('event:chat-streaming-done', { sessionId, messageId: assistantMsgId, ok: true })
      } catch (err) {
        store.finalizePendingAssistant({
          id: sessionId,
          scope: args.scope,
          ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
          assistantMsgId,
          segments: withThinkingTitles(segments),
          outcome: isAbortError(err)
            ? { kind: 'aborted' }
            : { kind: 'error', message: err instanceof Error ? err.message : String(err) },
        })
        broadcast('event:chat-streaming-done', {
          sessionId,
          messageId: assistantMsgId,
          ok: false,
          error: isAbortError(err) ? 'aborted' : err instanceof Error ? err.message : String(err),
        })
      }
    } else {
      // Raw streaming + abort/error normalization is shared with the editor
      // rewrite loop via runStreamingTurn; this turn owns only the session
      // persistence + broadcast around it.
      const turn = await runStreamingTurn({
        runtime,
        request: {
          agent: 'chat',
          stage: 'chat',
          bookId: args.bookId,
          messages: args.history,
          route: args.route,
          signal: abortController.signal,
          ...(args.reasoningEffort !== undefined ? { reasoningEffort: args.reasoningEffort } : {}),
        },
        onTextDelta: (delta) => append('text', delta),
        onThinkingDelta: (delta) => append('thinking', delta),
        onAttemptRollback,
      })
      if (turn.ok) {
        const { result } = turn
        const finish = finishFromRuntimeResult(result)
        store.finalizePendingAssistant({
          id: sessionId,
          scope: args.scope,
          ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
          assistantMsgId,
          segments: withThinkingTitles(segments),
          ...(result.tokens ? { tokens: result.tokens } : {}),
          ...(result.cost !== undefined ? { cost: result.cost } : {}),
          llmCallDetail: {
            model: args.route.model,
            latencyMs: turn.latencyMs,
            ...(result.tokens ? { tokens: result.tokens } : {}),
            ...(result.cost !== undefined ? { cost: result.cost } : {}),
          },
          assistantMetadata: { respondedModel: args.respondedModelKey },
          outcome: { kind: 'ok', ...(finish ? { finish } : {}) },
        })
        // Ship 1: fire the one-shot, non-blocking auto-title call (no-op
        // unless this is the first ok finalize of an auto-titled session).
        maybeAutoTitle(args, assistantMsgId)
        broadcast('event:chat-streaming-done', { sessionId, messageId: assistantMsgId, ok: true })
      } else {
        store.finalizePendingAssistant({
          id: sessionId,
          scope: args.scope,
          ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
          assistantMsgId,
          segments: withThinkingTitles(segments),
          outcome: turn.aborted ? { kind: 'aborted' } : { kind: 'error', message: turn.error },
        })
        broadcast('event:chat-streaming-done', {
          sessionId,
          messageId: assistantMsgId,
          ok: false,
          error: turn.aborted ? 'aborted' : turn.error,
        })
      }
    }
  } finally {
    activeStreams.delete(sessionId)
    finalSession = emitSessionUpdated(store, broadcast, sessionId, args.scope, args.bookRoot)
  }

  if (!finalSession) throw new Error(`Session vanished mid-stream: ${sessionId}`)
  const assistantMsg = finalSession.messages.find((m) => m.id === assistantMsgId)
  if (!assistantMsg) throw new Error(`Assistant message vanished: ${assistantMsgId}`)
  const userMsg = userMsgId
    ? finalSession.messages.find((m) => m.id === userMsgId)
    : undefined
  if (userMsgId && !userMsg) throw new Error(`User message vanished: ${userMsgId}`)
  return {
    ...(userMsg ? { userMsg } : {}),
    assistantMsg,
  }
}

export class SessionHandlers {
  private readonly adoptRequests = new Map<
    string,
    Promise<IpcResponse['session:adopt-to-book']>
  >()
  private readonly adoptInFlight = new Map<string, {
    signature: string
    pending: Promise<IpcResponse['session:adopt-to-book']>
  }>()
  private readonly foundationRecoveryInFlight = new Set<string>()

  constructor(private readonly deps: SessionHandlersDeps) {}

  async listScratch(): Promise<SessionRef[]> {
    return this.deps.store.listScratch()
  }

  async listByBook(input: IpcRequest['session:list-by-book']): Promise<SessionRef[]> {
    const bookRoot = this.resolveBookRootStrict(input.bookId)
    return this.deps.store.listByBook({
      bookRoot,
      bookId: input.bookId,
    })
  }

  async createScratch(input: IpcRequest['session:create-scratch']): Promise<SessionRef> {
    const ref = this.deps.store.createScratch({ ...(input.title ? { title: input.title } : {}) })
    this.deps.broadcast('event:session-created', { ref })
    return ref
  }

  async createInBook(input: IpcRequest['session:create-in-book']): Promise<SessionRef> {
    const bookRoot = this.resolveBookRootStrict(input.bookId)
    const ref = this.deps.store.createInBook({
      bookRoot,
      bookId: input.bookId,
      ...(input.title ? { title: input.title } : {}),
    })
    this.deps.broadcast('event:session-created', { ref })
    return ref
  }

  async read(input: IpcRequest['session:read']): Promise<Session> {
    const session = this.readEither(input.id)
    if (!session) throw new Error(`Session not found: ${input.id}`)
    return session
  }

  async recoverFoundation(
    input: IpcRequest['session:recover-foundation'],
  ): Promise<IpcResponse['session:recover-foundation']> {
    this.assertSessionNotAdopting(input.sessionId)
    if (this.foundationRecoveryInFlight.has(input.sessionId)) {
      throw new Error('Foundation recovery is already in progress')
    }
    const session = this.requireSession(input.sessionId)
    if (session.scope !== 'scratch') {
      throw new Error('Foundation recovery is available only in Scratch')
    }
    if (!session.foundationRecovery && !session.foundationRecoveryError) {
      if (input.command.kind === 'restore' && session.foundationInterview) return session
      throw new Error('No Foundation recovery is pending for this Scratch session')
    }
    this.foundationRecoveryInFlight.add(input.sessionId)
    try {
      if (input.command.kind === 'restore') {
        const restored = this.deps.store.recoverFoundation({
          id: session.id,
          scope: 'scratch',
          recoveryId: input.command.recoveryId,
        })
        emitSessionUpdated(this.deps.store, this.deps.broadcast, session.id, 'scratch', undefined)
        return restored
      }
      if (input.command.confirmed !== true) {
        throw new Error('Restarting Foundation recovery requires explicit confirmation')
      }
      this.deps.store.clearFoundationRecovery({
        id: session.id,
        scope: 'scratch',
        ...(input.command.expectedRecoveryId
          ? { expectedRecoveryId: input.command.expectedRecoveryId }
          : {}),
      })
      return this.foundationCommand({
        sessionId: session.id,
        command: { kind: 'start' },
      })
    } finally {
      this.foundationRecoveryInFlight.delete(input.sessionId)
    }
  }

  async stopChat(
    input: IpcRequest['session:stop-chat'],
  ): Promise<IpcResponse['session:stop-chat']> {
    const controller = activeStreams.get(input.sessionId)
    if (!controller) return { ok: false, reason: 'no-active-stream' }
    controller.abort()
    return { ok: true }
  }

  async answerQuestion(
    input: IpcRequest['session:answer-question'],
  ): Promise<IpcResponse['session:answer-question']> {
    this.assertSessionNotAdopting(input.sessionId)
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    if (session.scope !== 'scratch') throw new Error('Ask Question is currently available only in Scratch')
    const message = session.messages.find((candidate) => candidate.id === input.messageId)
    if (!message?.segments) throw new Error(`Ask message not found: ${input.messageId}`)
    const segmentIndex = message.segments.findIndex(
      (candidate) => candidate.kind === 'askQuestion'
        && candidate.questionId === input.questionId
        && candidate.revision === input.revision,
    )
    const segment = message.segments[segmentIndex]
    if (!segment || segment.kind !== 'askQuestion') {
      throw new Error('This Ask response is stale or belongs to another revision')
    }
    if (segment.state !== 'waiting') {
      throw new Error('This Ask question has already been resolved')
    }
    const response = AskQuestionResponseSchema.parse(input.response) as AskQuestionResponse
    const interview = session.foundationInterview
    let foundationMode: FoundationQuestionMode | undefined
    if (segment.interviewId) {
      if (!interview || interview.id !== segment.interviewId) {
        throw new Error('This interview is no longer active')
      }
      const current = interview.currentQuestion
      if (
        !current
        || current.messageId !== message.id
        || current.questionId !== segment.questionId
        || current.revision !== segment.revision
      ) {
        throw new Error('This interview response is stale')
      }
      foundationMode = foundationInteractionModeForQuestion(interview, segment)
      if (foundationMode.kind === 'brief_revision') {
        assertBriefRevisionQuestion(interview, segment, foundationMode)
      }
    }
    if (response.kind === 'option') {
      const option = findAskOption(segment, response.optionId)
      if (!option) throw new Error(`Unknown Ask option: ${response.optionId}`)
    }
    const archivedBeforeResponse = segment.interviewId && interview
      ? ensureFoundationEvidenceArchive(interview, session.messages)
      : interview
    const nextSegment: AskQuestionSegment = {
      ...segment,
      response,
      state: response.kind === 'skipped'
        ? 'skipped'
        : response.kind === 'cancelled'
          ? 'cancelled'
          : 'answered',
    }
    const segments = [...message.segments]
    segments[segmentIndex] = nextSegment
    this.deps.store.patchAssistantSegments({
      id: session.id,
      scope: 'scratch',
      assistantMsgId: message.id,
      segments,
    })

    if (!this.readEither(session.id)) {
      throw new Error(`Session vanished after Ask response: ${session.id}`)
    }
    if (segment.interviewId) {
      if (!archivedBeforeResponse) throw new Error('This interview is no longer active')
      const interactionMode = foundationMode ?? { kind: 'explore' as const }
      const responseBase = interactionMode.kind === 'supplemental_question'
        ? archivedBeforeResponse
        : response.kind === 'cancelled'
        ? archivedBeforeResponse
        : interactionMode.kind === 'brief_revision'
          ? archivedBeforeResponse
          : withoutFoundationBrief(archivedBeforeResponse)
      const updatedInterview = recordFoundationResponse(responseBase, nextSegment, response)
      const liveAfterResponse = this.requireSession(session.id)
      const archivedInterview = ensureFoundationEvidenceArchive(
        updatedInterview,
        liveAfterResponse.messages,
      )
      const decisionId = nextSegment.anchorKey
        ? `anchor:${nextSegment.anchorKey}`
        : `supplemental:${nextSegment.questionId}`
      const withDecisionEvidence: FoundationInterviewV1 = response.kind === 'cancelled'
        ? archivedInterview
        : {
            ...archivedInterview,
            evidenceArchive: archiveFoundationDecision(archivedInterview.evidenceArchive!, {
              segment: nextSegment,
              response,
              decisionId,
              ...(response.kind === 'option' && response.note?.trim()
                ? { reason: response.note.trim() }
                : {}),
            }),
          }
      const persistedInterview = interactionMode.kind === 'supplemental_question'
        ? prepareFoundationAfterSupplemental(
            withDecisionEvidence,
            interactionMode,
            response.kind !== 'cancelled',
          )
        : response.kind !== 'cancelled' && interactionMode.kind === 'brief_revision'
          ? prepareFoundationBriefReview(withDecisionEvidence, interactionMode)
          : withDecisionEvidence
      this.deps.store.setFoundationInterview({
        id: session.id,
        scope: 'scratch',
        interview: persistedInterview,
      })
      emitSessionUpdated(this.deps.store, this.deps.broadcast, session.id, 'scratch', undefined)
      if (response.kind === 'cancelled') {
        return this.requireSession(session.id)
      }
      if (interactionMode.kind === 'brief_revision') {
        return this.requireSession(session.id)
      }
      if (interactionMode.kind === 'supplemental_question') {
        return this.requireSession(session.id)
      }
      return this.runFoundationStep(
        this.requireSession(session.id),
        persistedInterview,
        `作者刚刚回答了“${segment.question}”：\n${askResponseText(segment, response)}\n请根据账本选择下一个最有价值的锚点；满足条件时也可以提交可立项建议。`,
      )
    }

    emitSessionUpdated(this.deps.store, this.deps.broadcast, session.id, 'scratch', undefined)
    if (response.kind === 'cancelled') return this.requireSession(session.id)
    const activeProvider = this.deps.providerStore.getActive()
    if (!activeProvider) throw new Error('No active provider configured')
    const original = resolveModelOverride(message.metadata?.respondedModel, this.deps.providerStore)
    const provider = original?.provider ?? activeProvider
    const model = original?.modelSlug ?? activeProvider.defaultModel
    const toolsActive = composerModelSupportsTools(this.deps.pipelineHost, provider, model)
    const reasoningEffort = mapReasoningEffort(
      resolveDefaultReasoningLevel(undefined, provider, model),
    )
    const currentSession = this.requireSession(session.id)
    const history = takeLastTurns(activeMessages(currentSession), 20)
    const systemMsg = `${appendOrchestratorSuffix(
      lookupSystemPrompt(currentSession.systemPromptKey),
      toolsActive,
    )}${toolsActive ? `\n\n${SCRATCH_ASK_PROMPT}` : ''}`
    const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
    await runStreamingChatTurn({
      sessionId: session.id,
      scope: 'scratch',
      bookId: 'scratch',
      userText: askResponseText(segment, response),
      newUserMessage: false,
      history: [
        { role: 'system', content: systemMsg },
        ...history.map((item) => ({
          role: item.role as 'user' | 'assistant',
          content: messageContentForModel(item),
        })),
        { role: 'user', content: askResponseText(segment, response) },
      ],
      route: {
        matched: false,
        provider: provider.id,
        model,
        temperature: provider.temperature,
      },
      ...(reasoningEffort ? { reasoningEffort } : {}),
      respondedModelKey: `${provider.id}::${model}` as ModelOverrideKey,
      broadcast: this.deps.broadcast,
      store: this.deps.store,
      runtime,
      toolsActive,
      allowAskTool: true,
      bookManager: this.deps.bookManager,
      ...(this.deps.outlineHandlers ? { outlineHandlers: this.deps.outlineHandlers } : {}),
    })
    return this.requireSession(session.id)
  }

  async foundationCommand(
    input: IpcRequest['foundation:command'],
  ): Promise<IpcResponse['foundation:command']> {
    this.assertSessionNotAdopting(input.sessionId)
    const session = this.requireSession(input.sessionId)
    if (session.scope !== 'scratch') throw new Error('/grill is available only in Scratch')
    const command = input.command

    if (command.kind === 'start') {
      if (session.foundationRecovery || session.foundationRecoveryError) {
        throw new Error('Foundation 数据待恢复；请先尝试恢复，或确认以当前材料重新开始')
      }
      const existing = session.foundationInterview
      if (existing && (existing.status === 'active' || existing.status === 'paused')) {
        if (existing.interactionMode?.kind === 'brief_review' && existing.briefDraft) {
          this.persistFoundation(session, {
            ...existing,
            status: 'ready',
            updatedAt: new Date().toISOString(),
          })
          return this.requireSession(session.id)
        }
        const resumed = { ...existing, status: 'active' as const, updatedAt: new Date().toISOString() }
        this.persistFoundation(session, resumed)
        if (existing.currentQuestion) return this.requireSession(session.id)
        return this.runFoundationStep(
          this.requireSession(session.id),
          resumed,
          '恢复立项访谈。根据现有账本选择下一道问题。',
        )
      }
      const activeProvider = this.deps.providerStore.getActive()
      if (!activeProvider) throw new Error('No active provider configured')
      const override = resolveModelOverride(command.modelOverride, this.deps.providerStore)
      const provider = override?.provider ?? activeProvider
      const model = override?.modelSlug ?? activeProvider.defaultModel
      if (selectedModelExplicitlyLacksTools(provider, model)) {
        throw new Error('当前模型元数据明确不支持工具调用，请切换模型后再启动 /grill')
      }
      const interview = createFoundationInterview({
        messages: activeMessages(session),
        providerId: provider.id,
        modelSlug: model,
        ...(command.reasoningLevel ? { reasoningLevel: command.reasoningLevel } : {}),
      })
      this.persistFoundation(session, interview)
      return this.runFoundationStep(
        this.requireSession(session.id),
        interview,
        '开始立项访谈。先检查来源快照和空缺，选择最值得优先确定的一个锚点。',
      )
    }

    const interview = session.foundationInterview
    if (!interview) throw new Error('No Foundation interview exists in this Scratch session')

    if (command.kind === 'pause') {
      this.persistFoundation(session, {
        ...interview,
        status: 'paused',
        updatedAt: new Date().toISOString(),
      })
      return this.requireSession(session.id)
    }
    if (command.kind === 'resume') {
      if (interview.interactionMode?.kind === 'brief_review' && interview.briefDraft) {
        this.persistFoundation(session, {
          ...interview,
          status: 'ready',
          updatedAt: new Date().toISOString(),
        })
        return this.requireSession(session.id)
      }
      if (interview.currentQuestion) {
        this.persistFoundation(session, {
          ...interview,
          status: 'active',
          updatedAt: new Date().toISOString(),
        })
        return this.requireSession(session.id)
      }
      return this.runFoundationStep(
        session,
        { ...interview, status: 'active', updatedAt: new Date().toISOString() },
        interview.interactionMode?.kind === 'supplemental_question'
          ? '恢复作者明确要求的补充追问。提出一道尚未问过的补充问题，必须省略 anchorKey；回答后返回 Foundation Brief。'
          : '恢复立项访谈。根据现有账本选择下一道问题。',
      )
    }
    if (command.kind === 'restart') {
      const provider = this.resolveFoundationProvider(interview.model.providerId)
      let archivedInterview = ensureFoundationEvidenceArchive(interview, session.messages)
      if (archivedInterview.briefDraft) {
        archivedInterview = {
          ...archivedInterview,
          evidenceArchive: archiveFoundationBrief(
            archivedInterview.evidenceArchive!,
            archivedInterview.briefDraft,
          ),
        }
      }
      const fresh = createFoundationInterview({
        messages: activeMessages(session),
        providerId: provider.id,
        modelSlug: interview.model.modelSlug,
        ...(interview.model.reasoningLevel
          ? { reasoningLevel: interview.model.reasoningLevel }
          : {}),
      })
      const restarted: FoundationInterviewV1 = {
        ...fresh,
        evidenceArchive: archivedInterview.evidenceArchive!,
        briefHistory: archivedInterview.briefHistory ?? [],
      }
      this.persistFoundation(session, restarted)
      return this.runFoundationStep(
        this.requireSession(session.id),
        restarted,
        '以当前材料重新开始立项访谈，选择最值得优先确定的一个锚点。',
      )
    }
    if (command.kind === 'toggle-lock') {
      const found = this.requireCurrentQuestion(session, interview, command)
      const fusionGeneration = found.segment.foundationFusion?.generation
      if (fusionGeneration?.candidates.some((candidate) => candidate.id === command.optionId)) {
        const locked = new Set(fusionGeneration.lockedCandidateIds ?? [])
        if (fusionGeneration.stale && !locked.has(command.optionId)) {
          throw new Error('不能钉住已经过期的 Fusion 候选')
        }
        if (locked.has(command.optionId)) locked.delete(command.optionId)
        else locked.add(command.optionId)
        this.patchAskSegment(session, found.message, found.segmentIndex, {
          ...found.segment,
          foundationFusion: {
            ...found.segment.foundationFusion!,
            generation: {
              ...fusionGeneration,
              lockedCandidateIds: [...locked],
            },
          },
        })
        return this.requireSession(session.id)
      }
      if (!found.segment.options.some((option) => option.id === command.optionId)) {
        throw new Error(`Unknown option: ${command.optionId}`)
      }
      const locked = new Set(found.segment.lockedOptionIds ?? [])
      if (locked.has(command.optionId)) locked.delete(command.optionId)
      else locked.add(command.optionId)
      this.patchAskSegment(session, found.message, found.segmentIndex, {
        ...found.segment,
        lockedOptionIds: [...locked],
      })
      return this.requireSession(session.id)
    }
    if (command.kind === 'reroll') {
      return this.rerollFoundationQuestion(session, interview, command)
    }
    if (command.kind === 'update-fusion-draft') {
      return this.updateFoundationFusionDraft(session, interview, command)
    }
    if (command.kind === 'generate-fusion') {
      return this.generateFoundationFusion(session, interview, command)
    }
    if (command.kind === 'set-brief-page') {
      if (!Number.isInteger(command.page) || command.page < 0) {
        throw new Error('Foundation Brief page must be a non-negative integer')
      }
      this.persistFoundation(session, {
        ...interview,
        briefPage: command.page,
        updatedAt: new Date().toISOString(),
      })
      return this.requireSession(session.id)
    }
    if (command.kind === 'ask-supplemental') {
      if (interview.currentQuestion) {
        throw new Error('Resolve the current Foundation question before adding another')
      }
      if (unresolvedAnchors(interview).length > 0) {
        throw new Error('Complete the eight Foundation anchors before adding supplemental questions')
      }
      const supplementalMode: FoundationSupplementalMode = {
        kind: 'supplemental_question',
        ...(interview.briefDraft ? { briefCreatedAt: interview.briefDraft.createdAt } : {}),
        pendingAnchorKeys: pendingBriefAnchorKeys(interview),
      }
      const prepared: FoundationInterviewV1 = {
        ...interview,
        interactionMode: supplementalMode,
        status: 'active',
        updatedAt: new Date().toISOString(),
      }
      this.persistFoundation(session, prepared)
      return this.runFoundationStep(
        this.requireSession(session.id),
        prepared,
        '作者明确要求增加一道补充追问。根据八锚点账本与已有补充问题，提出一个尚未问过、最能揭示跨锚点矛盾、隐含约束或长线执行缺口的问题。必须省略 anchorKey；回答后应用会返回 Foundation Brief，不要连续追问。',
      )
    }
    if (command.kind === 'revise-supplemental') {
      const archivedInterview = ensureFoundationEvidenceArchive(interview, session.messages)
      const decision = (archivedInterview.supplementalQuestions ?? [])
        .find((candidate) => candidate.id === command.supplementalId)
      if (!decision) throw new Error(`Unknown supplemental question: ${command.supplementalId}`)
      const historicalQuestion = this.findLatestFoundationSupplementalQuestion(
        session,
        archivedInterview,
        command.supplementalId,
      )
      if (!historicalQuestion) {
        throw new Error('The supplemental question card is no longer available')
      }
      const { error: _segmentError, ...segmentWithoutError } = historicalQuestion.segment
      void _segmentError
      const reopenedSegment: AskQuestionSegment = {
        ...segmentWithoutError,
        revision: historicalQuestion.segment.revision + 1,
        state: 'waiting',
      }
      this.patchAskSegment(
        session,
        historicalQuestion.message,
        historicalQuestion.segmentIndex,
        reopenedSegment,
      )
      const liveSession = this.requireSession(session.id)
      const liveInterview = liveSession.foundationInterview ?? archivedInterview
      const {
        readinessConflicts: _readinessConflicts,
        readinessConflictsBasis: _readinessConflictsBasis,
        readinessRationale: _readinessRationale,
        ...withoutStaleReadiness
      } = liveInterview
      void _readinessConflicts
      void _readinessConflictsBasis
      void _readinessRationale
      this.persistFoundation(liveSession, {
        ...withoutStaleReadiness,
        interactionMode: {
          kind: 'supplemental_question',
          supplementalId: decision.id,
          ...(archivedInterview.briefDraft
            ? { briefCreatedAt: archivedInterview.briefDraft.createdAt }
            : {}),
          pendingAnchorKeys: pendingBriefAnchorKeys(archivedInterview),
        },
        currentQuestion: {
          messageId: historicalQuestion.message.id,
          questionId: reopenedSegment.questionId,
          revision: reopenedSegment.revision,
        },
        status: 'active',
        updatedAt: new Date().toISOString(),
      })
      return this.requireSession(session.id)
    }
    if (command.kind === 'mark-na') {
      const archivedInterview = ensureFoundationEvidenceArchive(interview, session.messages)
      const anchor = archivedInterview.anchors[command.anchorKey]
      const found = archivedInterview.currentQuestion
        ? this.requireCurrentQuestion(session, archivedInterview, archivedInterview.currentQuestion)
        : null
      const interactionMode = found
        ? foundationInteractionModeForQuestion(archivedInterview, found.segment)
        : archivedInterview.interactionMode ?? { kind: 'explore' as const }
      if (interactionMode.kind === 'brief_revision') {
        if (!found || command.anchorKey !== interactionMode.anchorKey) {
          throw new Error('This Foundation Brief revision targets another anchor')
        }
        assertBriefRevisionQuestion(archivedInterview, found.segment, interactionMode)
      }
      const {
        option: _option,
        customText: _customText,
        ...anchorWithoutValue
      } = anchor
      void _option
      void _customText
      const now = new Date().toISOString()
      let nextInterview: FoundationInterviewV1 = {
        ...(interactionMode.kind === 'brief_revision'
          ? withoutFoundationCurrentQuestion(archivedInterview)
          : withoutFoundationBrief(withoutFoundationCurrentQuestion(archivedInterview))),
        anchors: {
          ...archivedInterview.anchors,
          [command.anchorKey]: {
            ...anchorWithoutValue,
            status: 'na',
            updatedAt: now,
          },
        },
        updatedAt: now,
      }
      if (found) {
        if (found.segment.anchorKey === command.anchorKey) {
          this.patchAskSegment(session, found.message, found.segmentIndex, {
            ...found.segment,
            state: 'answered',
            response: { kind: 'freeform', text: 'N/A（不适用）' },
          })
        }
        nextInterview = {
          ...nextInterview,
          evidenceArchive: archiveFoundationDecision(nextInterview.evidenceArchive!, {
            segment: found.segment,
            response: { kind: 'freeform', text: 'N/A（不适用）' },
            decisionId: `anchor:${command.anchorKey}`,
          }),
        }
      }
      if (interactionMode.kind === 'brief_revision') {
        nextInterview = prepareFoundationBriefReview(nextInterview, interactionMode)
      }
      this.persistFoundation(this.requireSession(session.id), nextInterview)
      nextInterview = this.requireSession(session.id).foundationInterview ?? nextInterview
      if (interactionMode.kind === 'brief_revision') {
        return this.requireSession(session.id)
      }
      return this.runFoundationStep(
        this.requireSession(session.id),
        nextInterview,
        `作者将“${anchor.label}”明确标记为 N/A。继续选择下一项。`,
      )
    }
    if (command.kind === 'revise-anchor') {
      const archivedInterview = ensureFoundationEvidenceArchive(interview, session.messages)
      const anchor = archivedInterview.anchors[command.anchorKey]
      const returnStatus: Exclude<FoundationAnchorStatus, 'needs_review'> =
        anchor.status === 'needs_review'
          ? archivedInterview.briefDraft?.anchors.find(
              (candidate) => candidate.key === command.anchorKey,
            )?.status ?? 'unanswered'
          : anchor.status
      const historicalQuestion = this.findLatestFoundationQuestionForAnchor(
        session,
        archivedInterview,
        command.anchorKey,
      )
      const {
        currentQuestion: _currentQuestion,
        error: _error,
        readinessConflicts: _readinessConflicts,
        readinessConflictsBasis: _readinessConflictsBasis,
        readinessRationale: _readinessRationale,
        ...interviewWithoutDerivedState
      } = archivedInterview
      void _currentQuestion
      void _error
      void _readinessConflicts
      void _readinessConflictsBasis
      void _readinessRationale
      const revised: FoundationInterviewV1 = {
        ...interviewWithoutDerivedState,
        interactionMode: archivedInterview.briefDraft
          ? {
              kind: 'brief_revision',
              anchorKey: command.anchorKey,
              briefCreatedAt: archivedInterview.briefDraft.createdAt,
              pendingAnchorKeys: pendingBriefAnchorKeys(archivedInterview),
              returnStatus,
            }
          : { kind: 'explore' },
        anchors: {
          ...archivedInterview.anchors,
          [command.anchorKey]: {
            ...anchor,
            status: 'needs_review',
            reviewReason: '作者主动要求回改此锚点',
            updatedAt: new Date().toISOString(),
          },
        },
        status: 'active',
        updatedAt: new Date().toISOString(),
      }
      if (historicalQuestion) {
        const { error: _segmentError, ...segmentWithoutError } = historicalQuestion.segment
        void _segmentError
        const reopenedSegment: AskQuestionSegment = {
          ...segmentWithoutError,
          revision: historicalQuestion.segment.revision + 1,
          state: 'waiting',
        }
        this.patchAskSegment(
          session,
          historicalQuestion.message,
          historicalQuestion.segmentIndex,
          reopenedSegment,
        )
        this.persistFoundation(this.requireSession(session.id), {
          ...revised,
          currentQuestion: {
            messageId: historicalQuestion.message.id,
            questionId: reopenedSegment.questionId,
            revision: reopenedSegment.revision,
          },
        })
        return this.requireSession(session.id)
      }
      this.persistFoundation(session, revised)
      return this.runFoundationStep(
        this.requireSession(session.id),
        revised,
        `作者要求回改“${anchor.label}”，但该锚点没有可恢复的历史卡组。重新生成一道三卡问题；保留下游答案，并通过 impactReview 只标记真正受影响的锚点。`,
      )
    }
    if (command.kind === 'return-to-brief') {
      if (!interview.briefDraft) {
        throw new Error('No Foundation Brief is available to return to')
      }
      const found = this.requireCurrentQuestion(session, interview, command)
      if (!found.segment.anchorKey) {
        throw new Error('The current Ask question is not a Foundation anchor')
      }
      const briefAnchors = new Map(
        interview.briefDraft.anchors.map((anchor) => [anchor.key, anchor] as const),
      )
      if (!briefAnchors.has(found.segment.anchorKey)) {
        throw new Error('The current anchor is not part of the saved Foundation Brief')
      }
      const interactionMode = foundationInteractionModeForQuestion(interview, found.segment)
      const revisionMode = interactionMode.kind === 'brief_revision'
        ? interactionMode
        : undefined
      this.patchAskSegment(session, found.message, found.segmentIndex, {
        ...found.segment,
        state: restoredAskState(found.segment),
      })
      const liveSession = this.requireSession(session.id)
      const liveInterview = liveSession.foundationInterview ?? interview
      const restoredAnchors = { ...liveInterview.anchors }
      const restoreKeys = interview.interactionMode
        ? [found.segment.anchorKey]
        : [...briefAnchors.keys()]
      for (const key of restoreKeys) {
        const briefAnchor = briefAnchors.get(key)
        if (!briefAnchor) continue
        const current = restoredAnchors[key]
        const { reviewReason: _reviewReason, ...withoutReview } = current
        void _reviewReason
        restoredAnchors[key] = {
          ...withoutReview,
          status: key === found.segment.anchorKey
            ? revisionMode?.returnStatus ?? briefAnchor.status
            : briefAnchor.status,
        }
      }
      const {
        currentQuestion: _currentQuestion,
        error: _error,
        ...withoutQuestion
      } = liveInterview
      void _currentQuestion
      void _error
      this.persistFoundation(liveSession, {
        ...withoutQuestion,
        anchors: restoredAnchors,
        interactionMode: {
          kind: 'brief_review',
          briefCreatedAt: interview.briefDraft.createdAt,
          pendingAnchorKeys: revisionMode?.pendingAnchorKeys ?? [],
        },
        status: 'ready',
        updatedAt: new Date().toISOString(),
      })
      return this.requireSession(session.id)
    }
    if (command.kind === 'generate-brief') {
      if (interview.version === 3 && interview.briefLifecycle) {
        assertFoundationLifecycleExpectation(interview as FoundationInterviewV3, command)
      }
      return this.generateFoundationBrief(session, interview)
    }
    if (command.kind === 'confirm-brief') {
      const lifecycleInterview = reconcileFoundationBriefLifecycle({ ...session, foundationInterview: interview })
      if (!lifecycleInterview) throw new Error('Foundation lifecycle is unavailable')
      assertFoundationLifecycleExpectationShape(command)
      if (isFoundationConfirmationReplay(lifecycleInterview, command)) {
        return this.requireSession(session.id)
      }
      assertStrictFoundationLifecycleExpectation(lifecycleInterview, command)
      const lifecycle = lifecycleInterview.briefLifecycle
      if (lifecycle.operation.kind === 'generating') {
        throw new Error('Foundation Brief 正在更新，不能确认旧候选')
      }
      const candidateRef = lifecycle.candidateRef
      if (!sameFoundationBriefRef(command.expectedBriefRef, candidateRef)) {
        throw new Error('FOUNDATION_CONFLICT: Foundation Brief 候选已经变化，请重新复核')
      }
      const artifact = lifecycle.artifacts.find((candidate) =>
        sameFoundationBriefRef(candidate.ref, candidateRef))
      if (!artifact) throw new Error('Generate the Foundation Brief before confirming it')
      if (lifecycle.view.candidateState !== 'ready') {
        throw new Error('Foundation Brief 的依据已经变化，必须更新后才能确认')
      }
      if (lifecycle.view.commentGate.kind !== 'clear') {
        throw new Error('Foundation Brief 仍有未落证的作者补充，必须回改后更新才能确认')
      }
      if (lifecycle.view.weakLinkGate.kind !== 'clear') {
        throw new Error('Foundation Brief 仍有待处置的弱链，必须回改、接受风险或标记不阻塞后才能确认')
      }
      if (artifact.brief.version === 3 && artifact.brief.unresolved.length > 0) {
        throw new Error('Foundation Brief 仍有未决锚点；强制生成只能预览，必须补齐或明确标记 N/A 后才能确认')
      }
      if (
        artifact.brief.version === 2
        && (
          artifact.brief.reviewState !== 'ready'
          || (artifact.brief.unresolvedCommentIds?.length ?? 0) > 0
        )
      ) throw new Error('Foundation Brief 仍有未落证的作者补充，必须回改后更新才能确认')
      const confirmed = addFoundationBriefConfirmation(lifecycleInterview, {
        briefRef: artifact.ref,
        mode: 'confirm_generated',
        operationId: command.operationId,
        previousConfirmationId: command.expectedConfirmationId,
      })
      this.persistFoundation(session, {
        ...confirmed,
        status: 'confirmed',
        briefDraft: artifact.brief,
        confirmedBrief: artifact.brief,
        updatedAt: new Date().toISOString(),
      })
      return this.requireSession(session.id)
    }
    if (command.kind === 'carry-forward-brief') {
      const lifecycleInterview = reconcileFoundationBriefLifecycle({ ...session, foundationInterview: interview })
      if (!lifecycleInterview) throw new Error('Foundation lifecycle is unavailable')
      assertFoundationLifecycleExpectationShape(command)
      if (isFoundationConfirmationReplay(lifecycleInterview, command)) {
        return this.requireSession(session.id)
      }
      assertStrictFoundationLifecycleExpectation(lifecycleInterview, command)
      const lifecycle = lifecycleInterview.briefLifecycle
      const activeConfirmation = lifecycle.view.activeConfirmation
      if (!activeConfirmation || lifecycle.view.freshness !== 'stale') {
        throw new Error('只有已确认且待复核的旧 Brief 才能沿用')
      }
      if (
        !sameFoundationBriefRef(command.expectedBriefRef, activeConfirmation.briefRef)
        || (
          lifecycle.view.candidateState === 'ready'
          && !sameFoundationBriefRef(lifecycle.view.candidateBriefRef, activeConfirmation.briefRef)
        )
      ) {
        throw new Error('已有待复核的新 Foundation Brief，不能沿用旧稿')
      }
      if (lifecycle.view.commentGate.kind !== 'clear') {
        throw new Error('作者补充仍待落证，不能沿用旧 Brief')
      }
      if (lifecycle.view.weakLinkGate.kind !== 'clear') {
        throw new Error('Foundation Brief 仍有待处置的弱链，不能沿用旧 Brief')
      }
      if (lifecycle.operation.kind === 'generating') {
        throw new Error('Foundation Brief 正在更新，请先等待或取消')
      }
      const artifact = lifecycle.artifacts.find((candidate) =>
        sameFoundationBriefRef(candidate.ref, activeConfirmation.briefRef))
      if (!artifact) throw new Error('上次确认的 Foundation Brief 已丢失')
      if (artifact.brief.version === 3 && artifact.brief.unresolved.length > 0) {
        throw new Error('Foundation Brief 仍有未决锚点，不能沿用旧稿确认')
      }
      if (
        artifact.legacyVerification === 'unverified'
        && (artifact.brief.anchors.length < FOUNDATION_ANCHOR_KEYS.length || artifact.brief.unresolved.length > 0)
      ) throw new Error('旧版 Foundation Brief 不完整，必须更新后才能确认')
      const carried = addFoundationBriefConfirmation(lifecycleInterview, {
        briefRef: artifact.ref,
        mode: 'carry_forward',
        acknowledgedChangeIds: lifecycle.view.staleChanges.map((change) => change.id),
        operationId: command.operationId,
        previousConfirmationId: command.expectedConfirmationId,
      })
      this.persistFoundation(session, {
        ...carried,
        status: 'confirmed',
        briefDraft: artifact.brief,
        confirmedBrief: artifact.brief,
        updatedAt: new Date().toISOString(),
      })
      return this.requireSession(session.id)
    }
    if (command.kind === 'dispose-weak-link') {
      const lifecycleInterview = reconcileFoundationBriefLifecycle({ ...session, foundationInterview: interview })
      if (!lifecycleInterview) throw new Error('Foundation lifecycle is unavailable')
      assertFoundationLifecycleExpectationShape(command)
      assertStrictFoundationLifecycleExpectation(lifecycleInterview, command)
      if (
        command.disposition !== 'revise'
        && command.disposition !== 'accept_risk'
        && command.disposition !== 'mark_non_blocking'
      ) {
        throw new Error('未知的 Foundation 弱链处置方式')
      }
      if (!command.weakLinkId.trim()) throw new Error('Foundation 弱链标识不能为空')
      const weakLinkNote = typeof command.note === 'string' ? command.note.trim() : undefined
      if (
        command.note !== undefined
        && (
          typeof command.note !== 'string'
          || (weakLinkNote !== undefined
            && weakLinkNote.length > 0
            && !isSafeFoundationV3Text(weakLinkNote))
        )
      ) {
        throw new Error('Foundation 弱链处置说明格式无效')
      }
      const lifecycle = lifecycleInterview.briefLifecycle
      if (lifecycle.operation.kind === 'generating') {
        throw new Error('Foundation Brief 正在更新，不能处置旧候选的弱链')
      }
      const displayBriefRef = lifecycle.view.displayBriefRef
      if (!displayBriefRef) throw new Error('当前没有可处置弱链的 Foundation Brief')
      const artifact = lifecycle.artifacts.find((candidate) =>
        sameFoundationBriefRef(candidate.ref, displayBriefRef))
      if (!artifact || artifact.brief.version !== 3) {
        throw new Error('当前显示的 Foundation Brief 不是可处置弱链的 V3 版本')
      }
      validateFoundationBriefV3Draft({
        interview: lifecycleInterview,
        value: {
          synthesis: artifact.brief.synthesis,
          commentResolutions: [],
        },
      })
      const weakLink = artifact.brief.synthesis.weakLinks.find((candidate) =>
        candidate.id === command.weakLinkId)
      if (!weakLink) throw new Error(`当前 V3 Brief 中不存在弱链：${command.weakLinkId}`)
      const priorDispositions = lifecycle.weakLinkDispositions.filter((disposition) =>
        sameFoundationBriefRef(disposition.briefRef, artifact.ref)
        && disposition.weakLinkId === weakLink.id)
      if (priorDispositions.some((disposition) => disposition.disposition !== 'revise')) {
        throw new Error('FOUNDATION_CONFLICT: 该弱链已被处置，请重新复核')
      }
      if (
        command.disposition === 'revise'
        && priorDispositions.some((disposition) => disposition.disposition === 'revise')
      ) {
        throw new Error('FOUNDATION_CONFLICT: 该弱链已转入回改，请在新 Brief 中继续复核')
      }

      const reviseTarget = command.disposition === 'revise'
        ? weakLink.decisionRefs[0]
        : undefined
      if (command.disposition === 'revise' && !reviseTarget) {
        throw new Error(`弱链 ${weakLink.id} 没有可回改的已确认决定`)
      }
      if (reviseTarget?.kind === 'anchor') {
        const target = lifecycleInterview.anchors[reviseTarget.key]
        if (!target || !['answered', 'custom', 'na'].includes(target.status)) {
          throw new Error(`弱链 ${weakLink.id} 指向的锚点已不再可回改`)
        }
      }
      if (reviseTarget?.kind === 'supplemental') {
        const target = lifecycleInterview.supplementalQuestions?.find((candidate) =>
          candidate.id === reviseTarget.id)
        if (!target || (target.status !== 'answered' && target.status !== 'custom')) {
          throw new Error(`弱链 ${weakLink.id} 指向的补充决定已不再可回改`)
        }
      }

      const disposed = addFoundationWeakLinkDisposition(lifecycleInterview, {
        briefRef: artifact.ref,
        weakLinkId: weakLink.id,
        disposition: command.disposition,
        ...(weakLinkNote ? { note: weakLinkNote } : {}),
      })
      this.persistFoundation(session, {
        ...disposed,
        ...(command.disposition === 'revise'
          ? {}
          : {
              status: 'ready' as const,
              interactionMode: {
                kind: 'brief_review' as const,
                briefCreatedAt: artifact.brief.createdAt,
                pendingAnchorKeys: pendingBriefAnchorKeys(lifecycleInterview),
              },
            }),
        updatedAt: new Date().toISOString(),
      })
      if (command.disposition !== 'revise') return this.requireSession(session.id)
      if (reviseTarget?.kind === 'anchor') {
        return this.foundationCommand({
          sessionId: session.id,
          command: { kind: 'revise-anchor', anchorKey: reviseTarget.key },
        })
      }
      if (reviseTarget?.kind === 'supplemental') {
        return this.foundationCommand({
          sessionId: session.id,
          command: { kind: 'revise-supplemental', supplementalId: reviseTarget.id },
        })
      }
      throw new Error(`弱链 ${weakLink.id} 没有可回改的已确认决定`)
    }
    if (command.kind === 'switch-model') {
      const override = resolveModelOverride(command.modelOverride, this.deps.providerStore)
      if (!override) throw new Error('The selected model is no longer available')
      if (selectedModelExplicitlyLacksTools(override.provider, override.modelSlug)) {
        throw new Error('当前模型元数据明确不支持工具调用，请选择支持工具的模型')
      }
      const now = new Date().toISOString()
      const cacheLineageId = genId('cache')
      const switched: FoundationInterviewV1 = {
        ...interview,
        status: interview.currentQuestion ? 'active' : interview.status,
        model: {
          providerId: override.provider.id,
          modelSlug: override.modelSlug,
          ...(command.reasoningLevel ? { reasoningLevel: command.reasoningLevel } : {}),
        },
        cacheLineageId,
        usageLineages: [
          ...(interview.usageLineages ?? []),
          {
            id: cacheLineageId,
            providerId: override.provider.id,
            modelSlug: override.modelSlug,
            usage: emptyFoundationUsage(),
            createdAt: now,
          },
        ],
        ...(interview.briefDraft?.version === 2
          ? {
              briefDraft: {
                ...interview.briefDraft,
                reviewState: 'needs_review' as const,
              },
            }
          : {}),
        updatedAt: now,
      }
      this.persistFoundation(session, switched)
      return this.requireSession(session.id)
    }
    return assertNever(command)
  }

  async appendMessage(
    input: IpcRequest['session:append-message'],
  ): Promise<IpcResponse['session:append-message']> {
    this.assertSessionNotAdopting(input.sessionId)
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    const provider = this.deps.providerStore.getActive()
    if (!provider) throw new Error('No active provider configured')

    const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
    // Build multi-turn message history: last 20 user/assistant pairs from
    // the active visible messages, then the new userText as the latest user msg.
    const history = takeLastTurns(activeMessages(session), 20)
    // Path B (P6-2-③): editor attachments are folded into the LLM-facing user
    // content as a reference block. The stored user message keeps only the
    // typed text (userText below), so the transcript isn't polluted.
    const userContentForLlm = foldEditorAttachments(
      input.text,
      input.metadata?.attachments,
    )

    // P5-6: per-message Model override. Parse 'providerId/modelSlug' composite
    // key and re-resolve provider + model. Falls back silently to session
    // default if the override points at a disabled / deleted profile (UI is
    // expected to pre-filter, but back-end is belt-and-braces).
    const override = resolveModelOverride(input.metadata?.modelOverride, this.deps.providerStore)
    const effectiveProvider = override?.provider ?? provider
    const effectiveModel = override?.modelSlug ?? provider.defaultModel
    // P5-7: forward reasoning effort to pi-ai via AgentRuntimeRequest.
    // resolveDefaultReasoningLevel applies the "默认 = auto-on" rule (no explicit
    // pick → lowest meaningful supported level for reasoning models); explicit
    // 'none' stays off; mapReasoningEffort then translates to pi-ai's vocab.
    const reasoningEffort = mapReasoningEffort(
      resolveDefaultReasoningLevel(
        input.metadata?.reasoningLevel,
        effectiveProvider,
        effectiveModel,
      ),
    )
    const toolsActive = composerModelSupportsTools(
      this.deps.pipelineHost,
      effectiveProvider,
      effectiveModel,
    )
    const projState = runtimeStateFromBookManager(this.deps.bookManager)
    const projectHeader = await buildProjectHeaderForSession(this.deps, projState, session.bookId ?? 'scratch')
    const systemMsg = `${projectHeader}\n\n${appendOrchestratorSuffix(
      lookupSystemPrompt(session.systemPromptKey),
      toolsActive,
    )}${session.scope === 'scratch' && toolsActive ? `\n\n${SCRATCH_ASK_PROMPT}` : ''}`
    const messages: AgentMessage[] = [
      { role: 'system', content: systemMsg },
      ...history.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: messageContentForModel(m),
      })),
      { role: 'user', content: userContentForLlm },
    ]
    const locBase = this.locBaseFor(session)
    const result = await runStreamingChatTurn({
      sessionId: input.sessionId,
      scope: locBase.scope,
      ...(locBase.scope === 'book' ? { bookRoot: locBase.bookRoot } : {}),
      bookId: session.bookId ?? 'scratch',
      userText: input.text,
      ...(input.metadata ? { userMetadata: input.metadata } : {}),
      newUserMessage: true,
      history: messages,
      route: {
        matched: false,
        provider: effectiveProvider.id,
        model: effectiveModel,
        temperature: effectiveProvider.temperature,
      },
      ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
      respondedModelKey: `${effectiveProvider.id}::${effectiveModel}` as ModelOverrideKey,
      broadcast: this.deps.broadcast,
      store: this.deps.store,
      runtime,
      toolsActive,
      allowAskTool: session.scope === 'scratch',
      bookManager: this.deps.bookManager,
      ...(this.deps.outlineHandlers ? { outlineHandlers: this.deps.outlineHandlers } : {}),
    })
    if (!result.userMsg) throw new Error(`User message vanished mid-append: ${session.id}`)
    return { userMsg: result.userMsg, assistantMsg: result.assistantMsg }
  }

  async rewindTo(input: IpcRequest['session:rewind-to']): Promise<SessionRef> {
    this.assertSessionNotAdopting(input.sessionId)
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    const locBase = this.locBaseFor(session)
    this.deps.store.dropMessagesAfter({
      ...locBase,
      messageId: input.messageId,
      inclusive: true,
    })
    const updated = this.readEither(session.id)
    if (!updated) throw new Error(`Session vanished mid-rewind: ${session.id}`)
    const ref = this.toRef(updated)
    this.deps.broadcast('event:session-updated', { id: session.id, ref })
    return ref
  }

  async regenerateLast(
    input: IpcRequest['session:regenerate-last'],
  ): Promise<IpcResponse['session:regenerate-last']> {
    this.assertSessionNotAdopting(input.sessionId)
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    const lastAssistant = findLastAssistant(activeMessages(session))
    if (!lastAssistant) throw new Error('No assistant message to regenerate')
    const activeProvider = this.deps.providerStore.getActive()
    if (!activeProvider) throw new Error('No active provider configured')
    const originalOverride = resolveModelOverride(
      lastAssistant.metadata?.respondedModel,
      this.deps.providerStore,
    )
    const retryProvider = originalOverride?.provider ?? activeProvider
    const retryModel = originalOverride?.modelSlug ?? activeProvider.defaultModel

    const locBase = this.locBaseFor(session)
    let versionGroupId = lastAssistant.versionGroupId
    if (!versionGroupId) {
      versionGroupId = genVersionGroupId()
      this.deps.store.tagMessageGroup({
        ...locBase,
        messageId: lastAssistant.id,
        versionGroupId,
        versionIndex: 0,
      })
    }
    const groupedSession = this.readEither(session.id)
    if (!groupedSession) throw new Error(`Session vanished mid-regenerate: ${session.id}`)
    const newIndex = nextVersionIndex(groupedSession.messages, versionGroupId)
    // Build LLM history WITHOUT the assistant being regenerated. Otherwise
    // the model sees its own prior response and treats retry as a continuation.
    const sessionForRegenerate: Session = {
      ...groupedSession,
      messages: groupedSession.messages.filter((m) => m.id !== lastAssistant.id),
    }
    const lastUser = findLastUser(activeMessages(sessionForRegenerate))
    if (!lastUser) throw new Error('No user message to regenerate from')
    const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
    const history = takeLastTurns(activeMessages(sessionForRegenerate), 20)
    const reasoningEffort = mapReasoningEffort(
      resolveDefaultReasoningLevel(
        lastUser.metadata?.reasoningLevel,
        retryProvider,
        retryModel,
      ),
    )
    const toolsActive = composerModelSupportsTools(
      this.deps.pipelineHost,
      retryProvider,
      retryModel,
    )
    const projState = runtimeStateFromBookManager(this.deps.bookManager)
    const projectHeader = await buildProjectHeaderForSession(this.deps, projState, session.bookId ?? 'scratch')
    const systemMsg = `${projectHeader}\n\n${appendOrchestratorSuffix(
      lookupSystemPrompt(sessionForRegenerate.systemPromptKey),
      toolsActive,
    )}${session.scope === 'scratch' && toolsActive ? `\n\n${SCRATCH_ASK_PROMPT}` : ''}`
    const messages: AgentMessage[] = [
      { role: 'system', content: systemMsg },
      ...history.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: messageContentForModel(m),
      })),
    ]
    const result = await runStreamingChatTurn({
      sessionId: input.sessionId,
      scope: locBase.scope,
      ...(locBase.scope === 'book' ? { bookRoot: locBase.bookRoot } : {}),
      bookId: session.bookId ?? 'scratch',
      userText: lastUser.content,
      newUserMessage: false,
      history: messages,
      route: {
        matched: false,
        provider: retryProvider.id,
        model: retryModel,
        temperature: retryProvider.temperature,
      },
      ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
      respondedModelKey: `${retryProvider.id}::${retryModel}` as ModelOverrideKey,
      versionGroupId,
      versionIndex: newIndex,
      broadcast: this.deps.broadcast,
      store: this.deps.store,
      runtime,
      toolsActive,
      allowAskTool: session.scope === 'scratch',
      bookManager: this.deps.bookManager,
      ...(this.deps.outlineHandlers ? { outlineHandlers: this.deps.outlineHandlers } : {}),
    })
    return { assistantMsg: result.assistantMsg }
  }

  async setActiveVersion(
    input: IpcRequest['session:set-active-version'],
  ): Promise<SessionRef> {
    this.assertSessionNotAdopting(input.sessionId)
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    const locBase = this.locBaseFor(session)
    this.deps.store.setActiveVersion({
      ...locBase,
      versionGroupId: input.versionGroupId,
      versionIndex: input.versionIndex,
    })
    const updated = this.readEither(session.id)
    if (!updated) throw new Error(`Session vanished mid-set-active-version: ${session.id}`)
    const ref = this.toRef(updated)
    this.deps.broadcast('event:session-updated', { id: session.id, ref })
    return ref
  }

  async editAndResend(
    input: IpcRequest['session:edit-and-resend'],
  ): Promise<IpcResponse['session:edit-and-resend']> {
    this.assertSessionNotAdopting(input.sessionId)
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    const target = session.messages.find((m) => m.id === input.messageId)
    if (!target) throw new Error(`Message not found: ${input.messageId}`)
    if (target.role !== 'user') throw new Error('Can only edit and resend a user message')
    const activeProvider = this.deps.providerStore.getActive()
    if (!activeProvider) throw new Error('No active provider configured')

    const override = resolveModelOverride(input.metadata?.modelOverride, this.deps.providerStore)
    const effectiveProvider = override?.provider ?? activeProvider
    const effectiveModel = override?.modelSlug ?? activeProvider.defaultModel
    const reasoningEffort = mapReasoningEffort(
      resolveDefaultReasoningLevel(
        input.metadata?.reasoningLevel,
        effectiveProvider,
        effectiveModel,
      ),
    )

    const locBase = this.locBaseFor(session)
    this.deps.store.updateMessageContent({
      ...locBase,
      messageId: input.messageId,
      newContent: input.newContent,
      ...(input.metadata ? { metadata: input.metadata } : {}),
    })
    this.deps.store.dropMessagesAfter({
      ...locBase,
      messageId: input.messageId,
      inclusive: false,
    })
    const remaining = this.readEither(session.id)
    if (!remaining) throw new Error(`Session vanished mid-edit: ${session.id}`)
    const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
    const history = takeLastTurns(activeMessages(remaining), 20)
    const toolsActive = composerModelSupportsTools(
      this.deps.pipelineHost,
      effectiveProvider,
      effectiveModel,
    )
    const projState = runtimeStateFromBookManager(this.deps.bookManager)
    const projectHeader = await buildProjectHeaderForSession(this.deps, projState, session.bookId ?? 'scratch')
    const systemMsg = `${projectHeader}\n\n${appendOrchestratorSuffix(
      lookupSystemPrompt(remaining.systemPromptKey),
      toolsActive,
    )}${session.scope === 'scratch' && toolsActive ? `\n\n${SCRATCH_ASK_PROMPT}` : ''}`
    const messages: AgentMessage[] = [
      { role: 'system', content: systemMsg },
      ...history.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: messageContentForModel(m),
      })),
    ]
    const result = await runStreamingChatTurn({
      sessionId: input.sessionId,
      scope: locBase.scope,
      ...(locBase.scope === 'book' ? { bookRoot: locBase.bookRoot } : {}),
      bookId: session.bookId ?? 'scratch',
      userText: input.newContent,
      ...(input.metadata ? { userMetadata: input.metadata } : {}),
      newUserMessage: false,
      history: messages,
      route: {
        matched: false,
        provider: effectiveProvider.id,
        model: effectiveModel,
        temperature: effectiveProvider.temperature,
      },
      ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
      respondedModelKey: `${effectiveProvider.id}::${effectiveModel}` as ModelOverrideKey,
      broadcast: this.deps.broadcast,
      store: this.deps.store,
      runtime,
      toolsActive,
      allowAskTool: session.scope === 'scratch',
      bookManager: this.deps.bookManager,
      ...(this.deps.outlineHandlers ? { outlineHandlers: this.deps.outlineHandlers } : {}),
    })
    const updated = this.readEither(session.id)
    if (!updated) throw new Error(`Session vanished mid-edit append: ${session.id}`)
    const editedMsg = updated.messages.find((m) => m.id === input.messageId)
    if (!editedMsg) throw new Error(`Edited message vanished: ${input.messageId}`)
    return { editedMsg, assistantMsg: result.assistantMsg }
  }

  async rename(input: IpcRequest['session:rename']): Promise<SessionRef> {
    const session = this.readEither(input.id)
    if (!session) throw new Error(`Session not found: ${input.id}`)
    const renamed = this.deps.store.rename(this.renameLocFor(session, input.title))
    this.deps.broadcast('event:session-updated', { id: session.id, ref: renamed })
    return renamed
  }

  async delete(input: IpcRequest['session:delete']): Promise<void> {
    this.assertSessionNotAdopting(input.id)
    const session = this.readEither(input.id)
    if (!session) return
    this.deps.store.delete(this.deleteLocFor(session))
    this.deps.broadcast('event:session-deleted', {
      id: session.id,
      scope: session.scope,
      bookId: session.bookId,
    })
  }

  async togglePin(input: IpcRequest['session:toggle-pin']): Promise<SessionRef> {
    const session = this.readEither(input.id)
    if (!session) throw new Error(`Session not found: ${input.id}`)
    const updated = this.deps.store.togglePin(this.togglePinLocFor(session))
    this.deps.broadcast('event:session-updated', { id: session.id, ref: updated })
    return updated
  }

  async clearMessages(
    input: IpcRequest['session:clear-messages'],
  ): Promise<IpcResponse['session:clear-messages']> {
    this.assertSessionNotAdopting(input.sessionId)
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    let ref: SessionRef
    if (session.scope === 'scratch') {
      ref = this.deps.store.clearMessages({ id: session.id, scope: 'scratch' })
      this.deps.store.setFoundationInterview({
        id: session.id,
        scope: 'scratch',
        interview: undefined,
      })
      ref = this.toRef(this.requireSession(session.id))
    } else {
      const current = this.deps.bookManager.getCurrent()
      if (!current) throw new Error('Book scope requires active book')
      ref = this.deps.store.clearMessages({
        id: session.id,
        scope: 'book',
        bookRoot: current.summary.path,
      })
    }
    this.deps.broadcast('event:session-updated', { id: session.id, ref })
    return ref
  }

  async adoptToBook(
    input: IpcRequest['session:adopt-to-book'],
  ): Promise<IpcResponse['session:adopt-to-book']> {
    const { idempotencyKey, ...request } = input
    const requestKey = idempotencyKey
      ? `${input.sessionId}:${idempotencyKey}`
      : undefined
    if (requestKey) {
      const existing = this.adoptRequests.get(requestKey)
      if (existing) return existing
    }
    const signature = JSON.stringify(request)
    const inFlight = this.adoptInFlight.get(input.sessionId)
    if (inFlight) {
      if (inFlight.signature !== signature) {
        throw new Error('当前 Scratch 正在转为新书，请等待完成后再提交')
      }
      if (requestKey) this.adoptRequests.set(requestKey, inFlight.pending)
      return inFlight.pending
    }
    const pending = this.performAdoptToBook(request)
    this.adoptInFlight.set(input.sessionId, { signature, pending })
    if (requestKey) {
      this.adoptRequests.set(requestKey, pending)
      if (this.adoptRequests.size > 100) {
        const oldest = this.adoptRequests.keys().next().value
        if (oldest && oldest !== requestKey) this.adoptRequests.delete(oldest)
      }
      void pending.catch(() => this.adoptRequests.delete(requestKey))
    }
    try {
      return await pending
    } finally {
      const current = this.adoptInFlight.get(input.sessionId)
      if (current?.pending === pending) this.adoptInFlight.delete(input.sessionId)
    }
  }

  private async performAdoptToBook(
    input: Omit<IpcRequest['session:adopt-to-book'], 'idempotencyKey'>,
  ): Promise<IpcResponse['session:adopt-to-book']> {
    if (!this.deps.bookManagerCreate) {
      throw new Error('adoptToBook requires bookManagerCreate dep (wire it in main/index.ts)')
    }
    const storedScratch = this.deps.store.read({ id: input.sessionId, scope: 'scratch' })
    if (!storedScratch) throw new Error(`Scratch session not found: ${input.sessionId}`)
    if (storedScratch.foundationRecovery || storedScratch.foundationRecoveryError) {
      throw new Error('Foundation 立项状态已隔离，必须先恢复或重新开始访谈，不能转为新书')
    }
    const scratch = withFoundationBriefLifecycle(storedScratch)
    const interview = scratch.foundationInterview
    let bookCreate = input.bookCreate
    if (interview) {
      if (interview.version !== 3 || !interview.briefLifecycle) {
        throw new Error('Foundation Brief 状态尚未完成迁移，请返回 Brief 复核')
      }
      const lifecycle = interview.briefLifecycle
      const confirmation = lifecycle.view.activeConfirmation
      const artifact = confirmation
        ? lifecycle.artifacts.find((candidate) => sameFoundationBriefRef(candidate.ref, confirmation.briefRef))
        : undefined
      if (!confirmation || !artifact) {
        throw new Error('Foundation Brief 必须先确认，才能转为新书')
      }
      if (lifecycle.view.commentGate.kind !== 'clear') {
        throw new Error('Foundation Brief 仍有未落证 comment，不能转为新书')
      }
      if (!lifecycle.view.adoptable || !confirmation || !artifact) {
        throw new Error('Foundation Brief 已过期或尚未确认，请返回 Brief 复核')
      }
      if (
        input.expectedBriefId !== artifact.ref.briefId
        || input.basisFingerprint !== lifecycle.liveBasis.fingerprint
        || input.expectedBasisRevision !== lifecycle.liveBasis.revision
        || input.expectedConfirmationId !== confirmation.confirmationId
      ) {
        throw new Error('Foundation Brief 身份或依据已变化，请返回 Brief 复核后重试')
      }
      const confirmedBrief = artifact.brief
      const foundationContract = createFoundationContract(
        confirmedBrief,
        lifecycle.weakLinkDispositions,
        artifact.ref.contentHash,
      )
      if (
        confirmedBrief.version === 2
        && (confirmedBrief.reviewState !== 'ready'
          || (confirmedBrief.unresolvedCommentIds?.length ?? 0) > 0)
      ) {
        throw new Error('Foundation Brief 仍有未落证 comment，不能转为新书')
      }
      bookCreate = {
        ...input.bookCreate,
        brief: renderFoundationBriefMarkdown(confirmedBrief),
        ...(foundationContract ? { foundationContract } : {}),
        foundationBriefRef: {
          sessionId: scratch.id,
          interviewId: interview.id,
          briefId: artifact.ref.briefId,
          revision: artifact.ref.revision,
          basisFingerprint: lifecycle.liveBasis.fingerprint,
          contentHash: artifact.ref.contentHash,
          generatedAgainstFingerprint: artifact.generatedAgainstFingerprint,
          confirmationId: confirmation.confirmationId,
          confirmedAgainstFingerprint: confirmation.confirmedAgainst.fingerprint,
          confirmationMode: confirmation.mode,
        },
      }
    }
    // 1) Create the book (failure here is fully recoverable: scratch unchanged)
    const book = await this.deps.bookManagerCreate(bookCreate)
    recordOpenedBook(book, this.deps.bookshelfStore, book.path)
    // 2) Move the scratch file to <bookRoot>/.swarm/sessions/<id>.json
    try {
      this.deps.store.moveScratchToBook({
        id: input.sessionId,
        bookRoot: book.path,
        bookId: book.bookId,
      })
    } catch (err) {
      // "Adopted but retained" mode: book created, scratch retained, log + rethrow
      console.error(
        '[session:adopt-to-book] book created but scratch move failed:',
        err,
      )
      throw new Error(
        `Book created (${book.bookId}) but scratch session move failed; both files retained for manual recovery`,
      )
    }
    // 3) Broadcast deletion of scratch ref + creation of new book ref
    this.deps.broadcast('event:session-deleted', {
      id: input.sessionId,
      scope: 'scratch',
      bookId: null,
    })
    const newRef = this.deps.store
      .listByBook({ bookRoot: book.path, bookId: book.bookId })
      .find((r) => r.id === input.sessionId)
    if (newRef) {
      this.deps.broadcast('event:session-created', { ref: newRef })
    }
    // Adopt creates a brand-new book — let useBook hook instances re-fetch
    // current+recent so the title bar, picker modal, etc. all reflect it.
    this.deps.broadcast('event:book-changed', null)
    return {
      book,
      sessionId: input.sessionId,
    }
  }

  private requireSession(id: string): Session {
    const session = this.readEither(id)
    if (!session) throw new Error(`Session not found: ${id}`)
    return session
  }

  private persistFoundation(session: Session, interview: FoundationInterviewV1): void {
    const liveSession = this.deps.store.read({ id: session.id, scope: 'scratch' }) ?? session
    const reconciled = reconcileFoundationBriefLifecycle({
      ...liveSession,
      foundationInterview: interview,
    }) ?? interview
    this.deps.store.setFoundationInterview({
      id: session.id,
      scope: 'scratch',
      interview: reconciled,
    })
    emitSessionUpdated(this.deps.store, this.deps.broadcast, session.id, 'scratch', undefined)
  }

  private resolveFoundationProvider(providerId: string): ProviderLike {
    const provider = this.deps.providerStore.list?.().find((candidate) => candidate.id === providerId)
      ?? this.deps.providerStore.getActive()
    if (!provider || provider.id !== providerId) {
      throw new Error(`Foundation interview provider is unavailable: ${providerId}`)
    }
    return provider
  }

  private requireCurrentQuestion(
    session: Session,
    interview: FoundationInterviewV1,
    identity: { messageId: string; questionId: string; revision: number },
  ): {
    message: ChatMessage
    segment: AskQuestionSegment
    segmentIndex: number
  } {
    const current = interview.currentQuestion
    if (
      !current
      || current.messageId !== identity.messageId
      || current.questionId !== identity.questionId
      || current.revision !== identity.revision
    ) {
      throw new Error('This Foundation question is stale')
    }
    const message = session.messages.find((candidate) => candidate.id === current.messageId)
    if (!message?.segments) throw new Error(`Foundation Ask message not found: ${current.messageId}`)
    const segmentIndex = message.segments.findIndex(
      (candidate) => candidate.kind === 'askQuestion'
        && candidate.interviewId === interview.id
        && candidate.questionId === current.questionId
        && candidate.revision === current.revision,
    )
    const segment = message.segments[segmentIndex]
    if (!segment || segment.kind !== 'askQuestion') {
      throw new Error('Foundation Ask segment is missing')
    }
    return { message, segment, segmentIndex }
  }

  private findLatestFoundationQuestionForAnchor(
    session: Session,
    interview: FoundationInterviewV1,
    anchorKey: FoundationAnchorKey,
  ): {
    message: ChatMessage
    segment: AskQuestionSegment
    segmentIndex: number
  } | null {
    let latest: {
      message: ChatMessage
      segment: AskQuestionSegment
      segmentIndex: number
    } | null = null
    const anchor = interview.anchors[anchorKey]
    const briefAnchor = interview.briefDraft?.anchors.find((candidate) => candidate.key === anchorKey)
    for (let messageIndex = session.messages.length - 1; messageIndex >= 0; messageIndex--) {
      const message = session.messages[messageIndex]
      if (!message?.segments) continue
      for (let segmentIndex = message.segments.length - 1; segmentIndex >= 0; segmentIndex--) {
        const segment = message.segments[segmentIndex]
        if (
          segment?.kind === 'askQuestion'
          && segment.interviewId === interview.id
          && segment.anchorKey === anchorKey
        ) {
          const candidate = { message, segment, segmentIndex }
          latest ??= candidate
          if (this.foundationQuestionMatchesDecision(segment, anchor, briefAnchor)) {
            return candidate
          }
        }
      }
    }
    return latest
  }

  private findLatestFoundationSupplementalQuestion(
    session: Session,
    interview: FoundationInterviewV1,
    supplementalId: string,
  ): {
    message: ChatMessage
    segment: AskQuestionSegment
    segmentIndex: number
  } | null {
    for (let messageIndex = session.messages.length - 1; messageIndex >= 0; messageIndex--) {
      const message = session.messages[messageIndex]
      if (!message?.segments) continue
      for (let segmentIndex = message.segments.length - 1; segmentIndex >= 0; segmentIndex--) {
        const segment = message.segments[segmentIndex]
        if (
          segment?.kind === 'askQuestion'
          && segment.interviewId === interview.id
          && !segment.anchorKey
          && segment.questionId === supplementalId
        ) {
          return { message, segment, segmentIndex }
        }
      }
    }
    return null
  }

  private foundationQuestionMatchesDecision(
    segment: AskQuestionSegment,
    anchor: FoundationInterviewV1['anchors'][FoundationAnchorKey],
    briefAnchor: NonNullable<FoundationInterviewV1['briefDraft']>['anchors'][number] | undefined,
  ): boolean {
    const response = segment.response
    if (!response) return false
    if (response.kind === 'option') {
      if (anchor.option?.id === response.optionId) return true
      const option = findAskOption(segment, response.optionId)
      if (briefAnchor?.status !== 'answered') return false
      if ('value' in briefAnchor) return option?.label === briefAnchor.value
      return option?.id === briefAnchor.option?.id
    }
    if (response.kind === 'freeform') {
      if (anchor.customText === response.text) return true
      if (briefAnchor?.status === 'custom') {
        if ('value' in briefAnchor) return briefAnchor.value === response.text
        return briefAnchor.customText === response.text
      }
      return briefAnchor?.status === 'na' && response.text.startsWith('N/A')
    }
    return response.kind === 'skipped' && anchor.status === 'skipped'
  }

  private patchAskSegment(
    session: Session,
    message: ChatMessage,
    segmentIndex: number,
    segment: AskQuestionSegment,
  ): void {
    if (!message.segments) throw new Error(`Ask message has no segments: ${message.id}`)
    const segments = [...message.segments]
    segments[segmentIndex] = segment
    this.deps.store.patchAssistantSegments({
      id: session.id,
      scope: 'scratch',
      assistantMsgId: message.id,
      segments,
    })
    emitSessionUpdated(this.deps.store, this.deps.broadcast, session.id, 'scratch', undefined)
  }

  private async runFoundationStep(
    session: Session,
    interview: FoundationInterviewV1,
    action: string,
  ): Promise<Session> {
    const interactionMode = interview.interactionMode ?? { kind: 'explore' as const }
    if (interactionMode.kind === 'brief_review') {
      throw new Error('Foundation Brief review must use revise-anchor or generate-brief')
    }
    const provider = this.resolveFoundationProvider(interview.model.providerId)
    if (selectedModelExplicitlyLacksTools(provider, interview.model.modelSlug)) {
      throw new Error('当前模型元数据明确不支持工具调用，请切换模型后继续 /grill')
    }
    const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
    const reasoningEffort = mapReasoningEffort(
      resolveDefaultReasoningLevel(
        interview.model.reasoningLevel,
        provider,
        interview.model.modelSlug,
      ),
    )
    const pending = this.deps.store.beginPendingAssistantOnly({
      id: session.id,
      scope: 'scratch',
    })
    emitSessionUpdated(this.deps.store, this.deps.broadcast, session.id, 'scratch', undefined)
    const abortController = new AbortController()
    activeStreams.set(session.id, abortController)
    try {
      const runCanonicalReadinessAssessment = interactionMode.kind === 'explore'
        && unresolvedAnchors(interview).length === 0
      const call = await runFoundationModelCall({
        runtime,
        interview: {
          ...interview,
          status: 'active',
          updatedAt: new Date().toISOString(),
        },
        action,
        expected: runCanonicalReadinessAssessment ? 'readiness' : 'interview',
        route: {
          matched: false,
          provider: provider.id,
          model: interview.model.modelSlug,
          temperature: provider.temperature,
        },
        ...(reasoningEffort ? { reasoningEffort } : {}),
        signal: abortController.signal,
      })
      if (call.parsed.kind === 'question') {
        const params = call.parsed.value
        const supplemental = interactionMode.kind === 'supplemental_question'
        const creatingSupplemental = supplemental && interactionMode.supplementalId === undefined
        if (
          params.mode !== 'new'
          || (supplemental ? params.anchorKey !== undefined : !isFoundationAnchorKey(params.anchorKey))
          || params.options.length !== 3
        ) {
          throw new FoundationCallError(
            supplemental
              ? 'Grill 补充追问必须省略 anchorKey 并返回恰好三张卡'
              : 'Grill 新问题必须指定有效锚点并返回恰好三张卡',
            call.interview,
          )
        }
        if (
          creatingSupplemental
          && (call.interview.supplementalQuestions ?? []).some(
            (decision) => decision.id === params.questionId,
          )
        ) {
          throw new FoundationCallError(
            `补充追问 questionId 已存在，不能覆盖既有作者决定：${params.questionId}`,
            call.interview,
          )
        }
        if (
          interactionMode.kind === 'brief_revision'
          && params.anchorKey !== interactionMode.anchorKey
        ) {
          throw new FoundationCallError(
            `Brief 回改必须重新询问 ${interactionMode.anchorKey}，不能切换到 ${params.anchorKey}`,
            call.interview,
          )
        }
        const reviewed = interactionMode.kind === 'brief_revision' || supplemental
          ? call.interview
          : applyImpactReview(call.interview, params)
        const segmentParams = supplemental
          ? {
              ...params,
              progress: {
                current: FOUNDATION_ANCHOR_KEYS.length
                  + (reviewed.supplementalQuestions?.length ?? 0)
                  + 1,
                total: FOUNDATION_ANCHOR_KEYS.length
                  + (reviewed.supplementalQuestions?.length ?? 0)
                  + 1,
                label: '补充追问',
              },
            }
          : params
        const segment = askSegmentFromTool({
          toolCallId: call.result.toolCalls?.[0]?.id ?? genId('tool'),
          params: segmentParams,
          interviewId: reviewed.id,
          revision: 1,
        })
        const archivedInterview = ensureFoundationEvidenceArchive(reviewed, session.messages)
        const updated: FoundationInterviewV1 = {
          ...archivedInterview,
          evidenceArchive: archiveFoundationQuestion(
            archivedInterview.evidenceArchive!,
            segment,
          ),
          interactionMode: supplemental
            ? { ...interactionMode, supplementalId: segment.questionId }
            : interactionMode,
          status: 'active',
          currentQuestion: {
            messageId: pending.assistantMsgId,
            questionId: segment.questionId,
            revision: segment.revision,
          },
          updatedAt: new Date().toISOString(),
        }
        this.deps.store.setFoundationInterview({
          id: session.id,
          scope: 'scratch',
          interview: updated,
        })
        this.deps.store.finalizePendingAssistant({
          id: session.id,
          scope: 'scratch',
          assistantMsgId: pending.assistantMsgId,
          segments: [segment],
          ...(call.result.tokens ? { tokens: call.result.tokens } : {}),
          ...(call.result.cost !== undefined ? { cost: call.result.cost } : {}),
          llmCallDetail: {
            model: interview.model.modelSlug,
            ...(call.result.tokens ? { tokens: call.result.tokens } : {}),
            ...(call.result.cost !== undefined ? { cost: call.result.cost } : {}),
          },
          assistantMetadata: {
            respondedModel: `${provider.id}::${interview.model.modelSlug}` as ModelOverrideKey,
          },
          outcome: { kind: 'ok' },
        })
      } else if (call.parsed.kind === 'ready') {
        if (!runCanonicalReadinessAssessment) {
          throw new FoundationCallError(
            '只有 Canon 准备度评估可以提交可立项建议',
            call.interview,
          )
        }
        const unresolved = unresolvedAnchors(call.interview)
        if (unresolved.length > 0) {
          throw new FoundationCallError(
            `仍有 ${unresolved.length} 个未决或待复核锚点；模型不能提前提交可立项建议`,
            call.interview,
          )
        }
        const updated: FoundationInterviewV1 = {
          ...call.interview,
          interactionMode: { kind: 'explore' },
          status: 'ready',
          readinessRationale: call.parsed.value.readinessRationale,
          readinessConflicts: [...call.parsed.value.conflicts],
          readinessConflictsBasis: 'canonical_ledger',
          updatedAt: new Date().toISOString(),
        }
        this.deps.store.setFoundationInterview({
          id: session.id,
          scope: 'scratch',
          interview: updated,
        })
        this.deps.store.finalizePendingAssistant({
          id: session.id,
          scope: 'scratch',
          assistantMsgId: pending.assistantMsgId,
          segments: [{
            kind: 'text',
            text: `八个锚点已经具备立项条件。${call.parsed.value.readinessRationale}`,
          }],
          ...(call.result.tokens ? { tokens: call.result.tokens } : {}),
          ...(call.result.cost !== undefined ? { cost: call.result.cost } : {}),
          assistantMetadata: {
            respondedModel: `${provider.id}::${interview.model.modelSlug}` as ModelOverrideKey,
          },
          outcome: { kind: 'ok' },
        })
      } else {
        throw new FoundationCallError('访谈阶段不能提交 Foundation Brief', call.interview)
      }
      this.deps.broadcast('event:chat-streaming-done', {
        sessionId: session.id,
        messageId: pending.assistantMsgId,
        ok: true,
      })
    } catch (error) {
      const failedInterview = error instanceof FoundationCallError ? error.interview : interview
      this.deps.store.setFoundationInterview({
        id: session.id,
        scope: 'scratch',
        interview: {
          ...failedInterview,
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
          updatedAt: new Date().toISOString(),
        },
      })
      this.deps.store.finalizePendingAssistant({
        id: session.id,
        scope: 'scratch',
        assistantMsgId: pending.assistantMsgId,
        segments: [],
        outcome: isAbortError(error)
          ? { kind: 'aborted' }
          : { kind: 'error', message: error instanceof Error ? error.message : String(error) },
      })
      this.deps.broadcast('event:chat-streaming-done', {
        sessionId: session.id,
        messageId: pending.assistantMsgId,
        ok: false,
        error: isAbortError(error) ? 'aborted' : error instanceof Error ? error.message : String(error),
      })
    } finally {
      activeStreams.delete(session.id)
      emitSessionUpdated(this.deps.store, this.deps.broadcast, session.id, 'scratch', undefined)
    }
    return this.requireSession(session.id)
  }

  private updateFoundationFusionDraft(
    session: Session,
    interview: FoundationInterviewV1,
    command: Extract<
      IpcRequest['foundation:command']['command'],
      { kind: 'update-fusion-draft' }
    >,
  ): Session {
    const archivedInterview = ensureFoundationEvidenceArchive(interview, session.messages)
    const found = this.requireCurrentQuestion(session, archivedInterview, command)
    const nextSegment = withFoundationFusionDraft(found.segment, command.draft)
    this.patchAskSegment(session, found.message, found.segmentIndex, nextSegment)
    const { error: _error, ...withoutError } = archivedInterview
    void _error
    this.persistFoundation(this.requireSession(session.id), {
      ...withoutError,
      evidenceArchive: archiveFoundationQuestion(archivedInterview.evidenceArchive!, nextSegment),
      status: 'active',
      updatedAt: new Date().toISOString(),
    })
    return this.requireSession(session.id)
  }

  private async generateFoundationFusion(
    session: Session,
    interview: FoundationInterviewV1,
    command: Extract<
      IpcRequest['foundation:command']['command'],
      { kind: 'generate-fusion' }
    >,
  ): Promise<Session> {
    const archivedInterview = ensureFoundationEvidenceArchive(interview, session.messages)
    const found = this.requireCurrentQuestion(session, archivedInterview, command)
    const draft = normalizeFoundationFusionDraft(
      found.segment,
      command.draft,
      { requireReady: true },
    )
    const preparedSegment = withFoundationFusionDraft(found.segment, draft)
    this.patchAskSegment(session, found.message, found.segmentIndex, preparedSegment)
    const { error: _error, ...interviewWithoutError } = archivedInterview
    void _error
    const preparedInterview: FoundationInterviewV1 = {
      ...interviewWithoutError,
      status: 'active',
      updatedAt: new Date().toISOString(),
    }
    this.persistFoundation(this.requireSession(session.id), preparedInterview)

    const sourceById = new Map(preparedSegment.options.map((option) => [option.id, option]))
    const sourceOptions = draft.sourceOptionIds.map((id) => {
      const option = sourceById.get(id)
      if (!option) throw new Error(`Fusion 来源卡不存在或已经失效：${id}`)
      return { ...option }
    })
    const inputFingerprint = foundationFusionInputFingerprint(preparedSegment, draft)
    const strategy = FOUNDATION_FUSION_STRATEGIES[draft.strategy]
    const previousGeneration = preparedSegment.foundationFusion?.generation
    const previousLockedCandidateIds = previousGeneration?.lockedCandidateIds ?? []
    const requestedLockedIds = new Set(previousLockedCandidateIds)
    const preservedByIndex = new Map<number, FoundationFusionCandidate>()
    previousGeneration?.candidates.forEach((candidate, index) => {
      if (requestedLockedIds.has(candidate.id)) preservedByIndex.set(index, candidate)
    })
    const preservedCandidateIds = new Set(
      [...preservedByIndex.values()].map((candidate) => candidate.id),
    )
    const replacementCount = 3 - preservedByIndex.size
    if (replacementCount === 0) {
      throw new Error('三张 Fusion 候选均已钉住，没有需要重抽的候选')
    }
    const mergeFusionCandidates = (
      replacements: readonly FoundationFusionCandidate[],
    ): FoundationFusionCandidate[] => {
      let replacementIndex = 0
      return Array.from({ length: 3 }, (_, index) => {
        const preserved = preservedByIndex.get(index)
        if (preserved) return preserved
        const replacement = replacements[replacementIndex]
        replacementIndex += 1
        if (!replacement) throw new Error('Fusion 返回的替代候选数量不足')
        return replacement
      })
    }
    const nextRevision = preparedSegment.revision + 1
    const provider = this.resolveFoundationProvider(archivedInterview.model.providerId)
    const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
    const reasoningEffort = mapReasoningEffort(
      resolveDefaultReasoningLevel(
        archivedInterview.model.reasoningLevel,
        provider,
        archivedInterview.model.modelSlug,
      ),
    )
    const abortController = new AbortController()
    activeStreams.set(session.id, abortController)
    try {
      const call = await runFoundationModelCall({
        runtime,
        interview: preparedInterview,
        action: [
          `为当前问题 ${preparedSegment.questionId} 生成 ${replacementCount} 张新的融合候选。`,
          `必须调用 submit_foundation_fusion，并返回 questionId=${preparedSegment.questionId}、revision=${nextRevision}。`,
          `工具调用必须恰好返回 ${replacementCount} 张候选。`,
          preservedByIndex.size > 0
            ? `以下候选已被作者钉住，保留原位置且不得复述或改写：${JSON.stringify([...preservedByIndex.values()])}`
            : '当前没有钉住的融合候选。',
          `融合关系：${strategy.label}。${strategy.prompt}`,
          `有序来源（A → B → C，顺序具有语义）：${JSON.stringify(sourceOptions)}`,
          `作者原文说明：${draft.instruction ?? '无；不得擅自补写作者偏好。'}`,
          '每张候选必须包含简短 structureLabel、标题、可执行机制和长期影响或代价。',
          '三张候选必须真正不同，不得输出原始卡，不得把来源并排复述成伪融合。',
        ].join('\n'),
        expected: 'fusion',
        route: {
          matched: false,
          provider: provider.id,
          model: archivedInterview.model.modelSlug,
          temperature: provider.temperature,
        },
        ...(reasoningEffort ? { reasoningEffort } : {}),
        signal: abortController.signal,
        validateParsed: (parsed) => {
          if (parsed.kind !== 'fusion') {
            throw new Error('Fusion 阶段必须提交融合候选工具')
          }
          validateFoundationFusionResult({
            value: parsed.value,
            questionId: preparedSegment.questionId,
            revision: nextRevision,
            sourceOptionIds: new Set([...sourceById.keys(), ...preservedCandidateIds]),
            strategy: draft.strategy,
            expectedCandidateCount: replacementCount,
          })
          const mergedCandidates = mergeFusionCandidates(parsed.value.candidates)
          validateFoundationFusionResult({
            value: {
              ...parsed.value,
              candidates: mergedCandidates,
            },
            questionId: preparedSegment.questionId,
            revision: nextRevision,
            sourceOptionIds: new Set(sourceById.keys()),
            strategy: draft.strategy,
            expectedCandidateCount: 3,
            // A pin is an immutable author decision. When a Recipe changes,
            // carried cards may legitimately share a structure label that the
            // new Recipe would not have generated. Validate the replacements,
            // but never invalidate or rewrite a pinned card to satisfy it.
            enforceDistinctStructures: preservedByIndex.size === 0,
          })
        },
      })
      if (call.parsed.kind !== 'fusion') {
        throw new FoundationCallError('Fusion 阶段必须提交融合候选工具', call.interview)
      }
      const value = call.parsed.value
      if (
        value.questionId !== preparedSegment.questionId
        || value.revision !== nextRevision
      ) {
        throw new FoundationCallError(
          'Fusion 返回了错误的问题或 revision',
          call.interview,
        )
      }
      const candidateIds = value.candidates.map((candidate) => candidate.id)
      if (
        new Set(candidateIds).size !== candidateIds.length
        || candidateIds.some((id) => sourceById.has(id))
      ) {
        throw new FoundationCallError(
          'Fusion 候选 ID 重复或与原始卡冲突',
          call.interview,
        )
      }
      const candidates = mergeFusionCandidates(value.candidates).map((candidate) => ({
        id: candidate.id,
        label: candidate.label,
        description: candidate.description,
        consequence: candidate.consequence,
        structureLabel: candidate.structureLabel,
      } satisfies FoundationFusionCandidate))
      const carriedProvenance = previousGeneration
        ? Object.fromEntries([...preservedCandidateIds].map((candidateId) => [
            candidateId,
            previousGeneration.candidateProvenance?.[candidateId]
              ?? foundationFusionProvenance(previousGeneration),
          ]))
        : {}
      const generation: FoundationFusionGeneration = {
        generation: (previousGeneration?.generation ?? 0) + 1,
        inputFingerprint,
        sourceOptions,
        strategy: draft.strategy,
        ...(draft.instruction ? { instruction: draft.instruction } : {}),
        candidates,
        ...(Object.keys(carriedProvenance).length > 0
          ? { candidateProvenance: carriedProvenance }
          : {}),
        ...(preservedCandidateIds.size > 0
          ? { lockedCandidateIds: [...preservedCandidateIds] }
          : {}),
        stale: false,
      }
      const liveSession = this.requireSession(session.id)
      const liveInterview = liveSession.foundationInterview
      if (!liveInterview) throw new Error('Foundation interview vanished during Fusion')
      const liveFound = this.requireCurrentQuestion(liveSession, liveInterview, command)
      const liveGeneration = liveFound.segment.foundationFusion?.generation
      if (
        liveGeneration?.generation !== previousGeneration?.generation
        || !sameIds(liveGeneration?.lockedCandidateIds, previousGeneration?.lockedCandidateIds)
      ) {
        throw new FoundationCallError(
          '融合生成期间锁卡状态发生变化；本次结果未覆盖现有卡组，请重新生成。',
          call.interview,
        )
      }
      const liveDraft = liveFound.segment.foundationFusion?.draft
      if (
        !liveDraft
        || foundationFusionInputFingerprint(liveFound.segment, liveDraft) !== inputFingerprint
      ) {
        throw new FoundationCallError(
          '融合生成期间 Recipe 发生变化；本次结果未覆盖现有卡组，请重新生成。',
          call.interview,
        )
      }
      const nextSegment: AskQuestionSegment = {
        ...liveFound.segment,
        revision: nextRevision,
        foundationFusion: {
          draft,
          generation,
        },
      }
      this.patchAskSegment(liveSession, liveFound.message, liveFound.segmentIndex, nextSegment)
      const { error: _callError, ...callInterviewWithoutError } = call.interview
      void _callError
      const resultInterview = ensureFoundationEvidenceArchive(
        callInterviewWithoutError,
        this.requireSession(session.id).messages,
      )
      this.persistFoundation(this.requireSession(session.id), {
        ...resultInterview,
        evidenceArchive: archiveFoundationQuestion(resultInterview.evidenceArchive!, nextSegment),
        status: 'active',
        currentQuestion: {
          messageId: liveFound.message.id,
          questionId: nextSegment.questionId,
          revision: nextSegment.revision,
        },
        updatedAt: new Date().toISOString(),
      })
    } catch (error) {
      const failed = error instanceof FoundationCallError ? error.interview : preparedInterview
      this.persistFoundation(this.requireSession(session.id), {
        ...failed,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
        updatedAt: new Date().toISOString(),
      })
    } finally {
      activeStreams.delete(session.id)
    }
    return this.requireSession(session.id)
  }

  private async rerollFoundationQuestion(
    session: Session,
    interview: FoundationInterviewV1,
    command: Extract<IpcRequest['foundation:command']['command'], { kind: 'reroll' }>,
  ): Promise<Session> {
    const archivedInterview = ensureFoundationEvidenceArchive(interview, session.messages)
    const found = this.requireCurrentQuestion(session, archivedInterview, command)
    const locked = new Set(found.segment.lockedOptionIds ?? [])
    const replaceable = found.segment.options.filter((option) => !locked.has(option.id))
    if (replaceable.length === 0) throw new Error('三张候选均已锁定，没有可重抽项')
    const slotIds = replaceable.map((option) => option.slotId)
    if (slotIds.some((slotId) => !slotId)) throw new Error('Current cards are missing slot identities')
    const negativePreferences = [...new Set([
      ...archivedInterview.negativePreferences,
      ...command.tags,
      ...(command.note ? [command.note] : []),
    ])]
    const withFeedback: FoundationInterviewV1 = {
      ...archivedInterview,
      negativePreferences,
      status: 'active',
      updatedAt: new Date().toISOString(),
    }
    const provider = this.resolveFoundationProvider(archivedInterview.model.providerId)
    const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
    const reasoningEffort = mapReasoningEffort(
      resolveDefaultReasoningLevel(
        archivedInterview.model.reasoningLevel,
        provider,
        archivedInterview.model.modelSlug,
      ),
    )
    const nextRevision = found.segment.revision + 1
    const abortController = new AbortController()
    activeStreams.set(session.id, abortController)
    try {
      const call = await runFoundationModelCall({
        runtime,
        interview: withFeedback,
        action: [
          `重抽问题 ${found.segment.questionId} 的未锁定卡。`,
          `只替换 slotId=${slotIds.join(',')}；返回 revision=${nextRevision}。`,
          `反馈：${[...command.tags, command.note].filter(Boolean).join('；') || '无额外反馈'}。`,
          '锁定卡不得返回，合法结果到达前旧卡保持不变。',
        ].join('\n'),
        expected: 'interview',
        route: {
          matched: false,
          provider: provider.id,
          model: archivedInterview.model.modelSlug,
          temperature: provider.temperature,
        },
        ...(reasoningEffort ? { reasoningEffort } : {}),
        signal: abortController.signal,
      })
      if (call.parsed.kind !== 'question' || call.parsed.value.mode !== 'reroll') {
        throw new FoundationCallError('重抽必须返回 ask_user_question reroll', call.interview)
      }
      const liveSession = this.requireSession(session.id)
      const liveInterview = liveSession.foundationInterview
      if (!liveInterview) throw new Error('Foundation interview vanished during reroll')
      const liveFound = this.requireCurrentQuestion(liveSession, liveInterview, command)
      if (!sameIds(liveFound.segment.lockedOptionIds, found.segment.lockedOptionIds)) {
        throw new FoundationCallError(
          '重抽期间锁卡状态发生变化；本次结果未覆盖现有卡组，请重新重抽。',
          call.interview,
        )
      }
      const value = call.parsed.value
      const expectedSlots = new Set(slotIds as string[])
      const actualSlots = new Set(value.replacements.map((replacement) => replacement.slotId))
      if (
        value.questionId !== found.segment.questionId
        || value.revision !== nextRevision
        || actualSlots.size !== expectedSlots.size
        || [...expectedSlots].some((slotId) => !actualSlots.has(slotId))
      ) {
        throw new FoundationCallError('重抽返回了错误的问题、revision 或 slot 集合', call.interview)
      }
      const replacements = new Map(
        value.replacements.map((replacement) => [
          replacement.slotId,
          {
            id: replacement.id,
            label: replacement.label,
            description: replacement.description,
            ...(replacement.consequence ? { consequence: replacement.consequence } : {}),
            slotId: replacement.slotId,
          } satisfies AskQuestionSegment['options'][number],
        ]),
      )
      const options = liveFound.segment.options.map((option) => {
        if (!option.slotId || locked.has(option.id)) return option
        return replacements.get(option.slotId) ?? option
      })
      const rerolledSegment: AskQuestionSegment = {
        ...liveFound.segment,
        options,
        revision: nextRevision,
        rerollCount: (liveFound.segment.rerollCount ?? 0) + 1,
        state: 'waiting',
      }
      const validOptionIds = new Set(options.map((option) => option.id))
      const nextSegment = liveFound.segment.foundationFusion
        ? withFoundationFusionDraft(rerolledSegment, {
            ...liveFound.segment.foundationFusion.draft,
            sourceOptionIds: liveFound.segment.foundationFusion.draft.sourceOptionIds
              .filter((id) => validOptionIds.has(id)),
          })
        : rerolledSegment
      this.patchAskSegment(liveSession, liveFound.message, liveFound.segmentIndex, nextSegment)
      const resultInterview = ensureFoundationEvidenceArchive(
        call.interview,
        this.requireSession(session.id).messages,
      )
      this.persistFoundation(this.requireSession(session.id), {
        ...resultInterview,
        evidenceArchive: archiveFoundationQuestion(resultInterview.evidenceArchive!, nextSegment),
        status: 'active',
        negativePreferences,
        currentQuestion: {
          messageId: liveFound.message.id,
          questionId: nextSegment.questionId,
          revision: nextSegment.revision,
        },
        updatedAt: new Date().toISOString(),
      })
    } catch (error) {
      const failed = error instanceof FoundationCallError ? error.interview : withFeedback
      this.persistFoundation(this.requireSession(session.id), {
        ...failed,
        status: 'error',
        negativePreferences,
        error: error instanceof Error ? error.message : String(error),
        updatedAt: new Date().toISOString(),
      })
    } finally {
      activeStreams.delete(session.id)
    }
    return this.requireSession(session.id)
  }

  private async generateFoundationBrief(
    session: Session,
    interview: FoundationInterviewV1,
  ): Promise<Session> {
    if (activeStreams.has(session.id)) {
      throw new Error('当前立项会话已有模型调用进行中，请等待完成后再刷新 Brief')
    }
    let preparedInterview = ensureFoundationEvidenceArchive(interview, session.messages)
    if (preparedInterview.briefDraft) {
      preparedInterview = {
        ...preparedInterview,
        evidenceArchive: archiveFoundationBrief(
          preparedInterview.evidenceArchive!,
          preparedInterview.briefDraft,
        ),
      }
    }
    const lifecycleInterview = reconcileFoundationBriefLifecycle({
      ...session,
      foundationInterview: preparedInterview,
    })
    if (!lifecycleInterview) throw new Error('Foundation lifecycle is unavailable')
    const basisFingerprint = lifecycleInterview.briefLifecycle.liveBasis.fingerprint
    const operationId = genId('foundation-operation')
    const provider = this.resolveFoundationProvider(lifecycleInterview.model.providerId)
    if (selectedModelExplicitlyLacksTools(provider, lifecycleInterview.model.modelSlug)) {
      throw new Error('当前模型元数据明确不支持工具调用，请切换模型后再生成 Foundation Brief')
    }
    this.persistFoundation(session, {
      ...lifecycleInterview,
      status: 'active',
      briefLifecycle: {
        ...lifecycleInterview.briefLifecycle,
        operation: {
          kind: 'generating',
          operationId,
          expectedBasisFingerprint: basisFingerprint,
          startedAt: new Date().toISOString(),
        },
      },
      updatedAt: new Date().toISOString(),
    })
    const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
    const reasoningEffort = mapReasoningEffort(
      resolveDefaultReasoningLevel(
        lifecycleInterview.model.reasoningLevel,
        provider,
        lifecycleInterview.model.modelSlug,
      ),
    )
    const abortController = new AbortController()
    activeStreams.set(session.id, abortController)
    try {
      const call = await runFoundationBriefV3ToolLoop({
        runtime,
        interview: lifecycleInterview,
        basisFingerprint,
        route: {
          matched: false,
          provider: provider.id,
          model: lifecycleInterview.model.modelSlug,
          temperature: provider.temperature,
        },
        ...(reasoningEffort ? { reasoningEffort } : {}),
        signal: abortController.signal,
        onUsage: (result) => {
          const live = this.requireSession(session.id)
          if (!live.foundationInterview) return
          this.deps.store.setFoundationInterview({
            id: session.id,
            scope: 'scratch',
            interview: addFoundationUsage(live.foundationInterview, result),
          })
        },
        validateCommentResolutions: (resolutions, disclosedRefs) =>
          normalizeFoundationCommentResolutions({
            interview: lifecycleInterview,
            resolutions,
            disclosedRefs,
            requireExcerptSnapshots: true,
          }),
        validateFinal: (value, disclosedRefs) => {
          const normalizedValue = {
            ...value,
            synthesis: normalizeFoundationBriefV3SynthesisDecisionRefs(
              lifecycleInterview,
              value.synthesis,
            ),
          }
          validateFoundationBriefV3Draft({
            interview: lifecycleInterview,
            value: normalizedValue,
          })
          const modelOwnedDisposition = value.synthesis.weakLinks.find(
            (weakLink) => 'disposition' in weakLink && weakLink.disposition !== undefined,
          )
          if (modelOwnedDisposition) {
            throw new Error(
              `Foundation Brief V3 的弱链处置必须由作者在界面确认：${modelOwnedDisposition.id}`,
            )
          }
          void disclosedRefs
        },
      })
      const liveSession = this.requireSession(session.id)
      const liveInterview = liveSession.foundationInterview
      if (!liveInterview) throw new Error('Foundation interview vanished during Brief generation')
      const liveBasis = foundationBasisSnapshot(liveInterview, liveSession)
      if (liveBasis.fingerprint !== basisFingerprint) {
        this.persistFoundation(liveSession, {
          ...liveInterview,
          status: liveInterview.currentQuestion
            ? liveInterview.status
            : liveInterview.briefDraft ? 'ready' : liveInterview.status,
          error: '生成 Brief 期间立项账本发生变化；本次结果已丢弃，请刷新。',
          ...(liveInterview.version === 3 && liveInterview.briefLifecycle
            ? {
                briefLifecycle: {
                  ...liveInterview.briefLifecycle,
                  operation: {
                    kind: 'failed' as const,
                    message: '生成期间依据发生变化，本次结果未写入。',
                    failedAt: new Date().toISOString(),
                  },
                },
              }
            : {}),
          updatedAt: new Date().toISOString(),
        })
        return this.requireSession(session.id)
      }
      const resolutions = normalizeFoundationCommentResolutions({
        interview: liveInterview,
        resolutions: call.value.commentResolutions,
        disclosedRefs: call.disclosedRefs,
        requireExcerptSnapshots: true,
      })
      const synthesis = normalizeFoundationBriefV3SynthesisDecisionRefs(
        liveInterview,
        call.value.synthesis,
      )
      const brief = createFoundationBriefV3(
        liveInterview,
        { synthesis },
        resolutions,
        basisFingerprint,
      )
      if (liveInterview.currentQuestion) {
        const found = this.requireCurrentQuestion(
          liveSession,
          liveInterview,
          liveInterview.currentQuestion,
        )
        this.patchAskSegment(liveSession, found.message, found.segmentIndex, {
          ...found.segment,
          state: 'skipped',
          response: { kind: 'skipped' },
        })
      }
      const previousHistory = liveInterview.briefHistory ?? []
      const previousBrief = liveInterview.briefDraft
      const previousRevision: FoundationBriefRevision | undefined = previousBrief?.version === 3
        ? previousBrief
        : previousBrief?.version === 2 && previousBrief.briefId
          ? previousBrief as FoundationBriefRevision
          : undefined
      const briefHistory = previousRevision
        && !previousHistory.some((candidate) =>
          candidate.briefId === previousRevision.briefId
          && candidate.revision === previousRevision.revision,
        )
        ? [...previousHistory, previousRevision]
        : previousHistory
      this.persistFoundation(this.requireSession(session.id), {
        ...prepareFoundationBriefRegeneration(
          withoutFoundationCurrentQuestion(liveInterview),
        ),
        status: 'ready',
        briefDraft: brief,
        briefHistory,
        interactionMode: {
          kind: 'brief_review',
          briefCreatedAt: brief.createdAt,
          pendingAnchorKeys: [],
        },
        ...(liveInterview.version === 3 && liveInterview.briefLifecycle
          ? {
              briefLifecycle: {
                ...liveInterview.briefLifecycle,
                operation: { kind: 'idle' as const },
              },
            }
          : {}),
        updatedAt: new Date().toISOString(),
      })
    } catch (error) {
      const live = this.requireSession(session.id)
      const failed = live.foundationInterview ?? preparedInterview
      this.persistFoundation(live, {
        ...failed,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
        ...(failed.version === 3 && failed.briefLifecycle
          ? {
              briefLifecycle: {
                ...failed.briefLifecycle,
                operation: {
                  kind: 'failed' as const,
                  message: error instanceof Error ? error.message : String(error),
                  failedAt: new Date().toISOString(),
                },
              },
            }
          : {}),
        updatedAt: new Date().toISOString(),
      })
    } finally {
      activeStreams.delete(session.id)
    }
    return this.requireSession(session.id)
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  /** Try scratch first, then current book. */
  private readEither(id: string): Session | null {
    const scratch = this.deps.store.read({ id, scope: 'scratch' })
    if (scratch) return this.recoverInterruptedFoundationBriefOperation(
      withFoundationBriefLifecycle(scratch),
    )
    const current = this.deps.bookManager.getCurrent()
    if (!current) return null
    const bookSession = this.deps.store.read({ id, scope: 'book', bookRoot: current.summary.path })
    return bookSession ? withFoundationBriefLifecycle(bookSession) : null
  }

  private recoverInterruptedFoundationBriefOperation(session: Session): Session {
    const interview = session.foundationInterview
    const lifecycle = interview?.briefLifecycle
    if (
      !interview
      || interview.version !== 3
      || !lifecycle
      || lifecycle.operation.kind !== 'generating'
      || activeStreams.has(session.id)
    ) {
      return session
    }
    const recoveredAt = new Date().toISOString()
    const recovered: FoundationInterviewV1 = {
      ...interview,
      status: interview.briefDraft || interview.confirmedBrief ? 'ready' : 'error',
      error: '上次 Foundation Brief 更新因应用关闭而中断；旧稿已保留，可重新更新。',
      briefLifecycle: {
        ...lifecycle,
        operation: {
          kind: 'failed',
          message: '上次更新在完成前中断，未写入新 Brief。',
          failedAt: recoveredAt,
        },
      },
      updatedAt: recoveredAt,
    }
    this.deps.store.setFoundationInterview({
      id: session.id,
      scope: 'scratch',
      interview: recovered,
    })
    return withFoundationBriefLifecycle({ ...session, foundationInterview: recovered })
  }

  private assertSessionNotAdopting(sessionId: string): void {
    if (this.adoptInFlight.has(sessionId)) {
      throw new Error('当前 Scratch 正在转为新书，暂不能修改会话或 Foundation Brief')
    }
  }

  private renameLocFor(session: Session, title: string): Parameters<SessionStore['rename']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch', title }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', title, bookRoot: current.summary.path }
  }

  private deleteLocFor(session: Session): Parameters<SessionStore['delete']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch' }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', bookRoot: current.summary.path }
  }

  private togglePinLocFor(session: Session): Parameters<SessionStore['togglePin']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch' }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', bookRoot: current.summary.path }
  }

  private requireBookRoot(): string {
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return current.summary.path
  }

  /**
   * Resolve bookId → bookRoot for listByBook / createInBook. Prefers the
   * injected `resolveBookRoot` lookup (which consults bookManager.current
   * AND persisted bookStore.recent) when wired by production; falls back to
   * the legacy "current must match" check for tests that don't inject. Used
   * by multi-book sidebar where non-current WorkspaceFolders also need to
   * resolve their bookId without flipping the active book.
   */
  private resolveBookRootStrict(bookId: string): string {
    if (this.deps.resolveBookRoot) {
      const path = this.deps.resolveBookRoot(bookId)
      if (path !== null) return path
      throw new Error(`No book matching ${bookId} in current or recent`)
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current || current.summary.bookId !== bookId) {
      throw new Error(`No active book matching ${bookId}`)
    }
    return current.summary.path
  }

  private locBaseFor(
    session: Session,
  ): { id: string; scope: 'scratch' } | { id: string; scope: 'book'; bookRoot: string } {
    if (session.scope === 'scratch') return { id: session.id, scope: 'scratch' }
    return { id: session.id, scope: 'book', bookRoot: this.requireBookRoot() }
  }

  private toRef(session: Session): SessionRef {
    return sessionToRef(session)
  }
}

function emitSessionUpdated(
  store: SessionStore,
  broadcast: SessionHandlersDeps['broadcast'],
  id: string,
  scope: SessionScope,
  bookRoot: string | undefined,
): Session {
  const session = readSessionByScope(store, id, scope, bookRoot)
  broadcast('event:session-updated', { id, ref: sessionToRef(session) })
  return session
}

function plannerGoal(out: PlannerOutputLike): string {
  return typeof out.frontmatter?.goal === 'string' ? out.frontmatter.goal : ''
}

function buildStagedOutlineDelta(
  state: RuntimeState,
  chapter: number,
  out: PlannerOutputLike,
  brief: string | undefined,
): RuntimeStateDelta {
  const frontmatter = out.frontmatter ?? {}
  const threadRefs = Array.isArray(frontmatter.threadRefs)
    ? frontmatter.threadRefs.filter((ref): ref is string => typeof ref === 'string')
    : []
  const chapterTag =
    typeof frontmatter.chapterTag === 'string' && frontmatter.chapterTag.length > 0
      ? frontmatter.chapterTag
      : undefined
  const stagedOutline: StagedOutline = {
    chapter,
    memo: typeof out.body === 'string' ? out.body : out.body == null ? '' : String(out.body),
    goal: plannerGoal(out),
    isGoldenOpening:
      typeof frontmatter.isGoldenOpening === 'boolean' ? frontmatter.isGoldenOpening : false,
    threadRefs,
    wordBudget:
      typeof frontmatter.wordBudget === 'number' && frontmatter.wordBudget > 0
        ? frontmatter.wordBudget
        : 3000,
    status: 'staged',
    stagedAtChapter: state.worldClock.currentChapter,
    stagedAt: new Date().toISOString(),
    ...(chapterTag ? { chapterTag } : {}),
    ...(brief ? { brief } : {}),
  }
  return {
    chapter,
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
    stagedOutlineOps: {
      upsert: [stagedOutline],
      setStatus: [],
    },
  }
}

function plannerChapterInsertTarget(
  doc: OutlineDocument,
  chapter: number,
): { parentId: string; position?: number } {
  const parentByChild = new Map<string, { parentId: string; index: number }>()
  for (const parent of Object.values(doc.nodes)) {
    parent.children.forEach((childId, index) => {
      parentByChild.set(childId, { parentId: parent.id, index })
    })
  }

  const chapters = Object.values(doc.nodes)
    .filter((node) => node.type === 'chapter' && node.pipelineChapter !== undefined)
    .sort((left, right) => left.pipelineChapter! - right.pipelineChapter!)
  const previous = chapters.filter((node) => node.pipelineChapter! < chapter).at(-1)
  if (previous) {
    const parent = parentByChild.get(previous.id)
    if (parent) return { parentId: parent.parentId, position: parent.index + 1 }
  }
  const next = chapters.find((node) => node.pipelineChapter! > chapter)
  if (next) {
    const parent = parentByChild.get(next.id)
    if (parent) return { parentId: parent.parentId, position: parent.index }
  }

  const root = doc.nodes[doc.rootId]
  if (!root) throw new Error(`outline root not found: ${doc.rootId}`)
  const firstVolumeId = root.children.find((childId) => doc.nodes[childId]?.type === 'volume')
  return { parentId: firstVolumeId ?? doc.rootId }
}

/**
 * Composer's planner tool and Outline Workshop must share one canonical plan.
 * The legacy runtime stagedOutlines lane remains a compatibility mirror for the
 * pipeline, but this Outline V2 mutation is what makes the result durable and
 * immediately visible in the workshop.
 */
function appendPlannerOutputToOutline(
  doc: OutlineDocument,
  chapter: number,
  staged: StagedOutline,
): OutlineDocument {
  let updated = doc
  let node = findByPipelineChapter(updated, chapter)
  if (!node) {
    const target = plannerChapterInsertTarget(updated, chapter)
    updated = createNode(
      updated,
      target.parentId,
      {
        type: 'chapter',
        version: 0,
        title: `第${chapter}章`,
        synopsis: {
          synopsisTemplate: 'chapter-default',
          summary: staged.goal,
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'ai_draft',
        },
        contentStatus: 'planned',
        provenance: { source: 'outliner' },
        children: [],
        pipelineChapter: chapter,
        wordCount: 0,
      },
      target.position,
    )
    node = findByPipelineChapter(updated, chapter)
  }
  if (!node) throw new Error(`failed to create outline chapter ${chapter}`)

  const beforePlanIds = new Set(Object.keys(updated.plans))
  const planInput = convertPlannerOutputToPlan(
    {
      body: staged.memo,
      rawResponse: staged.memo,
      frontmatter: {
        chapter,
        goal: staged.goal,
        isGoldenOpening: staged.isGoldenOpening,
        threadRefs: staged.threadRefs,
        ...(staged.chapterTag ? { chapterTag: staged.chapterTag } : {}),
        ...(staged.wordBudget ? { wordBudget: staged.wordBudget } : {}),
      },
    },
    node.id,
    node.version,
    {
      ...(staged.brief ? { brief: staged.brief } : {}),
      createdAtChapter: staged.stagedAtChapter,
    },
  )
  updated = addPlan(updated, node.id, planInput)
  const planId = Object.keys(updated.plans).find((candidate) => !beforePlanIds.has(candidate))
  if (!planId) throw new Error(`failed to append outline plan for chapter ${chapter}`)
  updated = setActivePlan(updated, node.id, planId)
  return setPlanDerivedVersion(updated, planId, updated.nodes[node.id]!.version)
}

function summarizePlannerFailures(failed: readonly PlannerFailure[]): string {
  if (failed.length === 0) return 'aborted'
  return failed.map((f) => `第 ${f.chapter} 章失败：${f.error}`).join('; ')
}

/**
 * Record a synthetic "planning" run so the transcript can render this chapter's
 * outline (PlanCards). Feeds the planner's `rawResponse` (full text WITH the
 * `---` YAML frontmatter PlanCards needs) — NOT `body`/`memo` (frontmatter
 * stripped). The runId is prefixed so handleRunsList keeps it out of the
 * chapter-write history; the consent card opens it by exact id via runs:read.
 * Best-effort: any failure (no store, empty raw, recorder throw) just yields no
 * link and never breaks staging.
 */
function recordPlanningRun(
  store: RunArchiveStore | undefined,
  bookId: string,
  chapter: number,
  out: PlannerOutputLike,
): string | undefined {
  if (!store) return undefined
  const raw = typeof out.rawResponse === 'string' ? out.rawResponse : ''
  if (raw.length === 0) return undefined
  const runId = `${PLANNING_RUN_PREFIX}${chapter}-${genId('p')}`
  try {
    const rec = new RunRecorder({
      runId,
      chapter,
      bookId,
      store,
      broadcast: () => {}, // archive-only; opened on demand from the consent card
      tag: '细纲',
    })
    rec.begin()
    rec.stageEntered('planning', 'planner')
    rec.record({ stage: 'planning', agent: 'planner', kind: 'text', delta: raw })
    rec.stageExited('planning', {})
    rec.finalize('completed', { tokens: { prompt: 0, completion: 0 }, cost: 0, durationMs: 0 })
    return runId
  } catch {
    return undefined
  }
}

export async function dispatchStandalone(
  bookManager: BookManagerLike,
  agent: string,
  input: unknown,
  sessionId: string,
  chatSignal?: AbortSignal,
  onProgress?: (items: ToolCallChecklistItem[]) => void,
  outlineHandlers?: PipelineOutlineBridge,
  authorContext?: AuthorToolCallContext,
  broadcast?: SessionHandlersDeps['broadcast'],
): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  if (agent === 'recordDecision') {
    return executeDecision(bookManager, input, sessionId)
  }
  if (agent === 'recordTaste') {
    return executeTaste(bookManager, input, sessionId)
  }
  if (agent === 'recordSecret') {
    return executeSecret(bookManager, input, authorContext, broadcast)
  }
  if (agent === 'recordClue') {
    return executeClue(bookManager, input, authorContext, broadcast)
  }
  // Oracle: shared runner (not a second ad-hoc instance; not pipeline stage).
  // consent already obtained via ToolCallCard; runId published via onProgress items optional.
  if (agent === 'oracle') {
    try {
      const { getSharedOracleRunner, registerOracleRun, unregisterOracleRun } =
        await import('../oracle/oracle-service')
      const {
        buildOracleInputFromToolArgs,
        activeBookOracleContextFromSummary,
      } = await import('../oracle/oracle-input-from-tool')
      const raw = (input ?? {}) as Record<string, unknown>
      // Consent path pins canonical OracleInput under `input` (may omit bookId
      // for scratch/no-book). Never re-read getCurrent() for that shape — only
      // inject active book for direct tool args (#102615 null→B re-inject).
      const hasConsentPinnedInput =
        raw.input !== undefined
        && raw.input !== null
        && typeof raw.input === 'object'
      const active = hasConsentPinnedInput
        ? null
        : activeBookOracleContextFromSummary(
          bookManager.getCurrent()?.summary,
        )
      const oracleInput = buildOracleInputFromToolArgs(raw, active)
      const runId = `oracle-chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const controller = new AbortController()
      if (chatSignal?.aborted) {
        return { ok: false, error: 'aborted' }
      }
      const onAbort = () => controller.abort()
      chatSignal?.addEventListener('abort', onAbort, { once: true })
      registerOracleRun(runId, controller)
      // Cleanup must cover onProgress throws before runner.await (#102312).
      try {
        // Surface runId for cancel identity before await
        onProgress?.([
          { label: '检索', state: 'doing', detail: '榜单与资讯', runId },
          { label: '对标', state: 'pending', detail: '标题命中' },
          { label: '综合', state: 'pending', detail: '趋势与建议' },
        ])
        const result = await getSharedOracleRunner().run({
          input: oracleInput,
          consentAccepted: true,
          signal: controller.signal,
        })
        if (!result.ok) return { ok: false, error: result.error }
        // Final all-done progress before return so chat-loop's done segment
        // (which omits items) preserves completed checklist (#100059).
        onProgress?.([
          { label: '检索', state: 'done', detail: '榜单与资讯', runId },
          { label: '对标', state: 'done', detail: '标题命中' },
          { label: '综合', state: 'done', detail: '趋势与建议' },
        ])
        return {
          ok: true,
          result: {
            runId,
            artifact: result.artifact,
            report: result.report,
            usedServerTools: result.usedServerTools,
          },
        }
      } finally {
        chatSignal?.removeEventListener('abort', onAbort)
        unregisterOracleRun(runId)
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }
  if (agent !== 'planner' && agent !== 'auditor') {
    return { ok: false, error: `agent not dispatchable: ${agent}` }
  }
  // Pin a single BookView for the whole dispatch — never re-read focus after await
  // (A→B switch would otherwise feed B's Codex into A's pipeline).
  const book = bookManager.getCurrent()
  if (!book?.pipeline) return { ok: false, error: 'no active book' }
  const pipeline = book.pipeline
  try {
    if (agent === 'planner') {
      if (!pipeline.runtimeState || !pipeline.applyStagedOutlineDelta) {
        return { ok: false, error: 'no active book' }
      }
      const args = (input ?? {}) as { chapterRange?: string | number; brief?: unknown }
      const rangeStr = args.chapterRange === undefined ? '' : String(args.chapterRange)
      const chapters = parseChapterRange(rangeStr)
      if (chapters.length === 0) {
        return { ok: false, error: `bad chapterRange: ${JSON.stringify(args.chapterRange)}` }
      }
      const brief = args.brief === undefined ? undefined : String(args.brief)
      // Synthetic-run recording targets (CODEX-FIX #5: store is on the pipeline).
      const runArchiveStore = pipeline.runArchiveStore
      const bookId = book.summary.bookId ?? 'unknown'
      const staged: number[] = []
      const failed: PlannerFailure[] = []
      const previews: string[] = []
      const stagedOutlines: StagedOutline[] = []
      const outlineBookId = book.summary.bookId ?? bookId
      let outlineDocument = outlineHandlers
        ? await loadOutlineBridgeDocument(outlineHandlers, outlineBookId, 'session-plan')
        : undefined
      // Real Pipeline.dispatchStandalone(planner) strips caller recentSummaries
      // and rebuilds from this.outlineDocument — pin the fresh doc before loop.
      pipeline.setOutlineDocument?.(outlineDocument)

      // Per-chapter checklist streamed back to the consent card so it fills in
      // chapter-by-chapter (pending -> doing -> done) instead of flipping every
      // checkmark at once on completion. A failed chapter stays 'pending' (no
      // false check). A fresh copy is emitted each tick (consumers may retain it).
      const progressItems: ToolCallChecklistItem[] = chapters.map((c) => ({
        label: `第 ${c} 章 细纲`,
        state: 'pending' as const,
      }))
      const emitProgress = () => onProgress?.(progressItems.map((it) => ({ ...it })))
      emitProgress()

      const codexStore = book.codexStore
      if (!codexStore) {
        return { ok: false, error: 'plan requires CodexStore' }
      }
      const wordBudget = book.summary.chapterWordCount

      for (let i = 0; i < chapters.length; i++) {
        const chapter = chapters[i]!
        if (chatSignal?.aborted) break
        progressItems[i] = { label: progressItems[i]!.label, state: 'doing' }
        emitProgress()
        const state = pipeline.runtimeState()
        const readModel = buildNarrativeReadModel({
          state,
          codexEntries: codexStore.list(),
          ...(outlineDocument ? { outlineDocument } : {}),
        })
        const plannerInput = buildPlannerInput(
          state,
          chapter,
          {
            ...(brief ? { brief } : {}),
            ...(typeof wordBudget === 'number' && wordBudget > 0 ? { wordBudget } : {}),
          },
          readModel,
        )
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), PLAN_PER_CHAPTER_TIMEOUT_MS)
        const signal = chatSignal
          ? AbortSignal.any([chatSignal, controller.signal])
          : controller.signal
        try {
          const out = (await pipeline.dispatchStandalone({
            agent: 'planner',
            stage: 'planning',
            input: plannerInput,
            chapter,
            signal,
          })) as PlannerOutputLike
          const delta = buildStagedOutlineDelta(state, chapter, out, brief)
          const stagedOutline = delta.stagedOutlineOps?.upsert[0]
          if (!stagedOutline) throw new Error(`planner produced no staged outline for chapter ${chapter}`)

          if (outlineHandlers) {
            const loaded = outlineHandlers.getLoadedDoc(outlineBookId)
            const base = loaded && (!outlineDocument || loaded.version >= outlineDocument.version)
              ? loaded
              : outlineDocument ?? await outlineHandlers.load(outlineBookId)
            const persisted = appendPlannerOutputToOutline(base, chapter, stagedOutline)
            await outlineHandlers.persistBridgeUpdate(outlineBookId, persisted)
            outlineDocument = persisted
            pipeline.setOutlineDocument?.(persisted)
            // persistBridgeUpdate has no originating WebContents on a Composer
            // turn, so publish the canonical document explicitly to refresh an
            // already-open Outline Workshop.
            try {
              broadcast?.('outline:changed', persisted)
            } catch (error) {
              console.warn('[session-plan] outline changed broadcast failed:', error)
            }
          }

          stagedOutlines.push(stagedOutline)
          staged.push(chapter)
          previews.push(`第 ${chapter} 章：${plannerGoal(out)}`)
          // Record a transcript-viewable planning run + link it on the item.
          const runId = recordPlanningRun(runArchiveStore, bookId, chapter, out)
          const goal = plannerGoal(out)
          progressItems[i] = {
            label: progressItems[i]!.label,
            state: 'done',
            chapter,
            ...(runId ? { runId } : {}),
            ...(goal ? { detail: goal } : {}),
          }
        } catch (e) {
          if (chatSignal?.aborted) {
            // User abort: the chapter simply never ran — 'pending' is honest.
            // (The per-chapter timeout also aborts, but via its own controller,
            // not chatSignal — that one is a real failure, handled below.)
            progressItems[i] = { label: progressItems[i]!.label, state: 'pending' }
            emitProgress()
            break
          }
          const error = e instanceof Error ? e.message : String(e)
          // TBO Ship3 B7: surface the failure in-flight on the film frame —
          // 'failed' + the short error line as detail, not a mute pending reset.
          progressItems[i] = { label: progressItems[i]!.label, state: 'failed', detail: error }
          failed.push({ chapter, error })
        } finally {
          clearTimeout(timer)
        }
        emitProgress()
      }

      if (stagedOutlines.length > 0) {
        const state = pipeline.runtimeState()
        try {
          pipeline.applyStagedOutlineDelta({
            chapter: state.worldClock.currentChapter,
            summaryAppends: [],
            summaryConsolidations: [],
            notes: [],
            stagedOutlineOps: {
              upsert: stagedOutlines,
              setStatus: [],
            },
          })
        } catch (error) {
          // Outline V2 is canonical when the bridge is present; the pipeline can
          // discover that persisted active plan on launch. Do not turn a durable
          // successful plan into a failed card merely because the legacy runtime
          // compatibility mirror rejected its delta.
          if (!outlineHandlers) throw error
          console.warn('[session-plan] runtime staged outline mirror failed:', error)
        }
      }

      const result = { staged, failed, preview: previews.join('\n') }
      if (staged.length === 0) {
        return {
          ok: false,
          error: summarizePlannerFailures(failed),
          result: { staged, failed },
        }
      }
      return { ok: true, result }
    }

    const result = await pipeline.dispatchStandalone({
      agent,
      stage: 'auditing',
      input,
    })
    return { ok: true, result }
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') return { ok: false, error: 'aborted' }
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

function executeDecision(
  bookManager: BookManagerLike,
  rawArgs: unknown,
  sessionId: string,
): { ok: boolean; result?: unknown; error?: string } {
  const pipeline = bookManager.getCurrent()?.pipeline
  if (!pipeline?.applyDecisionDelta || !pipeline.runtimeState) {
    return { ok: false, error: 'no active book' }
  }
  const state = pipeline.runtimeState()
  const args = (rawArgs ?? {}) as RecordDecisionArgs
  if (!args.text || (args.kind !== 'narrative' && args.kind !== 'process')) {
    return { ok: false, error: 'recordDecision requires text + kind' }
  }
  const supersededDecision = args.supersedes
    ? (state.decisions ?? []).find((d) => d.id === args.supersedes)
    : undefined
  const { decision, delta } = buildDecisionDelta(args, {
    decisionId: genId('dec'),
    factId: genId('fact'),
    decidedAtChapter: state.worldClock.currentChapter,
    sessionId,
    createdAt: new Date().toISOString(),
    ...(supersededDecision ? { supersededDecision } : {}),
  })
  pipeline.applyDecisionDelta(delta)
  return { ok: true, result: `已记录决策：${decision.text}` }
}

function executeTaste(
  bookManager: BookManagerLike,
  rawArgs: unknown,
  _sessionId: string,
): { ok: boolean; result?: unknown; error?: string } {
  const pipeline = bookManager.getCurrent()?.pipeline
  if (!pipeline?.applyTasteDelta || !pipeline.runtimeState) {
    return { ok: false, error: 'no active book' }
  }
  const state = pipeline.runtimeState()
  const args = (rawArgs ?? {}) as RecordTasteArgs
  if (!args.text || !args.category || !args.severity) {
    return { ok: false, error: 'recordTaste requires text + category + severity' }
  }
  const now = new Date().toISOString()
  const { rule, delta } = buildTasteDelta(args, {
    tasteRuleId: genId('taste'),
    createdAt: now,
    decidedAtChapter: state.worldClock.currentChapter,
  })
  const hasSeed = (state.tasteRules ?? []).some((r) => r.source === 'seeded')
  if (!hasSeed) {
    const seeded = seedDefaultTasteRules({ at: () => now, id: () => genId('taste') })
    delta.tasteRuleOps!.upsert = [...seeded, ...delta.tasteRuleOps!.upsert]
  }
  pipeline.applyTasteDelta(delta)
  return { ok: true, result: `已记录口味规则：${rule.text}` }
}

/**
 * Resolve the pieces every author Codex write needs, or the reason it cannot
 * proceed. Kept separate so both handlers fail identically.
 */
function resolveAuthorWriteTarget(
  bookManager: BookManagerLike,
  authorContext: AuthorToolCallContext | undefined,
):
  | { ok: true; bookId: string; sourceChapter: number; entries: readonly CodexEntry[] }
  | { ok: false; error: string } {
  if (!authorContext) {
    return { ok: false, error: 'author tool-call context unavailable' }
  }
  if (!authorContext.bookId || authorContext.bookId === 'scratch') {
    return { ok: false, error: 'no active book' }
  }
  const current = bookManager.getCurrent()
  const pipeline = current?.pipeline
  if (!current || !pipeline?.runtimeState) {
    return { ok: false, error: 'no active book' }
  }
  // Consent race: the proposal was raised for authorContext.bookId, but the
  // author may have switched books before approving. Refuse rather than write
  // the approved content into whatever book happens to be open now.
  if (current.summary.bookId !== authorContext.bookId) {
    return {
      ok: false,
      error:
        `active book changed since this tool call was proposed `
        + `(approved for ${authorContext.bookId}, now ${current.summary.bookId})`,
    }
  }
  if (!current.codexStore) {
    return { ok: false, error: 'author Codex write requires CodexStore' }
  }
  if (!bookManager.commitAuthorCodexTransaction) {
    return { ok: false, error: 'author Codex write requires BookManager transaction seam' }
  }
  return {
    ok: true,
    bookId: authorContext.bookId,
    sourceChapter: pipeline.runtimeState().worldClock.currentChapter,
    entries: current.codexStore.list(),
  }
}

/**
 * Convert an author-write boundary failure into a dispatch-level result.
 *
 * The orchestrator contract is `{ ok, result?, error? }`; letting a synchronous
 * throw from an intent builder or the transaction coordinator escape would tear
 * down the whole chat turn instead of failing one tool call. The message is
 * preserved rather than swallowed, and the call stays retryable: transaction
 * identity comes from the call coordinates, so retrying resumes the same
 * transaction instead of writing a second one.
 */
function authorWriteError(error: unknown): { ok: false; error: string } {
  return { ok: false, error: error instanceof Error ? error.message : String(error) }
}

/**
 * Announce a durable Codex change. Called only after the coordinator has
 * committed — a broadcast before durability would make the renderer show a
 * write that a later fault could erase.
 */
function broadcastCodexChanged(
  broadcast: CodexChangedBroadcast | undefined,
  bookId: string,
  changedIds: readonly string[],
): void {
  if (!broadcast || changedIds.length === 0) return
  broadcast('event:codex-changed', {
    bookId,
    changedIds: [...changedIds],
    reason: 'batch',
  })
}

function executeSecret(
  bookManager: BookManagerLike,
  rawArgs: unknown,
  authorContext: AuthorToolCallContext | undefined,
  broadcast: CodexChangedBroadcast | undefined,
): { ok: boolean; result?: unknown; error?: string } {
  const args = (rawArgs ?? {}) as RecordSecretArgs
  if (!args.text || typeof args.revealChapter !== 'number') {
    return { ok: false, error: 'recordSecret requires text + revealChapter' }
  }
  const target = resolveAuthorWriteTarget(bookManager, authorContext)
  if (!target.ok) return { ok: false, error: target.error }

  const identity = { ...authorContext!, bookId: target.bookId }
  let secretId: string
  let changedIds: readonly string[]
  try {
    secretId = authorCodexId('secret', identity)
    const { intent } = buildAuthorSecretCreateIntent(args, {
      secretId,
      sourceChapter: target.sourceChapter,
    })
    changedIds = bookManager.commitAuthorCodexTransaction!({
      bookId: target.bookId,
      transactionId: authorCodexId('transaction', identity),
      now: authorContext!.now,
      intents: [intent],
    }).changedIds
  } catch (error) {
    return authorWriteError(error)
  }
  // Only reached once the coordinator has committed.
  broadcastCodexChanged(broadcast, target.bookId, changedIds)

  return {
    ok: true,
    result: `已记录秘密（第${args.revealChapter}章揭晓）：${args.text}（id=${secretId}）`,
  }
}

function executeClue(
  bookManager: BookManagerLike,
  rawArgs: unknown,
  authorContext: AuthorToolCallContext | undefined,
  broadcast: CodexChangedBroadcast | undefined,
): { ok: boolean; result?: unknown; error?: string } {
  const args = (rawArgs ?? {}) as RecordClueArgs
  if (!args.secretId || !args.text || typeof args.plantedChapter !== 'number') {
    return { ok: false, error: 'recordClue requires secretId + text + plantedChapter' }
  }
  const target = resolveAuthorWriteTarget(bookManager, authorContext)
  if (!target.ok) return { ok: false, error: target.error }

  const identity = { ...authorContext!, bookId: target.bookId }
  let clue: SecretClue
  let secretText: string
  let changedIds: readonly string[]
  try {
    const built = buildAuthorClueAppendIntent(args, {
      clueId: authorCodexId('clue', identity),
      sourceChapter: target.sourceChapter,
      entries: target.entries,
    })
    clue = built.clue
    // Canonical Codex text, so the confirmation quotes the secret the clue
    // actually attached to rather than any staler runtime copy.
    const targetEntry = target.entries.find((entry) => entry.id === built.targetEntryId)
    secretText = targetEntry?.kind === 'secret' ? targetEntry.data.text : args.secretId
    changedIds = bookManager.commitAuthorCodexTransaction!({
      bookId: target.bookId,
      transactionId: authorCodexId('transaction', identity),
      now: authorContext!.now,
      intents: [built.intent],
    }).changedIds
  } catch (error) {
    return authorWriteError(error)
  }
  // Only reached once the coordinator has committed.
  broadcastCodexChanged(broadcast, target.bookId, changedIds)

  return {
    ok: true,
    result: `已为「${secretText}」埋伏笔（第${clue.plantedChapter}章${clue.misleading ? '·红鲱鱼' : ''}）：${clue.text}`,
  }
}

function readSessionByScope(
  store: SessionStore,
  id: string,
  scope: SessionScope,
  bookRoot: string | undefined,
): Session {
  if (scope === 'scratch') {
    const session = store.read({ id, scope: 'scratch' })
    if (!session) throw new Error(`Session not found: ${id}`)
    return session
  }
  if (!bookRoot) throw new Error('Book scope requires bookRoot')
  const session = store.read({ id, scope: 'book', bookRoot })
  if (!session) throw new Error(`Session not found: ${id}`)
  return session
}

function sessionToRef(session: Session): SessionRef {
  return {
    id: session.id,
    title: session.title,
    scope: session.scope,
    bookId: session.bookId,
    updatedAt: session.updatedAt,
    messageCount: session.messages.length,
    ...(session.pinned !== undefined ? { pinned: session.pinned } : {}),
  }
}

/**
 * Wire the production handler instance into Electron ipcMain.
 * Called from main/index.ts inside app.whenReady().
 */
export function wireSessionHandlers(deps: SessionHandlersDeps): void {
  const h = new SessionHandlers(deps)
  ipcMain.handle(
    'chat:resolve-tool-call',
    async (
      _e,
      input: IpcRequest['chat:resolve-tool-call'],
    ): Promise<IpcResponse['chat:resolve-tool-call']> => {
      const hit = resolveToolCallGate(
        input.toolCallId,
        input.decision === 'approve'
          ? { decision: 'approve', ...(input.editedArgs !== undefined ? { editedArgs: input.editedArgs } : {}) }
          : { decision: 'decline' },
      )
      if (!hit) {
        return { ok: false, error: 'unknown_or_stale_toolCallId' }
      }
      return { ok: true }
    },
  )
  ipcMain.handle('session:list-scratch', () => h.listScratch())
  ipcMain.handle('session:list-by-book', (_e, input: IpcRequest['session:list-by-book']) =>
    h.listByBook(input),
  )
  ipcMain.handle('session:create-scratch', (_e, input: IpcRequest['session:create-scratch']) =>
    h.createScratch(input),
  )
  ipcMain.handle('session:create-in-book', (_e, input: IpcRequest['session:create-in-book']) =>
    h.createInBook(input),
  )
  ipcMain.handle('session:read', (_e, input: IpcRequest['session:read']) => h.read(input))
  ipcMain.handle('session:stop-chat', (_e, input: IpcRequest['session:stop-chat']) =>
    h.stopChat(input),
  )
  ipcMain.handle('session:append-message', (_e, input: IpcRequest['session:append-message']) =>
    h.appendMessage(input),
  )
  ipcMain.handle('session:answer-question', (_e, input: IpcRequest['session:answer-question']) =>
    h.answerQuestion(input),
  )
  ipcMain.handle(
    'session:recover-foundation',
    (_e, input: IpcRequest['session:recover-foundation']) => h.recoverFoundation(input),
  )
  ipcMain.handle('foundation:command', (_e, input: IpcRequest['foundation:command']) =>
    h.foundationCommand(input),
  )
  ipcMain.handle('session:rewind-to', (_e, input: IpcRequest['session:rewind-to']) =>
    h.rewindTo(input),
  )
  ipcMain.handle('session:regenerate-last', (_e, input: IpcRequest['session:regenerate-last']) =>
    h.regenerateLast(input),
  )
  ipcMain.handle('session:edit-and-resend', (_e, input: IpcRequest['session:edit-and-resend']) =>
    h.editAndResend(input),
  )
  ipcMain.handle(
    'session:set-active-version',
    (_e, input: IpcRequest['session:set-active-version']) => h.setActiveVersion(input),
  )
  ipcMain.handle('session:rename', (_e, input: IpcRequest['session:rename']) => h.rename(input))
  ipcMain.handle('session:delete', (_e, input: IpcRequest['session:delete']) => h.delete(input))
  ipcMain.handle('session:adopt-to-book', (_e, input: IpcRequest['session:adopt-to-book']) =>
    h.adoptToBook(input),
  )
  ipcMain.handle('session:toggle-pin', (_e, input: IpcRequest['session:toggle-pin']) =>
    h.togglePin(input),
  )
  ipcMain.handle('session:clear-messages', (_e, input: IpcRequest['session:clear-messages']) =>
    h.clearMessages(input),
  )
}

/**
 * Production helper to broadcast events to all renderer windows.
 * Used by wireSessionHandlers' deps when called from main/index.ts.
 */
export function makeBroadcast(): SessionHandlersDeps['broadcast'] {
  return (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(channel as string, payload)
    }
  }
}

/**
 * Take the last N user/assistant message pairs from a session's full history.
 * Excludes system messages (those come from systemPromptKey lookup, not
 * session storage). Walks backward from the end, counting user+assistant
 * pairs. Returns oldest-first so they can be prepended to the new user msg.
 */
function takeLastTurns(messages: readonly ChatMessage[], maxPairs: number): ChatMessage[] {
  const filtered = messages.filter((m) => m.role === 'user' || m.role === 'assistant')
  if (filtered.length === 0) return []
  // last 2*maxPairs entries cover up to maxPairs user/assistant pairs
  const start = Math.max(0, filtered.length - maxPairs * 2)
  return filtered.slice(start)
}

function findLastAssistant(messages: readonly ChatMessage[]): ChatMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!
    if (msg.role === 'assistant') return msg
  }
  return null
}

function findLastUser(messages: readonly ChatMessage[]): ChatMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!
    if (msg.role === 'user') return msg
  }
  return null
}

function nextVersionIndex(messages: readonly ChatMessage[], versionGroupId: string): number {
  let max = -1
  for (const msg of messages) {
    if (msg.versionGroupId === versionGroupId && msg.versionIndex !== undefined) {
      max = Math.max(max, msg.versionIndex)
    }
  }
  return max + 1
}

function genVersionGroupId(): string {
  return genId('grp')
}

/**
 * P5-6: resolve a `modelOverride` metadata key (`providerId/modelSlug` composite)
 * into a real ProviderLike + modelSlug. Returns undefined when:
 *  - metadata is absent / malformed
 *  - the named provider id no longer exists in the store
 *  - the providerStore impl doesn't expose list() (test fixture limitation)
 *
 * UI is expected to only offer enabled providers, so the lookup miss is a
 * "user disabled the provider after picking it" edge — silent fallback to
 * the session's active provider is the right behavior (no error to user).
 */
function resolveModelOverride(
  modelOverride: string | undefined,
  providerStore: ProviderStoreLike,
): { provider: ProviderLike; modelSlug: string } | undefined {
  if (!modelOverride) return undefined
  const sepAt = modelOverride.indexOf('::')
  if (sepAt <= 0 || sepAt + 2 >= modelOverride.length) return undefined
  const providerId = modelOverride.slice(0, sepAt)
  const modelSlug = modelOverride.slice(sepAt + 2)
  const list = providerStore.list?.()
  if (!list) return undefined
  const provider = list.find((p) => p.id === providerId)
  if (!provider) return undefined
  return { provider, modelSlug }
}
