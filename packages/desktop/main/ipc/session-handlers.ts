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
  foldUsageEvents,
  genId,
  parseChapterRange,
  seedDefaultTasteRules,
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
import { getModel as piGetModel } from '@earendil-works/pi-ai'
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
  ModelOverrideKey,
  Session,
  SessionRef,
  SessionScope,
  ToolCallChecklistItem,
} from '../../shared/session'
import type { SessionStore } from '../sessions/session-store'
import { appendOrchestratorSuffix, buildProjectHeader, lookupSystemPrompt } from '../sessions/system-prompts'
import {
  ORCHESTRATOR_TOOLS,
  READ_TOOLS,
  isReadTool,
  modelSupportsTools,
  summarizeToolCall,
} from '../sessions/orchestrator-tools'
import { executeReadTool } from '../sessions/orchestrator-read-tools'
import { PRESET_CATALOG } from '../providers/preset-catalog'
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

type LooseGetModelForApi = (
  provider: string,
  modelId: string,
) => { api?: string } | undefined
const looseGetModelForApi = piGetModel as unknown as LooseGetModelForApi

const activeStreams = new Map<string, AbortController>()
const readUsageBuffer = new Map<string, FactUsageEvent[]>()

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
  models?: ReadonlyArray<{ slug: string; profile?: { reasoningEfforts?: ReasoningEffort[] } }>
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
  const turnOracleBook: import('../oracle/oracle-input-from-tool').ActiveBookOracleContext | null =
    (() => {
      const cur = args.bookManager.getCurrent()?.summary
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

  const segments: ChatSegment[] = []
  let lastKind: 'text' | 'thinking' | null = null
  const append = (kind: 'text' | 'thinking', delta: string): void => {
    const last = segments[segments.length - 1]
    if (lastKind === kind && last && (last.kind === 'text' || last.kind === 'thinking')) {
      last.text += delta
    } else {
      segments.push({ kind, text: delta })
      lastKind = kind
    }
    broadcast('event:chat-streaming', { sessionId, messageId: assistantMsgId, kind, delta })
  }

  const abortController = new AbortController()
  activeStreams.set(sessionId, abortController)
  let finalSession: Session | null = null
  try {
    if (args.toolsActive) {
      const startedAt = Date.now()
      const lastResult: { current: AgentRuntimeResult | null } = { current: null }
      const trackingRuntime: AgentRuntime = {
        execute: (request) => runtime.execute(request),
        stream: async (request, callbacks) => {
          const result = await runtime.stream(request, callbacks)
          lastResult.current = result
          return result
        },
      }
      try {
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
          tools: [...ORCHESTRATOR_TOOLS, ...READ_TOOLS],
          isReadTool,
          executeRead: async (name, toolArgs) => {
            const current = args.bookManager.getCurrent()
            const state = current?.pipeline?.runtimeState?.() ?? emptyRuntimeState()
            const outlineDocument = current?.summary.bookId
              ? await loadOutlineBridgeDocument(
                  args.outlineHandlers,
                  current.summary.bookId,
                  'session-read-tool',
                )
              : undefined
            const r = executeReadTool(name, toolArgs, {
              state,
              currentChapter: state.worldClock.currentChapter,
              ...(current?.codexStore ? { codexEntries: current.codexStore.list() } : {}),
              ...(outlineDocument ? { outlineDocument } : {}),
            })
            bufferReadUsage(args.bookId, r.usedFactIds, state.worldClock.currentChapter)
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
            lastKind = null
            // Durable pending on disk (not only memory/broadcast).
            store.patchPendingAssistantSegments({
              id: sessionId,
              scope: args.scope,
              ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
              assistantMsgId,
              segments: [...segments],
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
            const segment = segments.find(
              (candidate): candidate is Extract<ChatSegment, { kind: 'toolCall' }> =>
                candidate.kind === 'toolCall' && candidate.toolCallId === update.toolCallId,
            )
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
              segments: [...segments],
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
        })
        const result = lastResult.current
        store.finalizePendingAssistant({
          id: sessionId,
          scope: args.scope,
          ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
          assistantMsgId,
          segments,
          ...(result?.tokens ? { tokens: result.tokens } : {}),
          ...(result?.cost !== undefined ? { cost: result.cost } : {}),
          llmCallDetail: {
            model: args.route.model,
            latencyMs: Date.now() - startedAt,
            ...(result?.tokens ? { tokens: result.tokens } : {}),
            ...(result?.cost !== undefined ? { cost: result.cost } : {}),
          },
          assistantMetadata: { respondedModel: args.respondedModelKey },
          outcome: { kind: 'ok' },
        })
        broadcast('event:chat-streaming-done', { sessionId, messageId: assistantMsgId, ok: true })
      } catch (err) {
        store.finalizePendingAssistant({
          id: sessionId,
          scope: args.scope,
          ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
          assistantMsgId,
          segments,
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
      })
      if (turn.ok) {
        const { result } = turn
        store.finalizePendingAssistant({
          id: sessionId,
          scope: args.scope,
          ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
          assistantMsgId,
          segments,
          ...(result.tokens ? { tokens: result.tokens } : {}),
          ...(result.cost !== undefined ? { cost: result.cost } : {}),
          llmCallDetail: {
            model: args.route.model,
            latencyMs: turn.latencyMs,
            ...(result.tokens ? { tokens: result.tokens } : {}),
            ...(result.cost !== undefined ? { cost: result.cost } : {}),
          },
          assistantMetadata: { respondedModel: args.respondedModelKey },
          outcome: { kind: 'ok' },
        })
        broadcast('event:chat-streaming-done', { sessionId, messageId: assistantMsgId, ok: true })
      } else {
        store.finalizePendingAssistant({
          id: sessionId,
          scope: args.scope,
          ...(args.bookRoot !== undefined ? { bookRoot: args.bookRoot } : {}),
          assistantMsgId,
          segments,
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

  async stopChat(
    input: IpcRequest['session:stop-chat'],
  ): Promise<IpcResponse['session:stop-chat']> {
    const controller = activeStreams.get(input.sessionId)
    if (!controller) return { ok: false, reason: 'no-active-stream' }
    controller.abort()
    return { ok: true }
  }

  async appendMessage(
    input: IpcRequest['session:append-message'],
  ): Promise<IpcResponse['session:append-message']> {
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
    const toolsActive = modelSupportsTools(resolveModelHandleApi(effectiveProvider, effectiveModel) ?? '')
    const projState = runtimeStateFromBookManager(this.deps.bookManager)
    const projectHeader = await buildProjectHeaderForSession(this.deps, projState, session.bookId ?? 'scratch')
    const systemMsg = `${projectHeader}\n\n${appendOrchestratorSuffix(
      lookupSystemPrompt(session.systemPromptKey),
      toolsActive,
    )}`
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
      bookManager: this.deps.bookManager,
      ...(this.deps.outlineHandlers ? { outlineHandlers: this.deps.outlineHandlers } : {}),
    })
    if (!result.userMsg) throw new Error(`User message vanished mid-append: ${session.id}`)
    return { userMsg: result.userMsg, assistantMsg: result.assistantMsg }
  }

  async rewindTo(input: IpcRequest['session:rewind-to']): Promise<SessionRef> {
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
    const toolsActive = modelSupportsTools(resolveModelHandleApi(retryProvider, retryModel) ?? '')
    const projState = runtimeStateFromBookManager(this.deps.bookManager)
    const projectHeader = await buildProjectHeaderForSession(this.deps, projState, session.bookId ?? 'scratch')
    const systemMsg = `${projectHeader}\n\n${appendOrchestratorSuffix(
      lookupSystemPrompt(sessionForRegenerate.systemPromptKey),
      toolsActive,
    )}`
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
      bookManager: this.deps.bookManager,
      ...(this.deps.outlineHandlers ? { outlineHandlers: this.deps.outlineHandlers } : {}),
    })
    return { assistantMsg: result.assistantMsg }
  }

  async setActiveVersion(
    input: IpcRequest['session:set-active-version'],
  ): Promise<SessionRef> {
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
    const toolsActive = modelSupportsTools(resolveModelHandleApi(effectiveProvider, effectiveModel) ?? '')
    const projState = runtimeStateFromBookManager(this.deps.bookManager)
    const projectHeader = await buildProjectHeaderForSession(this.deps, projState, session.bookId ?? 'scratch')
    const systemMsg = `${projectHeader}\n\n${appendOrchestratorSuffix(
      lookupSystemPrompt(remaining.systemPromptKey),
      toolsActive,
    )}`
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
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    let ref: SessionRef
    if (session.scope === 'scratch') {
      ref = this.deps.store.clearMessages({ id: session.id, scope: 'scratch' })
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
    if (!this.deps.bookManagerCreate) {
      throw new Error('adoptToBook requires bookManagerCreate dep (wire it in main/index.ts)')
    }
    const scratch = this.deps.store.read({ id: input.sessionId, scope: 'scratch' })
    if (!scratch) throw new Error(`Scratch session not found: ${input.sessionId}`)
    // 1) Create the book (failure here is fully recoverable: scratch unchanged)
    const book = await this.deps.bookManagerCreate(input.bookCreate)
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

  // ─── Internals ────────────────────────────────────────────────────────────

  /** Try scratch first, then current book. */
  private readEither(id: string): Session | null {
    const scratch = this.deps.store.read({ id, scope: 'scratch' })
    if (scratch) return scratch
    const current = this.deps.bookManager.getCurrent()
    if (!current) return null
    return this.deps.store.read({ id, scope: 'book', bookRoot: current.summary.path })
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

function resolveModelHandleApi(profile: ProviderLike, modelSlug: string): string | null {
  if (!profile.kind) return null
  const preset =
    profile.kind === 'preset' && profile.presetId
      ? PRESET_CATALOG.find((candidate) => candidate.id === profile.presetId)
      : undefined
  if (profile.useOauth && profile.oauthTokenRef && preset?.oauthProviderKey) {
    return looseGetModelForApi(preset.oauthProviderKey, modelSlug)?.api ?? null
  }
  if (profile.kind === 'preset' && profile.presetId) {
    const piHit = looseGetModelForApi(profile.presetId, modelSlug)
    if (piHit?.api === 'anthropic-messages') return 'anthropic-messages'
  }
  return 'openai-completions'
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
  broadcast?: CodexChangedBroadcast,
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
      const outlineDocument = outlineHandlers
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
          stagedOutlines.push(...(delta.stagedOutlineOps?.upsert ?? []))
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
