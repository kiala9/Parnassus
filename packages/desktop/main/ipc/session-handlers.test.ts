import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from '../sessions/session-store'
import { SessionHandlers, wireSessionHandlers, dispatchStandalone } from './session-handlers'
import {
  AgentRegistry,
  CodexStore,
  EventBus,
  InMemorySnapshotStore,
  MockAgentRuntime,
  Pipeline,
  Router,
  type AgentRuntime,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
  type AgentRuntimeStreamCallbacks,
} from '@muses/writing-core'
import {
  emptyRuntimeState,
  type ChapterSummary,
  type CodexEntry,
  type OracleReport,
  type OutlineDocument,
} from '@muses/writing-contracts'
import {
  FOUNDATION_ANCHOR_KEYS,
  type AskQuestionSegment,
  type FoundationInterviewV1,
  type Session,
} from '../../shared/session'
import {
  archiveFoundationDecision,
  archiveFoundationQuestion,
  foundationBriefBasisFingerprint,
  foundationContentHash,
  readFoundationEvidence,
} from '../sessions/foundation-evidence'
import {
  createFoundationBrief,
  createFoundationBriefV2,
  createFoundationInterview,
  recordFoundationResponse,
} from '../sessions/foundation-interview'

type IpcHandler = (event: unknown, input: unknown) => unknown | Promise<unknown>

const ipcHandlers = vi.hoisted(() => new Map<string, IpcHandler>())

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, fn: IpcHandler) => {
      ipcHandlers.set(channel, fn)
    },
  },
}))

function makeMockRuntime(content = 'mocked assistant reply'): AgentRuntime {
  const result = {
    content,
    sessionId: 'mock-session-1',
    tokens: { prompt: 10, completion: 5 },
    cost: 0.004,
  } satisfies AgentRuntimeResult
  return {
    execute: vi.fn().mockResolvedValue(result),
    stream: vi.fn(async (_req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks) => {
      callbacks.onTextDelta?.(content)
      return result
    }),
  }
}

type TestStreamEvent = { kind: 'text' | 'thinking'; delta: string }

type TestFoundationDecisionRef =
  | { readonly kind: 'anchor'; readonly key: typeof FOUNDATION_ANCHOR_KEYS[number] }
  | { readonly kind: 'supplemental'; readonly id: string }

/**
 * V3 Brief fixtures deliberately exercise the structured contract rather than
 * carrying the old V2 prose fields forward. Every claim remains grounded in a
 * live decision, while individual tests can still supply their own comments.
 */
function makeFoundationBriefV3Arguments(input: {
  readonly projectDefinition: string
  readonly decisionRefs?: readonly TestFoundationDecisionRef[]
}): Record<string, unknown> {
  const decisionRefs = input.decisionRefs ?? [{ kind: 'anchor', key: 'premise_hook' }]
  return {
    synthesis: {
      projectDefinition: { text: input.projectDefinition, decisionRefs },
      coherenceClaims: [],
      serializationLogic: {
        repeatableLoop: {
          text: '每个单元以当前决定推进并留下可持续的代价。',
          decisionRefs,
        },
        escalationPath: {
          text: '既有决定会让下一阶段的压力继续升级。',
          decisionRefs,
        },
      },
      terminalPromise: {
        text: '终局会回收当前决定承诺的代价。',
        decisionRefs,
      },
      weakLinks: [],
    },
  }
}

/** V3 resolves author comments before it asks for a clean synthesis. */
function makeFoundationCommentResolutionsV3Arguments(
  commentResolutions: readonly Record<string, unknown>[],
): Record<string, unknown> {
  return { commentResolutions }
}

function makeStreamingRuntime(input: {
  streamEvents?: TestStreamEvent[]
  result?: AgentRuntimeResult
  error?: Error
  /** When set, after N events delivered the runtime yields to a microtask and
   * checks `req.signal?.aborted` — if true it throws AbortError. Lets T7-style
   * tests trigger a mid-stream abort by aborting from outside while the loop
   * iterates. */
  abortAfterEventCount?: number
}): AgentRuntime {
  return {
    execute: vi.fn().mockResolvedValue({
      content: 'legacy execute reply',
      sessionId: 'mock-session-legacy',
      tokens: { prompt: 9, completion: 9 },
    }),
    stream: vi.fn(async (req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks) => {
      const events = input.streamEvents ?? []
      for (let i = 0; i < events.length; i++) {
        const event = events[i]!
        // Yield so a stop-chat IPC call that lands between events can register
        // its abort() on the signal before this iteration proceeds.
        await Promise.resolve()
        if (req.signal?.aborted) {
          const err = new Error('aborted')
          err.name = 'AbortError'
          throw err
        }
        if (event.kind === 'text') {
          callbacks.onTextDelta?.(event.delta)
        } else {
          callbacks.onThinkingDelta?.(event.delta)
        }
        if (input.abortAfterEventCount !== undefined && i + 1 >= input.abortAfterEventCount) {
          // Yield once more so the test can schedule abort() before we hit the
          // post-event abort check.
          await Promise.resolve()
          if (req.signal?.aborted) {
            const err = new Error('aborted')
            err.name = 'AbortError'
            throw err
          }
        }
      }
      if (input.error) throw input.error
      return input.result ?? {
        content: '',
        sessionId: 'mock-session-stream',
        tokens: { prompt: 0, completion: 0 },
      }
    }),
  }
}

function plannerCodexEntry(): CodexEntry {
  return {
    id: 'codex:character:ye',
    kind: 'character',
    name: '叶一',
    version: 1,
    aliases: [],
    tags: [],
    status: 'active',
    links: [],
    source: 'manual',
    legacyKeys: ['characters/ye'],
    createdAt: '2026-06-19T00:00:00.000Z',
    updatedAt: '2026-06-19T00:00:00.000Z',
    data: { role: 'protagonist', knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
  }
}

function plannerSummary(chapter: number, title: string, events: string): ChapterSummary {
  return { chapter, title, characters: [], events, kind: 'chapter' }
}

function plannerOutlineDoc(summary: ChapterSummary): OutlineDocument {
  const now = '2026-06-19T00:00:00.000Z'
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version: 0,
    rootId: 'root',
    nodes: {
      root: {
        id: 'root',
        type: 'book',
        version: 0,
        title: 'Book',
        synopsis: {
          synopsisTemplate: 'volume-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'human_draft',
        },
        contentStatus: 'planned',
        provenance: { source: 'human' },
        children: ['ch-4'],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      },
      'ch-4': {
        id: 'ch-4',
        type: 'chapter',
        version: 0,
        title: 'Chapter 4',
        synopsis: {
          synopsisTemplate: 'chapter-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'human_draft',
        },
        contentStatus: 'planned',
        provenance: { source: 'human' },
        children: [],
        pipelineChapter: summary.chapter,
        wordCount: 0,
        aiSummary: summary,
        createdAt: now,
        updatedAt: now,
      },
    },
    plans: {},
    certifications: {},
    proposals: {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  }
}

function appendOracleReport(store: SessionStore, sessionId: string): void {
  const report: OracleReport = {
    id: 'oracle-followup-report',
    generatedAt: '2026-07-29T00:00:00.000Z',
    agent: 'oracle',
    input: {
      query: '无职转生同人',
      platform: 'qidian',
      genre: '轻小说',
      board: 'new_book',
      timeWindow: 'week',
      intent: 'benchmark',
      language: 'zh',
    },
    headline: '无职转生同人需要更早兑现差异化卖点',
    trends: ['成长线前置', '学院篇拥挤', '家庭关系支撑留存'],
    titles: [{ title: '对标书甲', rank: 1, genreTags: [], sourceIds: ['src-1'] }],
    opportunities: ['职业错位'],
    risks: ['开篇慢热'],
    recommendations: ['首章兑现差异点'],
    openers: [],
    sources: [{
      id: 'src-1',
      title: '起点新书榜',
      url: 'https://example.com/oracle-source',
    }],
    runMeta: {
      provider: 'xai',
      model: 'grok-4.2',
      authMode: 'oauth',
      researchMode: 'live',
      usedServerTools: ['web_search', 'x_search'],
    },
    narrative: 'RAW_ORACLE_NARRATIVE_MUST_NOT_LEAK',
  }
  const { assistantMsgId } = store.beginPendingAssistant({
    id: sessionId,
    scope: 'scratch',
    userText: '/扫榜 无职转生同人',
  })
  store.finalizePendingAssistant({
    id: sessionId,
    scope: 'scratch',
    assistantMsgId,
    segments: [{
      kind: 'toolCall',
      toolCallId: 'oracle-tool-1',
      agent: 'oracle',
      summary: '市场神谕：无职转生同人',
      args: {},
      state: 'done',
      artifact: { kind: 'oracle-report', report },
    }],
    outcome: { kind: 'ok' },
  })
}

describe('SessionHandlers (basic 6 channels)', () => {
  let tmp: string
  let store: SessionStore
  let bus: EventBus
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let providerStore: {
    getActive: () => { id: string; defaultModel: string; temperature: number } | null
    list?: () => Array<{ id: string; defaultModel: string; temperature: number }>
  }
  let pipelineHost: {
    buildAgentRuntime: (bus: EventBus) => AgentRuntime
  }
  let broadcast: ReturnType<typeof vi.fn>
  let handlers: SessionHandlers

  beforeEach(() => {
    ipcHandlers.clear()
    tmp = mkdtempSync(join(tmpdir(), 'muses-handlers-test-'))
    const scratchRoot = join(tmp, 'scratch-sessions')
    store = new SessionStore({ scratchRoot })
    bus = new EventBus()
    bookManager = { getCurrent: () => null }
    providerStore = {
      getActive: () => ({ id: 'provider-1', defaultModel: 'gpt-mock', temperature: 0.7 }),
    }
    pipelineHost = {
      buildAgentRuntime: () => makeMockRuntime('mocked reply'),
    }
    broadcast = vi.fn()
    handlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
  })

  function wireIpcHandlers(): void {
    ipcHandlers.clear()
    wireSessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
  }

  function getIpcHandler(channel: string): IpcHandler {
    const handler = ipcHandlers.get(channel)
    if (!handler) throw new Error(`missing IPC handler: ${channel}`)
    return handler
  }

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('list-scratch returns empty when no sessions', async () => {
    expect(await handlers.listScratch()).toEqual([])
  })

  it('create-scratch then list-scratch returns the new ref', async () => {
    const ref = await handlers.createScratch({ title: 'brainstorm' })
    expect(ref.title).toBe('brainstorm')
    const refs = await handlers.listScratch()
    expect(refs.length).toBe(1)
    expect(refs[0]!.id).toBe(ref.id)
    expect(broadcast).toHaveBeenCalledWith('event:session-created', { ref })
  })

  it('exposes Main-owned Foundation recovery and blocks ordinary Grill start while quarantined', async () => {
    const ref = await handlers.createScratch({ title: 'recoverable' })
    const healthy = store.read({ id: ref.id, scope: 'scratch' })!
    const recoveryId = 'a'.repeat(64)
    const quarantined: Session = {
      ...healthy,
      foundationRecovery: {
        version: 1,
        reason: 'validation_failed',
        quarantinedAt: '2026-08-03T00:00:00.000Z',
        backupStatus: 'verified',
        recoveryId,
      },
      foundationRecoveryError: 'Foundation state quarantined',
    }
    vi.spyOn(store, 'read').mockReturnValue(quarantined)
    const recover = vi.spyOn(store, 'recoverFoundation').mockReturnValue(healthy)

    await expect(handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'start' },
    })).rejects.toThrow(/待恢复/)
    await expect(handlers.recoverFoundation({
      sessionId: ref.id,
      command: { kind: 'restore', recoveryId },
    })).resolves.toEqual(healthy)
    expect(recover).toHaveBeenCalledWith({ id: ref.id, scope: 'scratch', recoveryId })
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )

    wireIpcHandlers()
    expect(() => getIpcHandler('session:recover-foundation')).not.toThrow()
  })

  it('create-in-book errors if no current book', async () => {
    await expect(handlers.createInBook({ bookId: 'b1' })).rejects.toThrow(/no active book/i)
  })

  it('create-in-book succeeds when book matches current', async () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    bookManager.getCurrent = () => ({ summary: { path: bookRoot, bookId: 'b1' } })
    const ref = await handlers.createInBook({ bookId: 'b1' })
    expect(ref.scope).toBe('book')
    expect(ref.bookId).toBe('b1')
  })

  it('list-by-book resolves via resolveBookRoot injection when book is not current (multi-book sidebar)', async () => {
    // Scenario: multi-book sidebar renders a WorkspaceFolder for every recent
    // book. Each calls useBookSessions(bookId) → session:list-by-book(bookId).
    // Only the current book's call would otherwise succeed; others throw and
    // leave non-current WorkspaceFolders showing empty lists.
    const otherBookRoot = join(tmp, 'other-book')
    mkdirSync(join(otherBookRoot, '.swarm', 'sessions'), { recursive: true })
    // current STAYS null — simulates "this book is recent but not active".
    const handlersWithLookup = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
      resolveBookRoot: (bookId) =>
        bookId === 'other-book-id' ? otherBookRoot : null,
    })
    // Seed one session directly via store so listByBook has something to return.
    const seeded = store.createInBook({
      bookRoot: otherBookRoot,
      bookId: 'other-book-id',
      title: 'pre-seeded',
    })

    const refs = await handlersWithLookup.listByBook({ bookId: 'other-book-id' })
    expect(refs.length).toBe(1)
    expect(refs[0]!.id).toBe(seeded.id)
    expect(refs[0]!.bookId).toBe('other-book-id')
  })

  it('create-in-book resolves via resolveBookRoot injection when book is not current', async () => {
    const otherBookRoot = join(tmp, 'other-book-create')
    mkdirSync(join(otherBookRoot, '.swarm'), { recursive: true })
    // current STAYS null.
    const handlersWithLookup = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
      resolveBookRoot: (bookId) =>
        bookId === 'other-book-id' ? otherBookRoot : null,
    })

    const ref = await handlersWithLookup.createInBook({ bookId: 'other-book-id' })
    expect(ref.scope).toBe('book')
    expect(ref.bookId).toBe('other-book-id')
    expect(broadcast).toHaveBeenCalledWith('event:session-created', { ref })
  })

  it('read returns full session for scratch', async () => {
    const ref = await handlers.createScratch({})
    const session = await handlers.read({ id: ref.id })
    expect(session.id).toBe(ref.id)
  })

  it('read throws for unknown id', async () => {
    await expect(handlers.read({ id: 'session-fake-000000' })).rejects.toThrow(/not found/i)
  })

  it('append-message returns user + assistant, broadcasts session-updated', async () => {
    const ref = await handlers.createScratch({})
    const stream = vi.fn(async (
      _req: AgentRuntimeRequest,
      callbacks: AgentRuntimeStreamCallbacks,
    ): Promise<AgentRuntimeResult> => {
      callbacks.onTextDelta?.('mocked reply')
      return {
        content: 'mocked reply',
        sessionId: 'mock-session-1',
        tokens: { prompt: 5, completion: 3 },
        cost: 0.012,
      }
    })
    const execute = vi.fn(async (_req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => ({
      content: 'mocked reply',
      sessionId: 'mock-session-1',
      tokens: { prompt: 5, completion: 3 },
      cost: 0.012,
    }))
    pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))
    broadcast.mockClear()
    const result = await handlers.appendMessage({ sessionId: ref.id, text: '帮我看一下' })
    expect(result.userMsg.role).toBe('user')
    expect(result.assistantMsg.role).toBe('assistant')
    expect(result.assistantMsg.content).toBe('mocked reply')
    expect(result.assistantMsg.tokens).toEqual({ prompt: 5, completion: 3 })
    expect(pipelineHost.buildAgentRuntime).toHaveBeenCalledWith(bus)
    expect(stream).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'chat',
        stage: 'chat',
        route: expect.objectContaining({
          provider: 'provider-1',
          model: 'gpt-mock',
          temperature: 0.7,
        }),
      }),
      expect.objectContaining({
        onTextDelta: expect.any(Function),
        onThinkingDelta: expect.any(Function),
      }),
    )
    // The raw streaming turn itself uses stream(); the single execute() call
    // is the Ship-1 auto-title one-shot (untitled session, first ok finalize).
    expect(execute).toHaveBeenCalledTimes(1)
    const autoTitleReq = execute.mock.calls[0]![0]
    expect(autoTitleReq.tools).toBeUndefined()
    expect(autoTitleReq.messages[0]!.content).toContain('标题')
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.events.at(-1)?.detail).toMatchObject({
      model: 'gpt-mock',
      tokens: { prompt: 5, completion: 3 },
      cost: 0.012,
    })
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
  })

  // P5-4 T2: cost lands atomically into BOTH ChatMessage.cost AND
  // SessionEvent.detail.cost from the same stream-done value. P5-3
  // already wired this via finalizePendingAssistant — these tests
  // codify the invariant.
  it('append-message writes cost atomically to ChatMessage and SessionEvent (P5-4 T2)', async () => {
    const ref = await handlers.createScratch({})
    pipelineHost.buildAgentRuntime = vi.fn(() => ({
      execute: vi.fn(),
      stream: vi.fn(async (_req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks): Promise<AgentRuntimeResult> => {
        callbacks.onTextDelta?.('Hi')
        return {
          content: 'Hi',
          sessionId: 'mock-session-cost',
          tokens: { prompt: 5, completion: 1 },
          cost: 0.0042,
        }
      }),
    }))
    const result = await handlers.appendMessage({ sessionId: ref.id, text: 'hello' })
    // ChatMessage.cost populated on assistant message
    expect(result.assistantMsg.cost).toBe(0.0042)
    // SessionEvent.detail.cost populated atomically (same value, same spread)
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const llmEvent = session.events.find((e) => e.type === 'llm-call')
    expect(llmEvent?.detail?.cost).toBe(0.0042)
    // Atomic invariant: ChatMessage.cost === SessionEvent.detail.cost
    expect(result.assistantMsg.cost).toBe(llmEvent?.detail?.cost)
  })

  it('append-message leaves cost undefined when runtime returns no cost (P5-4 T2 — custom backend)', async () => {
    const ref = await handlers.createScratch({})
    pipelineHost.buildAgentRuntime = vi.fn(() => ({
      execute: vi.fn(),
      stream: vi.fn(async (_req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks): Promise<AgentRuntimeResult> => {
        callbacks.onTextDelta?.('Hi')
        return {
          content: 'Hi',
          sessionId: 'mock-session-nocost',
          tokens: { prompt: 5, completion: 1 },
          // intentionally no cost field
        }
      }),
    }))
    const result = await handlers.appendMessage({ sessionId: ref.id, text: 'hello' })
    expect(result.assistantMsg.cost).toBeUndefined()
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const llmEvent = session.events.find((e) => e.type === 'llm-call')
    // SessionEvent.detail.cost also undefined (not 0 sentinel)
    expect(llmEvent?.detail?.cost).toBeUndefined()
  })

  it('append-message persists metadata on user msg + falls back to session default when override provider not in list', async () => {
    const ref = await handlers.createScratch({})
    let capturedRouteProvider: string | null = null
    let capturedRouteModel: string | null = null
    const stream = vi.fn(async (
      req: AgentRuntimeRequest,
      callbacks: AgentRuntimeStreamCallbacks,
    ): Promise<AgentRuntimeResult> => {
      capturedRouteProvider = req.route.provider
      capturedRouteModel = req.route.model
      callbacks.onTextDelta?.('reply')
      return { content: 'reply', sessionId: 'session-mock', tokens: { prompt: 1, completion: 1 } }
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({
      execute: vi.fn(async (): Promise<AgentRuntimeResult> => ({
        content: 'unused',
        sessionId: 'session-mock',
      })),
      stream,
    }))

    const result = await handlers.appendMessage({
      sessionId: ref.id,
      text: 'try high effort',
      metadata: {
        modelOverride: 'openai::gpt-5',
        reasoningLevel: 'high',
      },
    })

    // user msg carries metadata for replay / UI / history
    expect(result.userMsg.metadata).toEqual({
      modelOverride: 'openai::gpt-5',
      reasoningLevel: 'high',
    })
    // assistant msg now carries respondedModel stamped by the handler
    expect(result.assistantMsg.metadata).toEqual({
      respondedModel: 'provider-1::gpt-mock',
    })
    // override 'openai' provider not in this test's store (only 'provider-1' is)
    // -> silent fallback to active session default route
    expect(capturedRouteProvider).toBe('provider-1')
    expect(capturedRouteModel).toBe('gpt-mock')
  })

  it('append-message routes through override when modelOverride references an enabled provider', async () => {
    const ref = await handlers.createScratch({})
    let capturedRouteProvider: string | null = null
    let capturedRouteModel: string | null = null
    const stream = vi.fn(async (
      req: AgentRuntimeRequest,
      callbacks: AgentRuntimeStreamCallbacks,
    ): Promise<AgentRuntimeResult> => {
      capturedRouteProvider = req.route.provider
      capturedRouteModel = req.route.model
      callbacks.onTextDelta?.('reply')
      return { content: 'reply', sessionId: 'session-mock', tokens: { prompt: 1, completion: 1 } }
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({
      execute: vi.fn(async (): Promise<AgentRuntimeResult> => ({
        content: 'unused',
        sessionId: 'session-mock',
      })),
      stream,
    }))
    // extend the provider store mock to advertise a second provider so resolver finds it
    providerStore.list = vi.fn(() => [
      { id: 'provider-1', defaultModel: 'gpt-mock', temperature: 0.7 },
      { id: 'openai', defaultModel: 'gpt-default', temperature: 0.5 },
    ])

    await handlers.appendMessage({
      sessionId: ref.id,
      text: 'override',
      metadata: {
        modelOverride: 'openai::gpt-5',
      },
    })

    expect(capturedRouteProvider).toBe('openai')
    expect(capturedRouteModel).toBe('gpt-5')
  })

  it('append-message passes prior session.messages as multi-turn LLM context', async () => {
    const ref = await handlers.createScratch({})
    // Pre-seed two prior user/assistant turns by appending directly to the store
    // (bypass handler so we can isolate "what does handler do with existing history")
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'first user',
      assistantText: 'first assistant',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'second user',
      assistantText: 'second assistant',
    })

    // Replace pipelineHost.buildAgentRuntime with a spy that captures stream().
    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildAgentRuntime = () => ({
      execute: async (): Promise<AgentRuntimeResult> => ({
        content: 'unused',
        sessionId: 'mock-session-1',
      }),
      stream: async (
        req: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ): Promise<AgentRuntimeResult> => {
        capturedMessages = [...req.messages]
        callbacks.onTextDelta?.('third assistant')
        return {
          content: 'third assistant',
          sessionId: 'mock-session-1',
          tokens: { prompt: 10, completion: 5 },
        }
      },
    })

    await handlers.appendMessage({ sessionId: ref.id, text: 'third user' })

    // Expect: 1 system + 2 prior user + 2 prior assistant + 1 new user = 6 messages
    expect(capturedMessages).not.toBeNull()
    expect(capturedMessages!.length).toBe(6)
    expect(capturedMessages![0]!.role).toBe('system')
    expect(capturedMessages![1]).toEqual({ role: 'user', content: 'first user' })
    expect(capturedMessages![2]).toEqual({ role: 'assistant', content: 'first assistant' })
    expect(capturedMessages![3]).toEqual({ role: 'user', content: 'second user' })
    expect(capturedMessages![4]).toEqual({ role: 'assistant', content: 'second assistant' })
    expect(capturedMessages![5]).toEqual({ role: 'user', content: 'third user' })
  })

  it('injects durable Oracle reports into append, retry, and edit-resend model history', async () => {
    const ref = await handlers.createScratch({})
    appendOracleReport(store, ref.id)

    const capturedTurns: Array<Array<{ role: string; content: string }>> = []
    pipelineHost.buildAgentRuntime = () => ({
      execute: async (): Promise<AgentRuntimeResult> => ({
        content: 'unused',
        sessionId: 'mock-session-1',
      }),
      stream: async (
        req: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ): Promise<AgentRuntimeResult> => {
        capturedTurns.push([...req.messages])
        callbacks.onTextDelta?.('follow-up reply')
        return {
          content: 'follow-up reply',
          sessionId: 'mock-session-1',
          tokens: { prompt: 10, completion: 5 },
        }
      },
    })

    await handlers.appendMessage({ sessionId: ref.id, text: '基于报告继续分析' })
    await handlers.regenerateLast({ sessionId: ref.id })
    const beforeEdit = store.read({ id: ref.id, scope: 'scratch' })!
    const followupUser = beforeEdit.messages.find((message) => message.content === '基于报告继续分析')!
    await handlers.editAndResend({
      sessionId: ref.id,
      messageId: followupUser.id,
      newContent: '基于报告重新分析',
    })

    expect(capturedTurns).toHaveLength(3)
    for (const messages of capturedTurns) {
      const reportContext = messages.find((message) =>
        message.role === 'assistant' && message.content.includes('<market_oracle_report>'))
      expect(reportContext?.content).toContain('无职转生同人需要更早兑现差异化卖点')
      expect(reportContext?.content).toContain('https://example.com/oracle-source')
      expect(reportContext?.content).not.toContain('RAW_ORACLE_NARRATIVE_MUST_NOT_LEAK')
    }
  })

  it('append-message caps history at last 20 user/assistant pairs', async () => {
    const ref = await handlers.createScratch({})
    // Pre-seed 25 turns
    for (let i = 0; i < 25; i++) {
      store.appendMessages({
        id: ref.id,
        scope: 'scratch',
        userText: `u${i}`,
        assistantText: `a${i}`,
      })
    }
    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildAgentRuntime = () => ({
      execute: async (): Promise<AgentRuntimeResult> => ({
        content: 'unused',
        sessionId: 'mock-session-1',
      }),
      stream: async (
        req: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ): Promise<AgentRuntimeResult> => {
        capturedMessages = [...req.messages]
        callbacks.onTextDelta?.('reply')
        return { content: 'reply', sessionId: 'mock-session-1', tokens: { prompt: 1, completion: 1 } }
      },
    })

    await handlers.appendMessage({ sessionId: ref.id, text: 'new' })

    // Expect: 1 system + last 20 user + last 20 assistant + 1 new user = 42
    expect(capturedMessages!.length).toBe(42)
    expect(capturedMessages![0]!.role).toBe('system')
    // First captured user/assistant pair should be u5/a5 (since we kept last 20 pairs of 25)
    expect(capturedMessages![1]).toEqual({ role: 'user', content: 'u5' })
    expect(capturedMessages![2]).toEqual({ role: 'assistant', content: 'a5' })
    expect(capturedMessages![capturedMessages!.length - 1]).toEqual({
      role: 'user',
      content: 'new',
    })
  })

  it('append-message errors if no active provider', async () => {
    providerStore.getActive = () => null
    const ref = await handlers.createScratch({})
    await expect(handlers.appendMessage({ sessionId: ref.id, text: 'hi' })).rejects.toThrow(
      /no active provider/i,
    )
  })

  it('append-message errors if session id not found', async () => {
    await expect(
      handlers.appendMessage({ sessionId: 'session-fake-000000', text: 'hi' }),
    ).rejects.toThrow(/not found/i)
  })

  it('rewind-to drops the target message, following messages, and linked events', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u1',
      assistantText: 'a1',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u2',
      assistantText: 'a2',
    })
    const before = store.read({ id: ref.id, scope: 'scratch' })!
    const targetId = before.messages[2]!.id
    broadcast.mockClear()

    const updated = await handlers.rewindTo({ sessionId: ref.id, messageId: targetId })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(updated.messageCount).toBe(2)
    expect(session.messages.map((m) => m.content)).toEqual(['u1', 'a1'])
    expect(session.messages.some((m) => m.id === targetId)).toBe(false)
    expect(session.events).toHaveLength(3)
    expect(session.events.map((e) => e.refMessageId)).toEqual([
      before.messages[0]!.id,
      before.messages[1]!.id,
      before.messages[1]!.id,
    ])
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id, ref: expect.objectContaining({ messageCount: 2 }) }),
    )
  })

  it('regenerate-last throws when no assistant message exists', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'user only',
      assistantText: 'remove me',
    })
    store.dropMessagesAfter({
      id: ref.id,
      scope: 'scratch',
      messageId: appended.assistantMsg.id,
      inclusive: true,
    })

    await expect(handlers.regenerateLast({ sessionId: ref.id })).rejects.toThrow(
      /No assistant message/,
    )
  })

  it('regenerate-last keeps the prior assistant as a version and broadcasts update', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u1',
      assistantText: 'a1',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u2',
      assistantText: 'stale assistant',
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => makeStreamingRuntime({
      streamEvents: [{ kind: 'text', delta: 'regenerated assistant' }],
      result: {
        content: 'regenerated assistant',
        sessionId: 'mock-session-stream',
        tokens: { prompt: 7, completion: 2 },
      },
    }))
    broadcast.mockClear()

    const result = await handlers.regenerateLast({ sessionId: ref.id })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(result.assistantMsg.content).toBe('regenerated assistant')
    expect(session.messages.map((m) => m.content)).toEqual([
      'u1',
      'a1',
      'u2',
      'stale assistant',
      'regenerated assistant',
    ])
    const versions = session.messages.filter((m) => m.versionGroupId)
    expect(versions).toHaveLength(2)
    expect(versions[0]!.versionGroupId).toBe(versions[1]!.versionGroupId)
    expect(versions.map((m) => m.versionIndex)).toEqual([0, 1])
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
  })

  it('regenerate-last first time creates a group with prior assistant as v0 and new as v1', async () => {
    const ref = await handlers.createScratch({})
    await handlers.appendMessage({ sessionId: ref.id, text: 'user input' })
    const sessionBefore = await handlers.read({ id: ref.id })
    const oldAssistant = sessionBefore.messages.find((m) => m.role === 'assistant')!
    expect(oldAssistant.versionGroupId).toBeUndefined()

    pipelineHost.buildAgentRuntime = () => makeStreamingRuntime({
      streamEvents: [{ kind: 'text', delta: 'regenerated reply' }],
      result: {
        content: 'regenerated reply',
        sessionId: 'mock-session-stream',
        tokens: { prompt: 5, completion: 5 },
      },
    })

    await handlers.regenerateLast({ sessionId: ref.id })
    const sessionAfter = await handlers.read({ id: ref.id })
    const assistants = sessionAfter.messages.filter((m) => m.role === 'assistant')
    expect(assistants.length).toBe(2)
    expect(assistants[0]!.versionGroupId).toBeDefined()
    expect(assistants[0]!.versionGroupId).toBe(assistants[1]!.versionGroupId)
    expect(assistants[0]!.versionIndex).toBe(0)
    expect(assistants[1]!.versionIndex).toBe(1)
    expect(sessionAfter.activeVersionByGroup?.[assistants[0]!.versionGroupId!]).toBe(1)
  })

  it('set-active-version IPC mutates active and broadcasts session-updated', async () => {
    const ref = await handlers.createScratch({})
    await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })
    pipelineHost.buildAgentRuntime = () => makeStreamingRuntime({
      streamEvents: [{ kind: 'text', delta: 'regen' }],
      result: {
        content: 'regen',
        sessionId: 'mock-session-stream',
        tokens: { prompt: 3, completion: 3 },
      },
    })
    await handlers.regenerateLast({ sessionId: ref.id })
    const session = await handlers.read({ id: ref.id })
    const grp = session.messages.find((m) => m.versionGroupId)!.versionGroupId!

    broadcast.mockClear()
    await handlers.setActiveVersion({ sessionId: ref.id, versionGroupId: grp, versionIndex: 0 })
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
    const updated = await handlers.read({ id: ref.id })
    expect(updated.activeVersionByGroup?.[grp]).toBe(0)
  })

  it('appendMessage and regenerate-last use ACTIVE version content for multi-turn LLM context', async () => {
    const ref = await handlers.createScratch({})
    await handlers.appendMessage({ sessionId: ref.id, text: 'first user' })
    pipelineHost.buildAgentRuntime = () => makeStreamingRuntime({
      streamEvents: [{ kind: 'text', delta: 'second-assistant-v2' }],
      result: {
        content: 'second-assistant-v2',
        sessionId: 'mock-session-stream',
        tokens: { prompt: 1, completion: 1 },
      },
    })
    await handlers.regenerateLast({ sessionId: ref.id })
    const session1 = await handlers.read({ id: ref.id })
    const grp = session1.messages.find((m) => m.versionGroupId)!.versionGroupId!
    await handlers.setActiveVersion({ sessionId: ref.id, versionGroupId: grp, versionIndex: 0 })

    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildAgentRuntime = () => ({
      execute: async (): Promise<AgentRuntimeResult> => ({
        content: 'unused',
        sessionId: 'mock-session-1',
      }),
      stream: async (
        req: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ): Promise<AgentRuntimeResult> => {
        capturedMessages = [...req.messages]
        callbacks.onTextDelta?.('third')
        return { content: 'third', sessionId: 'mock-session-1', tokens: { prompt: 1, completion: 1 } }
      },
    })
    await handlers.appendMessage({ sessionId: ref.id, text: 'second user' })

    expect(capturedMessages).not.toBeNull()
    const assistantInLlm = capturedMessages!.find((m) => m.role === 'assistant')
    expect(assistantInLlm).toBeDefined()
    expect(assistantInLlm!.content).not.toBe('second-assistant-v2')
  })

  it('edit-and-resend excludes the dropped assistant from LLM history (no continuation leak)', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'original',
      assistantText: 'DROPPED assistant — must NOT leak into resend history',
    })

    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildAgentRuntime = () => ({
      execute: async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
        throw new Error(`execute() unused in streaming test with ${req.messages.length} messages`)
      },
      stream: async (
        req: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ): Promise<AgentRuntimeResult> => {
        capturedMessages = [...req.messages]
        callbacks.onTextDelta?.('new reply')
        return { content: 'new reply', sessionId: 'mock-session-stream', tokens: { prompt: 1, completion: 1 } }
      },
    })

    await handlers.editAndResend({
      sessionId: ref.id,
      messageId: appended.userMsg.id,
      newContent: 'edited',
    })

    expect(capturedMessages).not.toBeNull()
    const roles = capturedMessages!.map((m) => m.role)
    expect(roles).toEqual(['system', 'user'])
    expect(capturedMessages![1]!.content).toBe('edited')
    expect(capturedMessages!.some((m) => m.content.includes('DROPPED assistant'))).toBe(false)
  })

  it('regenerate-last excludes the prior assistant from LLM history (no continuation leak)', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'Hello?',
      assistantText: 'PRIOR assistant — should NOT leak into retry history',
    })

    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildAgentRuntime = () => ({
      execute: async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
        throw new Error(`execute() unused in streaming test with ${req.messages.length} messages`)
      },
      stream: async (
        req: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ): Promise<AgentRuntimeResult> => {
        capturedMessages = [...req.messages]
        callbacks.onTextDelta?.('fresh retry')
        return { content: 'fresh retry', sessionId: 'mock-session-stream', tokens: { prompt: 1, completion: 1 } }
      },
    })

    await handlers.regenerateLast({ sessionId: ref.id })

    expect(capturedMessages).not.toBeNull()
    // System + user only — the prior assistant must not be in the prompt.
    const roles = capturedMessages!.map((m) => m.role)
    expect(roles).toEqual(['system', 'user'])
    expect(capturedMessages!.some((m) => m.content.includes('PRIOR assistant'))).toBe(false)
  })

  it('edit-and-resend updates user content, drops the prior assistant, and appends a new assistant', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'old user',
      assistantText: 'old assistant',
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => makeStreamingRuntime({
      streamEvents: [{ kind: 'text', delta: 'new assistant' }],
      result: {
        content: 'new assistant',
        sessionId: 'mock-session-stream',
        tokens: { prompt: 6, completion: 3 },
      },
    }))

    const result = await handlers.editAndResend({
      sessionId: ref.id,
      messageId: appended.userMsg.id,
      newContent: 'edited user',
    })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(result.editedMsg.content).toBe('edited user')
    expect(result.assistantMsg.content).toBe('new assistant')
    expect(session.messages.map((m) => m.content)).toEqual(['edited user', 'new assistant'])
  })

  it('edit-and-resend throws when targeting an assistant message', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'user',
      assistantText: 'assistant',
    })

    await expect(
      handlers.editAndResend({
        sessionId: ref.id,
        messageId: appended.assistantMsg.id,
        newContent: 'edited assistant',
      }),
    ).rejects.toThrow(/user message/i)
  })

  it('edit-and-resend throws when no active provider is configured', async () => {
    const ref = await handlers.createScratch({})
    const appended = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'user',
      assistantText: 'assistant',
    })
    providerStore.getActive = () => null

    await expect(
      handlers.editAndResend({
        sessionId: ref.id,
        messageId: appended.userMsg.id,
        newContent: 'edited user',
      }),
    ).rejects.toThrow(/No active provider configured/)
  })

  describe('session:regenerate-last (streaming)', () => {
    it('writes assistant pending placeholder, streams, and finalizes with versionGroupId preserved', async () => {
      const ref = await handlers.createScratch({ title: 't' })
      store.appendMessages({
        id: ref.id,
        scope: 'scratch',
        userText: 'q',
        assistantText: 'old-answer',
      })
      const runtime = makeStreamingRuntime({
        streamEvents: [{ kind: 'text', delta: 'new-answer' }],
        result: {
          content: 'new-answer',
          sessionId: 'mock-session-stream',
          tokens: { prompt: 1, completion: 1 },
        },
      })
      pipelineHost.buildAgentRuntime = vi.fn(() => runtime)
      broadcast.mockClear()

      await handlers.regenerateLast({ sessionId: ref.id })

      const after = store.read({ id: ref.id, scope: 'scratch' })!
      expect(after.messages).toHaveLength(3)
      expect(after.messages[2]).toMatchObject({
        role: 'assistant',
        content: 'new-answer',
        pending: false,
      })
      expect(after.messages[1]!.versionGroupId).toBe(after.messages[2]!.versionGroupId)
      expect(after.messages[2]!.versionIndex).toBe(1)
      expect(runtime.stream).toHaveBeenCalled()
      expect(runtime.execute).not.toHaveBeenCalled()
      expect(broadcast.mock.calls.some((c) => c[0] === 'event:chat-streaming')).toBe(true)
      expect(broadcast.mock.calls.some((c) => c[0] === 'event:chat-streaming-done')).toBe(true)
    })
  })

  describe('session:edit-and-resend (streaming)', () => {
    it('truncates trailing, updates user metadata, writes pending assistant, and streams new response', async () => {
      const ref = await handlers.createScratch({ title: 't' })
      const appended = store.appendMessages({
        id: ref.id,
        scope: 'scratch',
        userText: 'q1',
        assistantText: 'a1',
      })
      const runtime = makeStreamingRuntime({
        streamEvents: [{ kind: 'text', delta: 'edited-answer' }],
        result: {
          content: 'edited-answer',
          sessionId: 'mock-session-stream',
          tokens: { prompt: 1, completion: 1 },
        },
      })
      pipelineHost.buildAgentRuntime = vi.fn(() => runtime)
      broadcast.mockClear()

      await handlers.editAndResend({
        sessionId: ref.id,
        messageId: appended.userMsg.id,
        newContent: 'q1-edited',
        metadata: { modelOverride: 'provider-1::gpt-mock' },
      })

      const after = store.read({ id: ref.id, scope: 'scratch' })!
      expect(after.messages).toHaveLength(2)
      expect(after.messages[0]).toMatchObject({
        role: 'user',
        content: 'q1-edited',
        metadata: { modelOverride: 'provider-1::gpt-mock' },
      })
      expect(after.messages[1]).toMatchObject({
        role: 'assistant',
        content: 'edited-answer',
        pending: false,
      })
      expect(runtime.stream).toHaveBeenCalled()
      expect(runtime.execute).not.toHaveBeenCalled()
      expect(broadcast.mock.calls.some((c) => c[0] === 'event:chat-streaming')).toBe(true)
      expect(broadcast.mock.calls.some((c) => c[0] === 'event:chat-streaming-done')).toBe(true)
    })
  })

  it('rename updates title and broadcasts session-updated', async () => {
    const ref = await handlers.createScratch({})
    broadcast.mockClear()
    const updated = await handlers.rename({ id: ref.id, title: 'renamed' })
    expect(updated.title).toBe('renamed')
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
  })

  it('delete removes session and broadcasts session-deleted', async () => {
    const ref = await handlers.createScratch({})
    broadcast.mockClear()
    await handlers.delete({ id: ref.id })
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-deleted',
      expect.objectContaining({ id: ref.id, scope: 'scratch', bookId: null }),
    )
    expect(await handlers.listScratch()).toEqual([])
  })

  describe('runStreamingChatTurn (via session:append-message)', () => {
    it('writes pending bubble immediately, emits chat-streaming deltas, finalizes on OK', async () => {
      const ref = await handlers.createScratch({ title: 't' })
      pipelineHost.buildAgentRuntime = vi.fn(() => makeStreamingRuntime({
        streamEvents: [
          { kind: 'text', delta: 'Hello' },
          { kind: 'text', delta: ' world' },
        ],
        result: {
          content: 'Hello world',
          sessionId: 'mock-session-stream',
          tokens: { prompt: 1, completion: 2 },
        },
      }))
      broadcast.mockClear()

      await handlers.appendMessage({ sessionId: ref.id, text: 'hi', metadata: {} })

      const events = broadcast.mock.calls.map((c) => c[0])
      expect(events.filter((e) => e === 'event:chat-streaming').length).toBe(2)
      expect(events).toContain('event:chat-streaming-done')
      expect(events[0]).toBe('event:session-updated')
      expect(events.at(-1)).toBe('event:session-updated')

      const final = store.read({ id: ref.id, scope: 'scratch' })!
      const assistantMsg = final.messages[1]!
      expect(assistantMsg.pending).toBe(false)
      expect(assistantMsg.content).toBe('Hello world')
    })

    it('emits chat-streaming with kind=text and kind=thinking', async () => {
      const ref = await handlers.createScratch({ title: 't' })
      pipelineHost.buildAgentRuntime = vi.fn(() => makeStreamingRuntime({
        streamEvents: [
          { kind: 'thinking', delta: 'thinking...' },
          { kind: 'text', delta: 'answer' },
        ],
        result: {
          content: 'answer',
          sessionId: 'mock-session-stream',
          tokens: { prompt: 1, completion: 2 },
        },
      }))
      broadcast.mockClear()

      await handlers.appendMessage({ sessionId: ref.id, text: 'q' })

      const streamingPayloads = broadcast.mock.calls
        .filter((c) => c[0] === 'event:chat-streaming')
        .map((c) => c[1])
      expect(streamingPayloads).toEqual([
        expect.objectContaining({ sessionId: ref.id, kind: 'thinking', delta: 'thinking...' }),
        expect.objectContaining({ sessionId: ref.id, kind: 'text', delta: 'answer' }),
      ])
    })

    it('finalizes with error outcome when runtime.stream throws', async () => {
      const ref = await handlers.createScratch({ title: 't' })
      pipelineHost.buildAgentRuntime = vi.fn(() => makeStreamingRuntime({
        error: new Error('LLM down'),
      }))
      broadcast.mockClear()

      await handlers.appendMessage({ sessionId: ref.id, text: 'q' })

      const final = store.read({ id: ref.id, scope: 'scratch' })!
      const msg = final.messages[1]!
      expect(msg.pending).toBe(false)
      expect(msg.error).toBe('LLM down')

      const done = broadcast.mock.calls.find((c) => c[0] === 'event:chat-streaming-done')
      expect(done?.[1]).toMatchObject({ ok: false, error: 'LLM down' })
    })

    it('Ship 5: onAttemptRollback truncates the trailing thinking run, persists, and broadcasts the rollback', async () => {
      const ref = await handlers.createScratch({ title: 't' })
      pipelineHost.buildAgentRuntime = vi.fn(() => ({
        execute: vi.fn(),
        stream: vi.fn(async (
          _req: AgentRuntimeRequest,
          callbacks: AgentRuntimeStreamCallbacks,
        ): Promise<AgentRuntimeResult> => {
          // Simulates pi-runner's Ship-5 layer-1 flow: a thinking-only attempt
          // dies mid-body (terminated), its thinking is rolled back, and the
          // retried attempt streams to completion.
          callbacks.onThinkingDelta?.('failed attempt thinking')
          callbacks.onAttemptRollback?.({
            attempt: 1,
            reason: 'PiAiProviderError: terminated',
          })
          callbacks.onThinkingDelta?.('recovered thinking')
          callbacks.onTextDelta?.('final answer')
          return {
            content: 'final answer',
            sessionId: 'mock-session-stream',
            tokens: { prompt: 1, completion: 2 },
          }
        }),
      }))
      const patchSpy = vi.spyOn(store, 'patchPendingAssistantSegments')
      broadcast.mockClear()

      await handlers.appendMessage({ sessionId: ref.id, text: 'hi', metadata: {} })

      // Mid-flight: the rollback persisted the truncated (empty) segments.
      expect(patchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ assistantMsgId: expect.any(String), segments: [] }),
      )
      // Renderer gets the rollback signal for the same message buffer.
      const rollbackEvents = broadcast.mock.calls
        .filter((c) => c[0] === 'event:chat-streaming-rollback')
      expect(rollbackEvents).toHaveLength(1)
      expect(rollbackEvents[0]?.[1]).toMatchObject({ sessionId: ref.id })

      // Final transcript carries ONLY the successful attempt's thinking.
      const final = store.read({ id: ref.id, scope: 'scratch' })!
      const msg = final.messages[1]!
      expect(msg.pending).toBe(false)
      expect(
        (msg.segments ?? [])
          .filter((s) => s.kind === 'thinking')
          .map((s) => s.text),
      ).toEqual(['recovered thinking'])
      expect(msg.content).toBe('final answer')
    })
  })

  describe('session:stop-chat', () => {
    it('returns ok:false reason:no-active-stream when no stream is in flight', async () => {
      const ref = await handlers.createScratch({ title: 't' })
      wireIpcHandlers()

      const stopChat = getIpcHandler('session:stop-chat')
      const result = await stopChat({}, { sessionId: ref.id })

      expect(result).toEqual({ ok: false, reason: 'no-active-stream' })
    })

    it('aborts in-flight stream; assistant message finalizes with aborted=true', async () => {
      const ref = await handlers.createScratch({ title: 't' })
      const runtime = makeStreamingRuntime({
        streamEvents: [
          { kind: 'text', delta: 'partial' },
          { kind: 'text', delta: 'unreached' },
        ],
        result: {
          content: 'partial unreached',
          sessionId: 'mock-session-stream',
          tokens: { prompt: 1, completion: 2 },
        },
        abortAfterEventCount: 1,
      })
      pipelineHost.buildAgentRuntime = vi.fn(() => runtime)
      wireIpcHandlers()
      const appendMessage = getIpcHandler('session:append-message')
      const stopChat = getIpcHandler('session:stop-chat')
      const stopResults: Array<Promise<unknown>> = []
      broadcast.mockClear()
      broadcast.mockImplementation((channel: string) => {
        if (channel === 'event:chat-streaming' && stopResults.length === 0) {
          stopResults.push(Promise.resolve(stopChat({}, { sessionId: ref.id })))
        }
      })

      const appendPromise = appendMessage({}, { sessionId: ref.id, text: 'q' })
      await appendPromise
      const stopResult = await stopResults[0]

      expect(stopResult).toEqual({ ok: true })

      const final = store.read({ id: ref.id, scope: 'scratch' })!
      const assistantMsg = final.messages[1]!
      expect(assistantMsg.aborted).toBe(true)
      expect(assistantMsg.content).toBe('partial')

      const streamingPayloads = broadcast.mock.calls
        .filter((c) => c[0] === 'event:chat-streaming')
        .map((c) => c[1])
      expect(streamingPayloads).toEqual([
        expect.objectContaining({ sessionId: ref.id, kind: 'text', delta: 'partial' }),
      ])

      const done = broadcast.mock.calls.find((c) => c[0] === 'event:chat-streaming-done')
      expect(done?.[1]).toMatchObject({ ok: false, error: 'aborted' })
    })
  })
})

describe('dispatchStandalone planner wiring (C3 v2)', () => {
  let tmp: string
  let store: SessionStore
  let bus: EventBus
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let providerStore: {
    getActive: () => { id: string; defaultModel: string; temperature: number } | null
    list?: () => Array<{ id: string; defaultModel: string; temperature: number }>
  }
  let pipelineHost: { buildAgentRuntime: (bus: EventBus) => AgentRuntime }
  let broadcast: ReturnType<typeof vi.fn>
  let handlers: SessionHandlers

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-foundation-handler-test-'))
    store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    bus = new EventBus()
    bookManager = { getCurrent: () => null }
    providerStore = {
      getActive: () => ({ id: 'provider-1', defaultModel: 'gpt-mock', temperature: 0.7 }),
    }
    pipelineHost = { buildAgentRuntime: () => makeMockRuntime() }
    broadcast = vi.fn()
    handlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('forwards summary.chapterWordCount as planner input.wordBudget (non-3000 reaches planner)', async () => {
    const planSpy = vi.fn().mockResolvedValue({
      body: '## 当前任务\n推进。',
      frontmatter: {
        chapter: 5,
        goal: 'g',
        isGoldenOpening: false,
        threadRefs: [],
        wordBudget: 2500,
      },
      rawResponse: 'raw',
    })
    const bookManager = {
      getCurrent: () => ({
        summary: { path: '/tmp/book', bookId: 'b1', chapterWordCount: 2500 },
        codexStore: { list: () => [] },
        pipeline: {
          runtimeState: () => ({
            ...emptyRuntimeState(),
            worldClock: { currentChapter: 0 },
            stagedOutlines: [],
          }),
          applyStagedOutlineDelta: vi.fn((delta) => delta),
          dispatchStandalone: planSpy,
        },
      }),
    }

    const result = await dispatchStandalone(
      bookManager as never,
      'planner',
      { chapterRange: '5' },
      'session-id',
    )

    expect(result.ok).toBe(true)
    expect(planSpy).toHaveBeenCalledTimes(1)
    const dispatchArg = planSpy.mock.calls[0]?.[0] as
      | { agent: string; input: { wordBudget?: number } }
      | undefined
    expect(dispatchArg?.agent).toBe('planner')
    expect(dispatchArg?.input.wordBudget).toBe(2500)
  })

  it('uses outline summaries for codex-seeded standalone planner dispatch', async () => {
    const planSpy = vi.fn().mockResolvedValue({
      body: '## 当前任务\n推进。',
      frontmatter: {
        chapter: 5,
        goal: 'g',
        isGoldenOpening: false,
        threadRefs: [],
      },
      rawResponse: 'raw',
    })
    const setOutlineDocument = vi.fn()
    const state = emptyRuntimeState()
    state.worldClock.currentChapter = 4
    state.summaries = [plannerSummary(4, 'Legacy 4', 'legacy stale event')]
    const outlineDoc = plannerOutlineDoc(plannerSummary(4, 'Outline 4', 'outline canonical event'))
    const bookManager = {
      getCurrent: () => ({
        summary: { path: '/tmp/book', bookId: 'b1', chapterWordCount: 2500 },
        codexStore: { list: () => [plannerCodexEntry()] },
        pipeline: {
          runtimeState: () => state,
          applyStagedOutlineDelta: vi.fn((delta) => delta),
          setOutlineDocument,
          dispatchStandalone: planSpy,
        },
      }),
    }
    const outlineHandlers = {
      load: vi.fn(async () => outlineDoc),
      getLoadedDoc: vi.fn(() => outlineDoc),
      persistBridgeUpdate: vi.fn(async (_bookId: string, _doc: OutlineDocument) => {}),
    }

    const result = await dispatchStandalone(
      bookManager as never,
      'planner',
      { chapterRange: '5' },
      'session-id',
      undefined,
      undefined,
      outlineHandlers,
    )

    expect(result.ok).toBe(true)
    expect(setOutlineDocument).toHaveBeenCalledTimes(2)
    expect(setOutlineDocument).toHaveBeenNthCalledWith(1, outlineDoc)
    const dispatchArg = planSpy.mock.calls[0]?.[0] as
      | { input: { recentSummaries?: string } }
      | undefined
    expect(dispatchArg?.input.recentSummaries).toContain('第4章：outline canonical event')
    expect(dispatchArg?.input.recentSummaries).not.toContain('legacy stale event')
    expect(outlineHandlers.persistBridgeUpdate).toHaveBeenCalledTimes(1)
    const persisted = outlineHandlers.persistBridgeUpdate.mock.calls[0]?.[1]
    const chapter = Object.values(persisted!.nodes).find((node) => node.pipelineChapter === 5)
    expect(chapter).toMatchObject({ title: '第5章', contentStatus: 'planned' })
    const activePlan = chapter?.activePlanId ? persisted!.plans[chapter.activePlanId] : undefined
    expect(activePlan).toMatchObject({
      source: 'planner',
      status: 'approved',
      goal: 'g',
      memo: '## 当前任务\n推进。',
    })
    expect(activePlan?.derivedFromNodeVersion).toBe(chapter?.version)
  })

  it('real Pipeline keeps outline summary after enrich strips caller recentSummaries', async () => {
    const bookRoot = mkdtempSync(join(tmpdir(), 'muses-session-outline-wire-'))
    try {
      const store = CodexStore.load(bookRoot)
      const {
        version: _v,
        createdAt: _c,
        updatedAt: _u,
        ...charInput
      } = plannerCodexEntry()
      store.create(charInput)

      const bus = new EventBus()
      const router = new Router({
        schemaVersion: 2,
        agents: {},
        defaults: { provider: 'mock', model: 'mock-model', temperature: 0.7 },
        allowStyleClassMixing: false,
      })
      const registry = new AgentRegistry()
      const plannerCalls: unknown[] = []
      registry.register({
        name: 'planner',
        invoke: async (input: unknown) => {
          plannerCalls.push(input)
          return {
            body: '## 当前任务\n推进。',
            frontmatter: {
              chapter: 5,
              goal: 'g',
              isGoldenOpening: false,
              threadRefs: [],
            },
            rawResponse: 'raw',
          }
        },
      })
      const state = emptyRuntimeState()
      state.worldClock.currentChapter = 4
      state.summaries = [plannerSummary(4, 'Legacy 4', 'legacy stale event')]
      const pipe = new Pipeline({
        bus,
        router,
        registry,
        runtime: new MockAgentRuntime(),
        snapshotStore: new InMemorySnapshotStore(),
        bookId: 'b1',
        initialState: state,
        codexStore: store,
      })
      const outlineDoc = plannerOutlineDoc(plannerSummary(4, 'Outline 4', 'outline canonical event'))
      const bookManager = {
        getCurrent: () => ({
          summary: { path: bookRoot, bookId: 'b1', chapterWordCount: 2500 },
          codexStore: store,
          pipeline: pipe,
        }),
      }
      const outlineHandlers = {
        load: vi.fn(async () => outlineDoc),
        getLoadedDoc: vi.fn(() => outlineDoc),
        persistBridgeUpdate: vi.fn(async () => {}),
      }

      const result = await dispatchStandalone(
        bookManager as never,
        'planner',
        { chapterRange: '5' },
        'session-id',
        undefined,
        undefined,
        outlineHandlers,
      )

      expect(result.ok).toBe(true)
      expect(plannerCalls).toHaveLength(1)
      const captured = plannerCalls[0] as { recentSummaries?: string }
      expect(captured.recentSummaries).toContain('第4章：outline canonical event')
      expect(captured.recentSummaries).not.toContain('legacy stale event')
    } finally {
      rmSync(bookRoot, { recursive: true, force: true })
    }
  })

  it('omits wordBudget when summary.chapterWordCount is missing or invalid', async () => {
    const planSpy = vi.fn().mockResolvedValue({
      body: '## 当前任务\n推进。',
      frontmatter: {
        chapter: 5,
        goal: 'g',
        isGoldenOpening: false,
        threadRefs: [],
        wordBudget: 3000,
      },
      rawResponse: 'raw',
    })
    const bookManager = {
      getCurrent: () => ({
        summary: { path: '/tmp/book', bookId: 'b1' },
        codexStore: { list: () => [] },
        pipeline: {
          runtimeState: () => ({
            ...emptyRuntimeState(),
            worldClock: { currentChapter: 0 },
            stagedOutlines: [],
          }),
          applyStagedOutlineDelta: vi.fn((delta) => delta),
          dispatchStandalone: planSpy,
        },
      }),
    }

    const result = await dispatchStandalone(
      bookManager as never,
      'planner',
      { chapterRange: '5' },
      'session-id',
    )

    expect(result.ok).toBe(true)
    const dispatchArg = planSpy.mock.calls[0]?.[0] as
      | { input: { wordBudget?: number } }
      | undefined
    expect(dispatchArg?.input.wordBudget).toBeUndefined()
  })

  it('fails loud before the chapter loop when CodexStore is missing', async () => {
    const planSpy = vi.fn().mockResolvedValue({
      body: '## 当前任务\n推进。',
      frontmatter: {
        chapter: 5,
        goal: 'g',
        isGoldenOpening: false,
        threadRefs: [],
      },
      rawResponse: 'raw',
    })
    const bookManager = {
      getCurrent: () => ({
        summary: { path: '/tmp/book', bookId: 'b1', chapterWordCount: 2500 },
        pipeline: {
          runtimeState: () => emptyRuntimeState(),
          applyStagedOutlineDelta: vi.fn((delta) => delta),
          dispatchStandalone: planSpy,
        },
      }),
    }

    const result = await dispatchStandalone(
      bookManager as never,
      'planner',
      { chapterRange: '5-6' },
      'session-id',
    )

    expect(result).toEqual({ ok: false, error: 'plan requires CodexStore' })
    expect(planSpy).not.toHaveBeenCalled()
  })

  it('pins one BookView: alternating getCurrent A→B cannot cross-feed plan', async () => {
    const planSpyA = vi.fn().mockResolvedValue({
      body: '## 当前任务\n推进。',
      frontmatter: {
        chapter: 5,
        goal: 'goal-a',
        isGoldenOpening: false,
        threadRefs: [],
        wordBudget: 2500,
      },
      rawResponse: 'raw-a',
    })
    const planSpyB = vi.fn().mockResolvedValue({
      body: '## 当前任务\n串书。',
      frontmatter: {
        chapter: 5,
        goal: 'goal-b',
        isGoldenOpening: false,
        threadRefs: [],
        wordBudget: 9999,
      },
      rawResponse: 'raw-b',
    })
    const listA = vi.fn(() => [plannerCodexEntry()])
    const listB = vi.fn(() => [] as CodexEntry[])
    const applyA = vi.fn((delta: unknown) => delta)
    const applyB = vi.fn((delta: unknown) => delta)
    const bookA = {
      summary: { path: '/tmp/book-a', bookId: 'book-a', chapterWordCount: 2500 },
      codexStore: { list: listA },
      pipeline: {
        runtimeState: () => ({
          ...emptyRuntimeState(),
          worldClock: { currentChapter: 0 },
          stagedOutlines: [],
        }),
        applyStagedOutlineDelta: applyA,
        dispatchStandalone: planSpyA,
      },
    }
    const bookB = {
      summary: { path: '/tmp/book-b', bookId: 'book-b', chapterWordCount: 9999 },
      codexStore: { list: listB },
      pipeline: {
        runtimeState: () => emptyRuntimeState(),
        applyStagedOutlineDelta: applyB,
        dispatchStandalone: planSpyB,
      },
    }
    let focusCalls = 0
    const getCurrent = vi.fn(() => {
      focusCalls += 1
      return focusCalls === 1 ? bookA : bookB
    })
    const outlineDoc = plannerOutlineDoc(plannerSummary(4, 'Outline A', 'a-event'))
    const outlineHandlers = {
      load: vi.fn(async () => outlineDoc),
      getLoadedDoc: vi.fn(() => outlineDoc),
      persistBridgeUpdate: vi.fn(async () => {}),
    }

    const result = await dispatchStandalone(
      { getCurrent } as never,
      'planner',
      { chapterRange: '5' },
      'session-id',
      undefined,
      undefined,
      outlineHandlers,
    )

    expect(result.ok).toBe(true)
    expect(getCurrent).toHaveBeenCalledTimes(1)
    expect(planSpyA).toHaveBeenCalledTimes(1)
    expect(planSpyB).not.toHaveBeenCalled()
    expect(listA).toHaveBeenCalled()
    expect(listB).not.toHaveBeenCalled()
    expect(applyB).not.toHaveBeenCalled()
    expect(outlineHandlers.getLoadedDoc).toHaveBeenCalledWith('book-a')
    const dispatchArg = planSpyA.mock.calls[0]?.[0] as
      | { input: { wordBudget?: number } }
      | undefined
    expect(dispatchArg?.input.wordBudget).toBe(2500)
  })

  it('persists /grill Ask, restores it through a new handler instance, and rejects duplicate answers', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '我想写一个挑战神权秩序的故事',
      assistantText: '可以先确定核心机制。',
    })
    const results: AgentRuntimeResult[] = [
      {
        content: '',
        sessionId: 'grill-first',
        tokens: { prompt: 100, completion: 20 },
        toolCalls: [{
          type: 'toolCall',
          id: 'ask-1',
          name: 'ask_user_question',
          arguments: {
            mode: 'new',
            questionId: 'premise-1',
            anchorKey: 'premise_hook',
            question: '哪一种前提最能支撑长线？',
            progress: { current: 1, total: 8, label: '前提钩子' },
            options: [
              {
                id: 'a',
                slotId: 'slot-1',
                label: '注销神籍',
                description: '找到神的真名',
                consequence: '每次调查失去一段关系',
              },
              {
                id: 'b',
                slotId: 'slot-2',
                label: '反向供奉',
                description: '让神依赖人类',
                consequence: '主角逐渐成为新神',
              },
              {
                id: 'c',
                slotId: 'slot-3',
                label: '神权审计',
                description: '证明神迹是债务',
                consequence: '真相会瓦解城市秩序',
              },
            ],
          },
        }],
      },
      {
        content: '',
        sessionId: 'grill-second',
        tokens: { prompt: 40, completion: 8 },
        toolCalls: [{
          type: 'toolCall',
          id: 'ask-2',
          name: 'ask_user_question',
          arguments: {
            mode: 'new',
            questionId: 'protagonist-1',
            anchorKey: 'protagonist_core',
            question: '谁最适合承担这个前提？',
            options: [
              { id: 'p1', label: '档案员', description: '负责注销失控神明', consequence: '工作越成功越接近异端' },
              { id: 'p2', label: '祭司', description: '负责维持供奉秩序', consequence: '必须亲手瓦解信仰' },
              { id: 'p3', label: '债务人', description: '继承神迹债务', consequence: '每次胜利都扩大追缴范围' },
            ],
          },
        }],
      },
      {
        content: '',
        sessionId: 'grill-comment-resolution',
        tokens: { prompt: 60, completion: 16 },
        toolCalls: [{
          type: 'toolCall',
          id: 'brief-comment-resolution-1',
          name: 'resolve_foundation_comments_v3',
          arguments: makeFoundationCommentResolutionsV3Arguments([
            {
              commentId: 'anchor:premise_hook',
              commentHash: foundationContentHash('代价能持续升级'),
              status: 'self_contained',
              interpretation: '作者要求代价具备持续升级能力。',
              canonicalSupplement: '代价必须能够随连载持续升级。',
              evidenceRefs: [],
            },
          ]),
        }],
      },
      {
        content: '',
        sessionId: 'grill-brief',
        tokens: { prompt: 60, completion: 16 },
        toolCalls: [{
          type: 'toolCall',
          id: 'brief-1',
          name: 'submit_foundation_brief_v3',
          arguments: makeFoundationBriefV3Arguments({
            projectDefinition: '主角以注销神籍撬动既有秩序。',
          }),
        }],
      },
    ]
    const stream = vi.fn(async (): Promise<AgentRuntimeResult> => results.shift()!)
    pipelineHost.buildAgentRuntime = () => ({
      execute: vi.fn(),
      stream,
    })

    const started = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'start' },
    })
    expect(started.messages.some((message) => message.content === '/grill')).toBe(false)
    expect(started.foundationInterview?.sourceSnapshot).toContain('挑战神权秩序')
    const current = started.foundationInterview?.currentQuestion
    expect(current).toMatchObject({ questionId: 'premise-1', revision: 1 })
    const askMessage = started.messages.find((message) => message.id === current?.messageId)!
    const ask = askMessage.segments?.find((segment) => segment.kind === 'askQuestion')
    expect(ask).toMatchObject({ state: 'waiting', questionId: 'premise-1' })

    const restoredStore = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const restoredHandlers = new SessionHandlers({
      store: restoredStore,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
    const answered = await restoredHandlers.answerQuestion({
      sessionId: ref.id,
      messageId: askMessage.id,
      questionId: 'premise-1',
      revision: 1,
      response: { kind: 'option', optionId: 'a', note: '代价能持续升级' },
    })
    expect(answered.foundationInterview?.anchors.premise_hook).toMatchObject({
      status: 'answered',
      reason: '代价能持续升级',
    })
    expect(answered.foundationInterview?.status).toBe('active')
    expect(answered.foundationInterview?.currentQuestion?.questionId).toBe('protagonist-1')
    expect(answered.foundationInterview?.usage.calls).toBe(2)

    const briefed = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })
    expect(briefed.foundationInterview).toMatchObject({
      status: 'ready',
      interactionMode: {
        kind: 'brief_review',
        pendingAnchorKeys: [],
      },
      briefDraft: {
        version: 3,
        synthesis: {
          projectDefinition: {
            text: '主角以注销神籍撬动既有秩序。',
          },
        },
      },
      usage: { calls: 4 },
    })
    expect(briefed.foundationInterview?.currentQuestion).toBeUndefined()
    const supersededAsk = briefed.messages
      .find((message) => message.id === answered.foundationInterview?.currentQuestion?.messageId)
      ?.segments?.find((segment) => segment.kind === 'askQuestion')
    expect(supersededAsk).toMatchObject({
      state: 'skipped',
      response: { kind: 'skipped' },
    })

    // A readiness conflict belongs to the exact decision basis that produced
    // it. Once the author reopens that decision, it must not be injected into
    // the replacement Brief as if it were still authoritative.
    restoredStore.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: {
        ...briefed.foundationInterview!,
        readinessConflicts: ['旧前提会让中段压力失去支撑。'],
      },
    })

    const revised = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'revise-anchor', anchorKey: 'premise_hook' },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    expect(revised.foundationInterview).toMatchObject({
      status: 'active',
      interactionMode: {
        kind: 'brief_revision',
        anchorKey: 'premise_hook',
        briefCreatedAt: briefed.foundationInterview?.briefDraft?.createdAt,
      },
      currentQuestion: {
        messageId: askMessage.id,
        questionId: 'premise-1',
        revision: 2,
      },
      anchors: {
        premise_hook: {
          status: 'needs_review',
          option: { id: 'a', label: '注销神籍' },
          reason: '代价能持续升级',
        },
        protagonist_core: { status: 'unanswered' },
      },
      usage: { calls: 4 },
    })
    expect(revised.foundationInterview?.readinessConflicts).toBeUndefined()
    expect(revised.foundationInterview?.briefDraft).toMatchObject({
      version: 3,
      synthesis: {
        projectDefinition: { text: '主角以注销神籍撬动既有秩序。' },
      },
    })
    const reopenedAsk = revised.messages
      .find((message) => message.id === askMessage.id)
      ?.segments?.find((segment) => segment.kind === 'askQuestion')
    expect(reopenedAsk).toMatchObject({
      state: 'waiting',
      questionId: 'premise-1',
      revision: 2,
      response: {
        kind: 'option',
        optionId: 'a',
        note: '代价能持续升级',
      },
      options: [
        { id: 'a', label: '注销神籍' },
        { id: 'b', label: '反向供奉' },
        { id: 'c', label: '神权审计' },
      ],
    })

    const returned = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'return-to-brief',
        messageId: askMessage.id,
        questionId: 'premise-1',
        revision: 2,
      },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    expect(returned.foundationInterview).toMatchObject({
      status: 'ready',
      interactionMode: { kind: 'brief_review', pendingAnchorKeys: [] },
      anchors: {
        premise_hook: {
          status: 'answered',
          option: { id: 'a', label: '注销神籍' },
          reason: '代价能持续升级',
        },
      },
      briefDraft: {
        version: 3,
        synthesis: {
          projectDefinition: { text: '主角以注销神籍撬动既有秩序。' },
        },
      },
      usage: { calls: 4 },
    })
    expect(returned.foundationInterview?.currentQuestion).toBeUndefined()
    const restoredAsk = returned.messages
      .find((message) => message.id === askMessage.id)
      ?.segments?.find((segment) => segment.kind === 'askQuestion')
    expect(restoredAsk).toMatchObject({
      state: 'answered',
      revision: 2,
      response: {
        kind: 'option',
        optionId: 'a',
        note: '代价能持续升级',
      },
    })

    // Compatibility case: older builds appended a fresh review question and
    // left it waiting. Returning to the saved Brief must cancel that detour,
    // and the next revision must reopen the card set that produced the
    // committed decision instead of treating the detour as canonical.
    const legacyReviewMessage = restoredStore.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: '',
    })
    restoredStore.patchAssistantSegments({
      id: ref.id,
      scope: 'scratch',
      assistantMsgId: legacyReviewMessage.id,
      segments: [{
        kind: 'askQuestion',
        toolCallId: 'legacy-review-tool',
        questionId: 'premise-review-legacy',
        interviewId: returned.foundationInterview!.id,
        anchorKey: 'premise_hook',
        question: '旧版本生成的回改题',
        options: [
          { id: 'legacy-a', label: '新案一', description: '旧回改生成', consequence: '不应覆盖原卡' },
          { id: 'legacy-b', label: '新案二', description: '旧回改生成', consequence: '不应覆盖原卡' },
          { id: 'legacy-c', label: '新案三', description: '旧回改生成', consequence: '不应覆盖原卡' },
        ],
        allowFreeform: true,
        allowSkip: false,
        allowCancel: true,
        revision: 1,
        state: 'waiting',
      }],
    })
    const {
      interactionMode: _legacyInteractionMode,
      briefLifecycle: _legacyBriefLifecycle,
      ...legacyInterviewWithoutMode
    } = returned.foundationInterview!
    void _legacyInteractionMode
    void _legacyBriefLifecycle
    const legacyCommentResolution = returned.foundationInterview!.briefDraft?.version === 3
      ? returned.foundationInterview!.briefDraft.anchors
        .find((anchor) => anchor.key === 'premise_hook')?.commentResolution
      : undefined
    if (!legacyCommentResolution) throw new Error('expected V3 fixture comment resolution')
    const legacyBriefDraft = createFoundationBriefV2(
      returned.foundationInterview!,
      {
        sourceSummary: '作者希望挑战神权秩序。',
        narrativeSummary: '主角通过注销神籍撬动既有秩序，但其他锚点仍待确定。',
      },
      [legacyCommentResolution],
      foundationBriefBasisFingerprint(returned.foundationInterview!, returned.messages),
    )
    restoredStore.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: {
        ...legacyInterviewWithoutMode,
        version: 2,
        status: 'active',
        anchors: {
          ...returned.foundationInterview!.anchors,
          premise_hook: {
            ...returned.foundationInterview!.anchors.premise_hook,
            status: 'needs_review',
            reviewReason: '作者主动要求回改此锚点',
          },
          protagonist_core: {
            ...returned.foundationInterview!.anchors.protagonist_core,
            status: 'needs_review',
            customText: '旧 Brief 中已经确认的主角',
            reviewReason: '旧回改题连带标记',
          },
        },
        briefDraft: {
          ...legacyBriefDraft,
          anchors: [
            ...legacyBriefDraft.anchors,
            {
              key: 'protagonist_core',
              label: '主角身份与欲望',
              status: 'custom',
              value: '旧 Brief 中已经确认的主角',
            },
          ],
        },
        currentQuestion: {
          messageId: legacyReviewMessage.id,
          questionId: 'premise-review-legacy',
          revision: 1,
        },
      },
    })
    const recoveredBrief = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'return-to-brief',
        messageId: legacyReviewMessage.id,
        questionId: 'premise-review-legacy',
        revision: 1,
      },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    expect(recoveredBrief.foundationInterview).toMatchObject({
      status: 'ready',
      anchors: {
        premise_hook: { status: 'answered', option: { id: 'a' } },
        protagonist_core: {
          status: 'custom',
          customText: '旧 Brief 中已经确认的主角',
        },
      },
    })
    const cancelledLegacy = recoveredBrief.messages
      .find((message) => message.id === legacyReviewMessage.id)
      ?.segments?.find((candidate) => candidate.kind === 'askQuestion')
    expect(cancelledLegacy).toMatchObject({ state: 'cancelled' })

    const recoveredRevision = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'revise-anchor', anchorKey: 'premise_hook' },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    expect(recoveredRevision.foundationInterview?.currentQuestion).toEqual({
      messageId: askMessage.id,
      questionId: 'premise-1',
      revision: 3,
    })
    expect(recoveredRevision.foundationInterview?.interactionMode).toMatchObject({
      kind: 'brief_revision',
      anchorKey: 'premise_hook',
    })
    const revisionRestoredStore = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const revisionRestoredHandlers = new SessionHandlers({
      store: revisionRestoredStore,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
    const reloadedRevision = await revisionRestoredHandlers.read({ id: ref.id })
    expect(reloadedRevision.foundationInterview?.interactionMode).toMatchObject({
      kind: 'brief_revision',
      anchorKey: 'premise_hook',
    })

    results.push({
      content: '',
      sessionId: 'grill-after-revision',
      tokens: { prompt: 45, completion: 9 },
      toolCalls: [{
        type: 'toolCall',
        id: 'brief-after-revision',
        name: 'submit_foundation_brief_v3',
        arguments: makeFoundationBriefV3Arguments({
          projectDefinition: '祭司改以反向供奉瓦解神权，两个回改锚点构成当前项目定义。',
        }),
      }],
    })
    const changed = await revisionRestoredHandlers.answerQuestion({
      sessionId: ref.id,
      messageId: askMessage.id,
      questionId: 'premise-1',
      revision: 3,
      response: { kind: 'option', optionId: 'b' },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    expect(changed.foundationInterview?.anchors.premise_hook).toMatchObject({
      status: 'answered',
      option: { id: 'b', label: '反向供奉' },
    })
    expect(changed.foundationInterview?.anchors.protagonist_core).toMatchObject({
      status: 'custom',
      customText: '旧 Brief 中已经确认的主角',
    })
    expect(changed.foundationInterview).toMatchObject({
      status: 'ready',
      interactionMode: {
        kind: 'brief_review',
        pendingAnchorKeys: ['premise_hook'],
      },
      briefDraft: {
        version: 2,
        sourceSummary: '作者希望挑战神权秩序。',
        narrativeSummary: '主角通过注销神籍撬动既有秩序，但其他锚点仍待确定。',
        anchors: expect.arrayContaining([
          expect.objectContaining({
            key: 'premise_hook',
            status: 'answered',
            value: expect.stringContaining('注销神籍'),
          }),
        ]),
      },
      usage: { calls: 4 },
    })
    expect(changed.foundationInterview?.currentQuestion).toBeUndefined()
    expect(changed.foundationInterview?.confirmedBrief).toBeUndefined()
    const pausedReview = await revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'pause' },
    })
    expect(pausedReview.foundationInterview?.status).toBe('paused')
    const restoredReview = await revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'start' },
    })
    expect(restoredReview.foundationInterview).toMatchObject({
      status: 'ready',
      interactionMode: { kind: 'brief_review', pendingAnchorKeys: ['premise_hook'] },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    await expect(revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'confirm-brief' } as never,
    })).rejects.toThrow(/依据已经变化|复核依据|refreshed/i)
    expect(stream).toHaveBeenCalledTimes(4)

    const protagonistRevision = await revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'revise-anchor', anchorKey: 'protagonist_core' },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    expect(protagonistRevision.foundationInterview?.interactionMode).toMatchObject({
      kind: 'brief_revision',
      anchorKey: 'protagonist_core',
      pendingAnchorKeys: ['premise_hook'],
    })
    const protagonistQuestion = protagonistRevision.foundationInterview?.currentQuestion
    expect(protagonistQuestion).toMatchObject({ questionId: 'protagonist-1', revision: 2 })
    const changedAgain = await revisionRestoredHandlers.answerQuestion({
      sessionId: ref.id,
      messageId: protagonistQuestion!.messageId,
      questionId: 'protagonist-1',
      revision: 2,
      response: { kind: 'option', optionId: 'p2' },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    expect(changedAgain.foundationInterview).toMatchObject({
      status: 'ready',
      interactionMode: {
        kind: 'brief_review',
        pendingAnchorKeys: ['premise_hook', 'protagonist_core'],
      },
      anchors: {
        premise_hook: { status: 'answered', option: { id: 'b' } },
        protagonist_core: { status: 'answered', option: { id: 'p2', label: '祭司' } },
      },
      usage: { calls: 4 },
    })

    const refreshed = await revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })
    expect(stream).toHaveBeenCalledTimes(5)
    expect(refreshed.foundationInterview).toMatchObject({
      status: 'ready',
      interactionMode: { kind: 'brief_review', pendingAnchorKeys: [] },
      briefDraft: {
        version: 3,
        synthesis: {
          projectDefinition: {
            text: '祭司改以反向供奉瓦解神权，两个回改锚点构成当前项目定义。',
          },
        },
        anchors: expect.arrayContaining([
          expect.objectContaining({ key: 'premise_hook', option: expect.objectContaining({ id: 'b' }) }),
          expect.objectContaining({ key: 'protagonist_core', option: expect.objectContaining({ id: 'p2' }) }),
        ]),
      },
      usage: { calls: 5 },
    })

    const naRevision = await revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'revise-anchor', anchorKey: 'premise_hook' },
    })
    expect(stream).toHaveBeenCalledTimes(5)
    expect(naRevision.foundationInterview?.interactionMode).toMatchObject({
      kind: 'brief_revision',
      anchorKey: 'premise_hook',
    })
    const markedNa = await revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'mark-na', anchorKey: 'premise_hook' },
    })
    expect(stream).toHaveBeenCalledTimes(5)
    expect(markedNa.foundationInterview).toMatchObject({
      status: 'ready',
      interactionMode: { kind: 'brief_review', pendingAnchorKeys: ['premise_hook'] },
      anchors: {
        premise_hook: { status: 'na' },
        protagonist_core: {
          status: 'answered',
          option: { id: 'p2', label: '祭司' },
        },
      },
      briefDraft: {
        anchors: expect.arrayContaining([
          expect.objectContaining({ key: 'premise_hook', status: 'answered' }),
          expect.objectContaining({
            key: 'protagonist_core',
            status: 'answered',
            option: expect.objectContaining({ id: 'p2' }),
          }),
        ]),
      },
    })

    results.push({
      content: '',
      sessionId: 'grill-brief-refresh-invalid-1',
      tokens: { prompt: 20, completion: 2 },
      toolCalls: [],
    }, {
      content: '',
      sessionId: 'grill-brief-refresh-invalid-2',
      tokens: { prompt: 21, completion: 2 },
      toolCalls: [],
    })
    const failedRefresh = await revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })
    expect(stream).toHaveBeenCalledTimes(7)
    expect(failedRefresh.foundationInterview).toMatchObject({
      status: 'error',
      interactionMode: { kind: 'brief_review', pendingAnchorKeys: ['premise_hook'] },
      anchors: {
        premise_hook: { status: 'na' },
        protagonist_core: {
          status: 'answered',
          option: { id: 'p2', label: '祭司' },
        },
      },
    })
    expect(failedRefresh.foundationInterview?.briefDraft).toEqual(refreshed.foundationInterview?.briefDraft)
    await expect(revisionRestoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'confirm-brief' } as never,
    })).rejects.toThrow(/依据已经变化|复核依据|refreshed/i)

    await expect(revisionRestoredHandlers.answerQuestion({
      sessionId: ref.id,
      messageId: askMessage.id,
      questionId: 'premise-1',
      revision: 1,
      response: { kind: 'option', optionId: 'a' },
    })).rejects.toThrow(/already been resolved|stale/i)
  })

  it('asks one supplemental question, returns to the frozen Brief, and refreshes only on explicit request', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '我想继续补足神权崩塌后的社会结构。',
      assistantText: '先完成八个核心锚点。',
    })
    const results: AgentRuntimeResult[] = [{
      content: '',
      sessionId: 'supplemental-bootstrap',
      tokens: { prompt: 30, completion: 6 },
      toolCalls: [{
        type: 'toolCall',
        id: 'bootstrap-ask',
        name: 'ask_user_question',
        arguments: {
          mode: 'new',
          questionId: 'bootstrap-premise',
          anchorKey: 'premise_hook',
          question: '先选一个前提。',
          options: [
            { id: 'a', label: '前提 A', description: '正文 A', consequence: '代价 A' },
            { id: 'b', label: '前提 B', description: '正文 B', consequence: '代价 B' },
            { id: 'c', label: '前提 C', description: '正文 C', consequence: '代价 C' },
          ],
        },
      }],
    }, {
      content: '',
      sessionId: 'supplemental-question',
      tokens: { prompt: 44, completion: 12 },
      toolCalls: [{
        type: 'toolCall',
        id: 'supplemental-ask',
        name: 'ask_user_question',
        arguments: {
          mode: 'new',
          questionId: 'supplemental-civil-court',
          question: '神权崩塌后，凡人社会由谁接管裁决？',
          options: [
            {
              id: 'court-a',
              label: '巡回公议庭',
              description: '由各地凡人代表轮值审理神权遗案。',
              consequence: '地方利益会持续侵蚀统一规则。',
            },
            {
              id: 'court-b',
              label: '旧祭司议会',
              description: '由倒戈祭司暂代神明裁决。',
              consequence: '旧权力会借专业门槛复辟。',
            },
            {
              id: 'court-c',
              label: '全民抽签陪审',
              description: '每次案件随机抽取普通人陪审。',
              consequence: '规则公开，却容易被舆论浪潮绑架。',
            },
          ],
        },
      }],
    }]
    const stream = vi.fn(async (): Promise<AgentRuntimeResult> => results.shift()!)
    pipelineHost.buildAgentRuntime = () => ({ execute: vi.fn(), stream })

    const started = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'start' },
    })
    const startedInterview = started.foundationInterview!
    const { currentQuestion: _currentQuestion, ...withoutCurrentQuestion } = startedInterview
    void _currentQuestion
    const anchors = Object.fromEntries(
      Object.entries(startedInterview.anchors).map(([key, anchor], index) => [key, {
        ...anchor,
        status: 'custom' as const,
        customText: `已确认锚点 ${index + 1}`,
      }]),
    ) as FoundationInterviewV1['anchors']
    const frozenBrief = {
      version: 1 as const,
      createdAt: '2026-08-02T00:00:00.000Z',
      sourceSummary: '八个核心锚点已经确认。',
      narrativeSummary: '这是追加问题前冻结的连贯摘要。',
      anchors: Object.values(anchors).map((anchor) => ({
        key: anchor.key,
        label: anchor.label,
        status: 'custom' as const,
        value: anchor.customText!,
      })),
      negativePreferences: [],
      unresolved: [],
    }
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: {
        ...withoutCurrentQuestion,
        status: 'ready',
        anchors,
        interactionMode: {
          kind: 'brief_review',
          briefCreatedAt: frozenBrief.createdAt,
          pendingAnchorKeys: [],
        },
        briefDraft: frozenBrief,
      },
    })

    const asked = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'ask-supplemental' },
    })
    expect(stream).toHaveBeenCalledTimes(2)
    expect(asked.foundationInterview).toMatchObject({
      status: 'active',
      interactionMode: {
        kind: 'supplemental_question',
        briefCreatedAt: frozenBrief.createdAt,
      },
      currentQuestion: {
        questionId: 'supplemental-civil-court',
        revision: 1,
      },
    })
    const current = asked.foundationInterview!.currentQuestion!
    const questionMessage = asked.messages.find((message) => message.id === current.messageId)!
    expect(questionMessage.segments?.find((segment) => segment.kind === 'askQuestion')).toMatchObject({
      questionId: 'supplemental-civil-court',
      progress: { current: 9, total: 9, label: '补充追问' },
    })

    const answered = await handlers.answerQuestion({
      sessionId: ref.id,
      messageId: current.messageId,
      questionId: current.questionId,
      revision: current.revision,
      response: {
        kind: 'option',
        optionId: 'court-a',
        note: '保留制度博弈，同时给后续卷留下地方冲突。',
      },
    })
    expect(stream).toHaveBeenCalledTimes(2)
    expect(answered.foundationInterview).toMatchObject({
      status: 'ready',
      briefPage: 1,
      interactionMode: {
        kind: 'brief_review',
        briefCreatedAt: frozenBrief.createdAt,
        pendingAnchorKeys: [],
      },
      supplementalQuestions: [{
        id: 'supplemental-civil-court',
        question: '神权崩塌后，凡人社会由谁接管裁决？',
        status: 'answered',
        option: {
          id: 'court-a',
          label: '巡回公议庭',
          description: '由各地凡人代表轮值审理神权遗案。',
          consequence: '地方利益会持续侵蚀统一规则。',
        },
        reason: '保留制度博弈，同时给后续卷留下地方冲突。',
      }],
      briefDraft: {
        narrativeSummary: '这是追加问题前冻结的连贯摘要。',
      },
    })
    expect(answered.foundationInterview?.currentQuestion).toBeUndefined()
    expect(answered.foundationInterview?.briefDraft?.supplementalQuestions).toBeUndefined()

    const restoredStore = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const restoredHandlers = new SessionHandlers({
      store: restoredStore,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
    const restored = await restoredHandlers.read({ id: ref.id })
    expect(restored.foundationInterview).toMatchObject({
      briefPage: 1,
      supplementalQuestions: [{ id: 'supplemental-civil-court' }],
    })

    results.push({
      content: '',
      sessionId: 'supplemental-comment-resolution',
      tokens: { prompt: 52, completion: 14 },
      toolCalls: [{
        type: 'toolCall',
        id: 'supplemental-comment-resolution-tool',
        name: 'resolve_foundation_comments_v3',
        arguments: makeFoundationCommentResolutionsV3Arguments([
          {
            commentId: 'supplemental:supplemental-civil-court',
            commentHash: foundationContentHash('保留制度博弈，同时给后续卷留下地方冲突。'),
            status: 'self_contained',
            interpretation: '作者要求制度博弈延续，并保留地方冲突。',
            canonicalSupplement: '保留制度博弈，并以地方冲突作为后续卷的长期矛盾。',
            evidenceRefs: [],
          },
        ]),
      }],
    }, {
      content: '',
      sessionId: 'supplemental-brief-refresh',
      tokens: { prompt: 52, completion: 14 },
      toolCalls: [{
        type: 'toolCall',
        id: 'supplemental-brief-tool',
        name: 'submit_foundation_brief_v3',
        arguments: makeFoundationBriefV3Arguments({
          projectDefinition: '八轴决定与凡人裁决结构已经闭合，巡回公议庭承受地方利益侵蚀。',
        }),
      }],
    })
    const refreshed = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })
    expect(stream).toHaveBeenCalledTimes(4)
    expect(refreshed.foundationInterview?.briefDraft?.supplementalQuestions).toEqual([expect.objectContaining({
      id: 'supplemental-civil-court',
      question: '神权崩塌后，凡人社会由谁接管裁决？',
      status: 'answered',
      option: expect.objectContaining({
        id: 'court-a',
        label: '巡回公议庭',
        description: '由各地凡人代表轮值审理神权遗案。',
        consequence: '地方利益会持续侵蚀统一规则。',
      }),
      commentResolution: expect.objectContaining({
        status: 'self_contained',
        canonicalSupplement: '保留制度博弈，并以地方冲突作为后续卷的长期矛盾。',
      }),
    })])

    results.push({
      content: '',
      sessionId: 'supplemental-collision',
      tokens: { prompt: 44, completion: 12 },
      toolCalls: [{
        type: 'toolCall',
        id: 'supplemental-collision-ask',
        name: 'ask_user_question',
        arguments: {
          mode: 'new',
          // A model-generated question ID must never replace the author's
          // already-confirmed supplemental decision of the same ID.
          questionId: 'supplemental-civil-court',
          question: '另一个补充问题，但错误复用了既有 ID。',
          options: [
            { id: 'collision-a', label: '候选 A', description: '正文 A', consequence: '代价 A' },
            { id: 'collision-b', label: '候选 B', description: '正文 B', consequence: '代价 B' },
            { id: 'collision-c', label: '候选 C', description: '正文 C', consequence: '代价 C' },
          ],
        },
      }],
    })
    const collision = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'ask-supplemental' },
    })
    expect(collision.foundationInterview).toMatchObject({
      status: 'error',
      error: expect.stringContaining('questionId 已存在'),
      supplementalQuestions: [{
        id: 'supplemental-civil-court',
        question: '神权崩塌后，凡人社会由谁接管裁决？',
        status: 'answered',
        option: { id: 'court-a' },
      }],
    })

    // Continue the explicit revision branch from the intact saved state. It
    // deliberately reuses the existing ID and remains the only allowed path.
    restoredStore.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: refreshed.foundationInterview!,
    })

    const reopened = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'revise-supplemental', supplementalId: 'supplemental-civil-court' },
    })
    expect(stream).toHaveBeenCalledTimes(5)
    expect(reopened.foundationInterview).toMatchObject({
      status: 'active',
      interactionMode: {
        kind: 'supplemental_question',
        supplementalId: 'supplemental-civil-court',
      },
      currentQuestion: {
        questionId: 'supplemental-civil-court',
        revision: 2,
      },
    })
    const reopenedQuestion = reopened.foundationInterview!.currentQuestion!
    const revised = await restoredHandlers.answerQuestion({
      sessionId: ref.id,
      messageId: reopenedQuestion.messageId,
      questionId: reopenedQuestion.questionId,
      revision: reopenedQuestion.revision,
      response: {
        kind: 'option',
        optionId: 'court-b',
        note: '回改后改由旧祭司议会暂代，保留专业权力复辟风险。',
      },
    })
    expect(revised.foundationInterview?.supplementalQuestions).toEqual([expect.objectContaining({
      id: 'supplemental-civil-court',
      status: 'answered',
      option: expect.objectContaining({ id: 'court-b' }),
      reason: '回改后改由旧祭司议会暂代，保留专业权力复辟风险。',
    })])
  })

  it('persists Fusion drafts and candidates, preserves originals on failure, and carries provenance into Brief', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '我想把调查审判、破坏锚点和夺名终局融合起来',
      assistantText: '先确定前提机制。',
    })
    const originalOptions = [
      {
        id: 'a',
        slotId: 'slot-1',
        label: '执律审神',
        description: '调查神律违例并公开审判',
        consequence: '前期必须持续积累证据',
      },
      {
        id: 'b',
        slotId: 'slot-2',
        label: '断庙拔锚',
        description: '摧毁维系神明的庙与血脉锚点',
        consequence: '行动升级会牵动城市格局',
      },
      {
        id: 'c',
        slotId: 'slot-3',
        label: '夺名删神',
        description: '夺走神名并改写众生记忆',
        consequence: '相关历史将被永久重写',
      },
    ]
    const validTwoCardCandidates = [
      {
        id: 'fusion-1a',
        structureLabel: '因果闭环',
        label: '罪证夺名',
        description: '审判罪证最终成为夺走神名的合法依据',
        consequence: '每次注销都会改写一段公共历史',
      },
      {
        id: 'fusion-1b',
        structureLabel: '阶段递进',
        label: '真名终审',
        description: '先建立罪证链，再用完整真名完成终审',
        consequence: '终审同时抹除主角的一段关系',
      },
      {
        id: 'fusion-1c',
        structureLabel: '主从嫁接',
        label: '审神销名',
        description: '以调查审判为主线，把夺名设为唯一执行手段',
        consequence: '制度会逐渐依赖主角个人',
      },
    ]
    const validThreeCardCandidates = [
      {
        id: 'fusion-2a',
        structureLabel: '并行分工',
        label: '三轨注销',
        description: '调查负责定位、破锚负责削弱、夺名负责终结',
        consequence: '三条战线必须同步推进',
      },
      {
        id: 'fusion-2b',
        structureLabel: '因果闭环',
        label: '锚毁名现',
        description: '审判引出锚点，锚点崩毁后暴露真名',
        consequence: '每次终结都会制造新的制度债务',
      },
      {
        id: 'fusion-2c',
        structureLabel: '阶段递进',
        label: '审判破庙夺名',
        description: '案件依次升级为审判、破庙和终局夺名',
        consequence: '后期无法回到低烈度冲突',
      },
    ]
    const results: AgentRuntimeResult[] = [
      {
        content: '',
        sessionId: 'fusion-start',
        tokens: { prompt: 90, completion: 18 },
        toolCalls: [{
          type: 'toolCall',
          id: 'ask-fusion-start',
          name: 'ask_user_question',
          arguments: {
            mode: 'new',
            questionId: 'premise-fusion',
            anchorKey: 'premise_hook',
            question: '注销神籍的前提机制是什么？',
            options: originalOptions,
          },
        }],
      },
      {
        content: '',
        sessionId: 'fusion-two-card',
        tokens: { prompt: 70, completion: 22, cacheRead: 50 },
        cost: 0.01,
        toolCalls: [{
          type: 'toolCall',
          id: 'submit-fusion-1',
          name: 'submit_foundation_fusion',
          arguments: {
            questionId: 'premise-fusion',
            revision: 2,
            candidates: validTwoCardCandidates,
          },
        }],
      },
      {
        content: '',
        sessionId: 'fusion-invalid',
        tokens: { prompt: 65, completion: 12 },
        toolCalls: [{
          type: 'toolCall',
          id: 'submit-fusion-invalid',
          name: 'submit_foundation_fusion',
          arguments: {
            questionId: 'premise-fusion',
            revision: 3,
            candidates: [
              validThreeCardCandidates[0],
              { ...validThreeCardCandidates[1], id: 'fusion-2a' },
              validThreeCardCandidates[2],
            ],
          },
        }],
      },
      {
        content: '',
        sessionId: 'fusion-invalid-repair',
        tokens: { prompt: 66, completion: 13 },
        toolCalls: [{
          type: 'toolCall',
          id: 'submit-fusion-invalid-repair',
          name: 'submit_foundation_fusion',
          arguments: {
            questionId: 'wrong-question',
            revision: 3,
            candidates: validThreeCardCandidates,
          },
        }],
      },
      {
        content: '',
        sessionId: 'fusion-three-card',
        tokens: { prompt: 75, completion: 24, cacheRead: 60 },
        cost: 0.012,
        toolCalls: [{
          type: 'toolCall',
          id: 'submit-fusion-2',
          name: 'submit_foundation_fusion',
          arguments: {
            questionId: 'premise-fusion',
            revision: 3,
            candidates: validThreeCardCandidates,
          },
        }],
      },
      {
        content: '',
        sessionId: 'fusion-continuation',
        tokens: { prompt: 48, completion: 11 },
        toolCalls: [{
          type: 'toolCall',
          id: 'ask-protagonist',
          name: 'ask_user_question',
          arguments: {
            mode: 'new',
            questionId: 'protagonist-after-fusion',
            anchorKey: 'protagonist_core',
            question: '谁承担这套注销机制？',
            options: [
              { id: 'p1', label: '档案员', description: '负责追查神律', consequence: '会被制度反噬' },
              { id: 'p2', label: '祭司', description: '负责维持庙宇', consequence: '必须背叛信仰' },
              { id: 'p3', label: '异端', description: '持有被删真名', consequence: '身份会逐步消失' },
            ],
          },
        }],
      },
      {
        content: '',
        sessionId: 'fusion-brief',
        tokens: { prompt: 52, completion: 15 },
        toolCalls: [{
          type: 'toolCall',
          id: 'submit-fusion-brief',
          name: 'submit_foundation_brief_v3',
          arguments: makeFoundationBriefV3Arguments({
            projectDefinition: '调查定位神明罪证，破锚迫使真名显露，再以夺名完成不可逆注销。',
          }),
        }],
      },
    ]
    const stream = vi.fn(async (): Promise<AgentRuntimeResult> => results.shift()!)
    pipelineHost.buildAgentRuntime = () => ({
      execute: vi.fn(),
      stream,
    })

    const started = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'start' },
    })
    const current = started.foundationInterview!.currentQuestion!
    const askMessage = started.messages.find((message) => message.id === current.messageId)!
    const ask = askMessage.segments!.find((segment) => segment.kind === 'askQuestion')!
    if (ask.kind !== 'askQuestion') throw new Error('expected Ask segment')
    const twoCardDraft = {
      sourceOptionIds: ['a', 'c'],
      strategy: 'causal' as const,
      instruction: '保留调查审判主线，让夺名成为最终注销机制',
    }
    await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'update-fusion-draft',
        messageId: askMessage.id,
        questionId: ask.questionId,
        revision: ask.revision,
        draft: twoCardDraft,
      },
    })

    const restoredStore = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const restoredHandlers = new SessionHandlers({
      store: restoredStore,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
    const restoredBeforeGeneration = restoredStore.read({ id: ref.id, scope: 'scratch' })!
    const restoredAsk = restoredBeforeGeneration.messages
      .find((message) => message.id === askMessage.id)!
      .segments!.find((segment) => segment.kind === 'askQuestion')!
    expect(restoredAsk).toMatchObject({
      foundationFusion: { draft: twoCardDraft },
    })

    const firstGeneration = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'generate-fusion',
        messageId: askMessage.id,
        questionId: ask.questionId,
        revision: ask.revision,
        draft: twoCardDraft,
      },
    })
    const firstAsk = firstGeneration.messages
      .find((message) => message.id === askMessage.id)!
      .segments!.find((segment) => segment.kind === 'askQuestion')!
    if (firstAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(firstAsk.revision).toBe(2)
    expect(firstAsk.options).toEqual(originalOptions)
    expect(firstAsk.foundationFusion).toMatchObject({
      draft: twoCardDraft,
      generation: {
        generation: 1,
        sourceOptions: [originalOptions[0], originalOptions[2]],
        candidates: validTwoCardCandidates,
        stale: false,
      },
    })

    const threeCardDraft = {
      sourceOptionIds: ['a', 'c', 'b'],
      strategy: 'parallel' as const,
      instruction: 'A 调查定位，C 负责终结，B 在中段破坏锚点',
    }
    const madeStale = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'update-fusion-draft',
        messageId: askMessage.id,
        questionId: ask.questionId,
        revision: firstAsk.revision,
        draft: threeCardDraft,
      },
    })
    const staleAsk = madeStale.messages
      .find((message) => message.id === askMessage.id)!
      .segments!.find((segment) => segment.kind === 'askQuestion')!
    if (staleAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(staleAsk.foundationFusion?.generation).toMatchObject({
      generation: 1,
      candidates: validTwoCardCandidates,
      stale: true,
    })

    const failedGeneration = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'generate-fusion',
        messageId: askMessage.id,
        questionId: ask.questionId,
        revision: staleAsk.revision,
        draft: threeCardDraft,
      },
    })
    const preservedAsk = failedGeneration.messages
      .find((message) => message.id === askMessage.id)!
      .segments!.find((segment) => segment.kind === 'askQuestion')!
    if (preservedAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(failedGeneration.foundationInterview?.status).toBe('error')
    expect(preservedAsk.options).toEqual(originalOptions)
    expect(preservedAsk.foundationFusion?.generation).toMatchObject({
      generation: 1,
      candidates: validTwoCardCandidates,
      stale: true,
    })
    expect(stream).toHaveBeenCalledTimes(4)

    const secondGeneration = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'generate-fusion',
        messageId: askMessage.id,
        questionId: ask.questionId,
        revision: staleAsk.revision,
        draft: threeCardDraft,
      },
    })
    const secondAsk = secondGeneration.messages
      .find((message) => message.id === askMessage.id)!
      .segments!.find((segment) => segment.kind === 'askQuestion')!
    if (secondAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(secondAsk).toMatchObject({
      revision: 3,
      options: originalOptions,
      foundationFusion: {
        draft: threeCardDraft,
        generation: {
          generation: 2,
          sourceOptions: [originalOptions[0], originalOptions[2], originalOptions[1]],
          candidates: validThreeCardCandidates,
          stale: false,
        },
      },
    })
    expect(secondGeneration.foundationInterview?.usage).toMatchObject({
      calls: 5,
      promptTokens: 366,
      completionTokens: 89,
      cacheReadTokens: 110,
      cacheReadReportedCalls: 2,
      costUsd: 0.022,
      costReportedCalls: 2,
    })

    const continued = await restoredHandlers.answerQuestion({
      sessionId: ref.id,
      messageId: askMessage.id,
      questionId: ask.questionId,
      revision: secondAsk.revision,
      response: { kind: 'option', optionId: 'fusion-2a' },
    })
    expect(continued.foundationInterview?.anchors.premise_hook).toMatchObject({
      status: 'answered',
      option: validThreeCardCandidates[0],
      fusion: {
        generation: 2,
        strategy: 'parallel',
        instruction: threeCardDraft.instruction,
        sourceOptions: [originalOptions[0], originalOptions[2], originalOptions[1]],
      },
    })
    expect(continued.foundationInterview?.currentQuestion?.questionId)
      .toBe('protagonist-after-fusion')
    expect(continued.foundationInterview?.usage.calls).toBe(6)

    const briefed = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })
    expect(briefed.foundationInterview?.briefDraft?.anchors[0]).toMatchObject({
      key: 'premise_hook',
      option: expect.objectContaining({
        id: 'fusion-2a',
        label: '三轨注销',
      }),
      fusion: {
        generation: 2,
        strategy: 'parallel',
        instruction: threeCardDraft.instruction,
        sourceOptions: [originalOptions[0], originalOptions[2], originalOptions[1]],
      },
    })
    expect(briefed.foundationInterview?.usage.calls).toBe(7)

    const reopened = await restoredHandlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'revise-anchor', anchorKey: 'premise_hook' },
    })
    expect(stream).toHaveBeenCalledTimes(7)
    expect(reopened.foundationInterview).toMatchObject({
      status: 'active',
      currentQuestion: {
        messageId: askMessage.id,
        questionId: ask.questionId,
        revision: 4,
      },
      anchors: {
        premise_hook: {
          status: 'needs_review',
          option: validThreeCardCandidates[0],
          fusion: {
            generation: 2,
            strategy: 'parallel',
            instruction: threeCardDraft.instruction,
            sourceOptions: [originalOptions[0], originalOptions[2], originalOptions[1]],
          },
        },
      },
      usage: { calls: 7 },
    })
    expect(reopened.foundationInterview?.briefDraft).toEqual(briefed.foundationInterview?.briefDraft)
    const reopenedAsk = reopened.messages
      .find((message) => message.id === askMessage.id)!
      .segments!.find((segment) => segment.kind === 'askQuestion')!
    expect(reopenedAsk).toMatchObject({
      state: 'waiting',
      revision: 4,
      response: { kind: 'option', optionId: 'fusion-2a' },
      options: originalOptions,
      foundationFusion: {
        draft: threeCardDraft,
        generation: {
          generation: 2,
          candidates: validThreeCardCandidates,
          stale: false,
        },
      },
    })
  })

  it('keeps pinned Fusion candidates across instruction and Recipe changes and regenerates only unpinned slots', async () => {
    const ref = await handlers.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '把调查和夺名融合成一套长线机制',
      assistantText: '先确定融合方式。',
    })
    const originalOptions = [{
      id: 'a',
      slotId: 'slot-1',
      label: '执律审神',
      description: '调查神律违例并公开审判',
      consequence: '前期必须持续积累证据',
    }, {
      id: 'b',
      slotId: 'slot-2',
      label: '断庙拔锚',
      description: '摧毁庙宇与血脉锚点',
      consequence: '会牵动城市格局',
    }, {
      id: 'c',
      slotId: 'slot-3',
      label: '夺名删神',
      description: '夺走神名并改写记忆',
      consequence: '相关历史被永久重写',
    }]
    const pinnedCandidate = {
      id: 'fusion-pinned',
      structureLabel: '主从嫁接',
      label: '罪证夺名',
      description: '以调查审判为主线，让夺名成为唯一执行手段',
      consequence: '制度会逐渐依赖主角个人',
    }
    const firstCandidates = [pinnedCandidate, {
      id: 'fusion-old-b',
      structureLabel: '阶段递进',
      label: '真名终审',
      description: '先积累罪证，再以真名完成终审',
      consequence: '终审会抹除一段关系',
    }, {
      id: 'fusion-old-c',
      structureLabel: '因果闭环',
      label: '销名回灌',
      description: '注销结果回灌下一轮调查',
      consequence: '每轮都会制造新的制度债务',
    }]
    const replacements = [{
      id: 'fusion-new-b',
      structureLabel: '并行分工',
      label: '证据双轨',
      description: '明线审判与暗线夺名并行推进',
      consequence: '两条战线必须同步收束',
    }, {
      id: 'fusion-new-c',
      structureLabel: '因果闭环',
      label: '真名追偿',
      description: '每次夺名都会生成下一案的罪证',
      consequence: '主角无法停止审判循环',
    }]
    const concurrentReplacements = [{
      id: 'fusion-concurrent-b',
      structureLabel: '阶段递进',
      label: '并案终审',
      description: '先并案追责，再统一终审',
      consequence: '终审压力会集中爆发',
    }, {
      id: 'fusion-concurrent-c',
      structureLabel: '因果闭环',
      label: '追偿回路',
      description: '让每轮追偿生成下一案入口',
      consequence: '制度债务持续累积',
    }]
    const recipeReplacement = {
      id: 'fusion-free-c',
      structureLabel: '主从嫁接',
      label: '追偿回灌',
      description: '让新 Recipe 的最后一环回灌开端',
      consequence: '旧 pinned 卡保持原样，新候选承担闭环代价',
    }
    const results: AgentRuntimeResult[] = [{
      content: '',
      sessionId: 'fusion-pin-start',
      tokens: { prompt: 30, completion: 10 },
      toolCalls: [{
        type: 'toolCall',
        id: 'ask-fusion-pin',
        name: 'ask_user_question',
        arguments: {
          mode: 'new',
          questionId: 'premise-fusion-pin',
          anchorKey: 'premise_hook',
          question: '注销神籍的融合机制是什么？',
          options: originalOptions,
        },
      }],
    }, {
      content: '',
      sessionId: 'fusion-pin-first',
      tokens: { prompt: 40, completion: 12 },
      toolCalls: [{
        type: 'toolCall',
        id: 'submit-fusion-pin-first',
        name: 'submit_foundation_fusion',
        arguments: {
          questionId: 'premise-fusion-pin',
          revision: 2,
          candidates: firstCandidates,
        },
      }],
    }, {
      content: '',
      sessionId: 'fusion-pin-reroll',
      tokens: { prompt: 36, completion: 9 },
      toolCalls: [{
        type: 'toolCall',
        id: 'submit-fusion-pin-reroll',
        name: 'submit_foundation_fusion',
        arguments: {
          questionId: 'premise-fusion-pin',
          revision: 3,
          candidates: replacements,
        },
      }],
    }]
    let resolveConcurrent!: (result: AgentRuntimeResult) => void
    const concurrentResult = new Promise<AgentRuntimeResult>((resolve) => {
      resolveConcurrent = resolve
    })
    const stream = vi.fn(async (
      _request: AgentRuntimeRequest,
      _callbacks: AgentRuntimeStreamCallbacks,
    ): Promise<AgentRuntimeResult> => results.shift() ?? concurrentResult)
    pipelineHost.buildAgentRuntime = () => ({
      execute: vi.fn(),
      stream,
    })

    const started = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'start' },
    })
    const current = started.foundationInterview!.currentQuestion!
    const message = started.messages.find((candidate) => candidate.id === current.messageId)!
    const ask = message.segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (ask.kind !== 'askQuestion') throw new Error('expected Ask segment')
    const draft = {
      sourceOptionIds: ['a', 'c'],
      strategy: 'dominant' as const,
      instruction: '保留调查主线，让夺名承担终局执行',
    }
    const firstGeneration = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'generate-fusion',
        messageId: message.id,
        questionId: ask.questionId,
        revision: ask.revision,
        draft,
      },
    })
    const firstAsk = firstGeneration.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (firstAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')

    const pinned = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'toggle-lock',
        messageId: message.id,
        questionId: ask.questionId,
        revision: firstAsk.revision,
        optionId: pinnedCandidate.id,
      },
    })
    const pinnedAsk = pinned.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (pinnedAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(pinnedAsk.foundationFusion?.generation?.lockedCandidateIds).toEqual([
      pinnedCandidate.id,
    ])

    const revisedDraft = {
      ...draft,
      instruction: '保留调查主线，让夺名承担终局执行；新增要求：必须留下可破局的方法',
    }

    const rerolled = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'generate-fusion',
        messageId: message.id,
        questionId: ask.questionId,
        revision: pinnedAsk.revision,
        draft: revisedDraft,
      },
    })
    const rerolledAsk = rerolled.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (rerolledAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(rerolledAsk.options).toEqual(originalOptions)
    expect(rerolledAsk.foundationFusion?.generation).toMatchObject({
      generation: 2,
      candidates: [pinnedCandidate, ...replacements],
      lockedCandidateIds: [pinnedCandidate.id],
      instruction: revisedDraft.instruction,
      stale: false,
    })
    const rerollRequest = stream.mock.calls[2]?.[0]
    expect(rerollRequest).toMatchObject({
      toolChoice: 'required',
    })
    expect(rerollRequest?.messages.at(-1)?.content).toContain(
      '工具调用必须恰好返回 2 张候选',
    )

    const concurrentGeneration = handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'generate-fusion',
        messageId: message.id,
        questionId: ask.questionId,
        revision: rerolledAsk.revision,
        draft: revisedDraft,
      },
    })
    await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(4))
    await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'toggle-lock',
        messageId: message.id,
        questionId: ask.questionId,
        revision: rerolledAsk.revision,
        optionId: replacements[0]!.id,
      },
    })
    resolveConcurrent({
      content: '',
      sessionId: 'fusion-pin-concurrent',
      tokens: { prompt: 38, completion: 10 },
      toolCalls: [{
        type: 'toolCall',
        id: 'submit-fusion-pin-concurrent',
        name: 'submit_foundation_fusion',
        arguments: {
          questionId: ask.questionId,
          revision: rerolledAsk.revision + 1,
          candidates: concurrentReplacements,
        },
      }],
    })
    const concurrentRejected = await concurrentGeneration
    const concurrentAsk = concurrentRejected.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (concurrentAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(concurrentRejected.foundationInterview?.status).toBe('error')
    expect(concurrentAsk.foundationFusion?.generation).toMatchObject({
      generation: 2,
      candidates: [pinnedCandidate, ...replacements],
      lockedCandidateIds: [pinnedCandidate.id, replacements[0]!.id],
    })

    results.push({
      content: '',
      sessionId: 'fusion-pin-recipe-change',
      tokens: { prompt: 34, completion: 8 },
      toolCalls: [{
        type: 'toolCall',
        id: 'submit-fusion-pin-recipe-change',
        name: 'submit_foundation_fusion',
        arguments: {
          questionId: ask.questionId,
          revision: rerolledAsk.revision + 1,
          candidates: [recipeReplacement],
        },
      }],
    })
    const recipeChanged = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'generate-fusion',
        messageId: message.id,
        questionId: ask.questionId,
        revision: rerolledAsk.revision,
        draft: { ...revisedDraft, strategy: 'free' },
      },
    })
    const recipeChangedAsk = recipeChanged.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (recipeChangedAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(recipeChanged.foundationInterview?.status).toBe('active')
    expect(recipeChangedAsk.foundationFusion?.generation).toMatchObject({
      generation: 3,
      candidates: [pinnedCandidate, replacements[0], recipeReplacement],
      lockedCandidateIds: [pinnedCandidate.id, replacements[0]!.id],
      strategy: 'free',
      instruction: revisedDraft.instruction,
      stale: false,
      candidateProvenance: {
        [pinnedCandidate.id]: {
          generation: 1,
          strategy: 'dominant',
          instruction: draft.instruction,
        },
        [replacements[0]!.id]: {
          generation: 2,
          strategy: 'dominant',
          instruction: revisedDraft.instruction,
        },
      },
    })
    expect(stream.mock.calls[4]?.[0]?.messages.at(-1)?.content).toContain(
      '工具调用必须恰好返回 1 张候选',
    )

    await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'update-fusion-draft',
        messageId: message.id,
        questionId: ask.questionId,
        revision: recipeChangedAsk.revision,
        draft: { ...revisedDraft, strategy: 'parallel' },
      },
    })

    const staleSession = store.read({ id: ref.id, scope: 'scratch' })!
    const staleAsk = staleSession.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (staleAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(staleAsk.foundationFusion?.generation).toMatchObject({
      stale: true,
      lockedCandidateIds: [pinnedCandidate.id, replacements[0]!.id],
    })

    const unpinned = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'toggle-lock',
        messageId: message.id,
        questionId: ask.questionId,
        revision: staleAsk.revision,
        optionId: pinnedCandidate.id,
      },
    })
    const unpinnedAsk = unpinned.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (unpinnedAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(unpinnedAsk.foundationFusion?.generation?.lockedCandidateIds).toEqual([
      replacements[0]!.id,
    ])
  })

  it('keeps the last Fusion deck but marks it stale when original-card reroll removes its sources', async () => {
    const ref = await handlers.createScratch({})
    const originalOptions = [
      { id: 'a', slotId: 'slot-1', label: '记忆', description: '失去记忆', consequence: '关系断裂' },
      { id: 'b', slotId: 'slot-2', label: '身份', description: '失去身份', consequence: '无法回归' },
      { id: 'c', slotId: 'slot-3', label: '寿命', description: '消耗寿命', consequence: '结局倒计时' },
    ]
    const fusionCandidates = [{
      id: 'fusion-a',
      structureLabel: '因果闭环',
      label: '记忆倒计时',
      description: '记忆流失会加速寿命倒计时',
      consequence: '越接近终局越无法记住初衷',
    }, {
      id: 'fusion-b',
      structureLabel: '阶段递进',
      label: '遗忘余寿',
      description: '先失去记忆，再用寿命换回关键片段',
      consequence: '每次取回都缩短结局期限',
    }, {
      id: 'fusion-c',
      structureLabel: '主从嫁接',
      label: '寿命记账',
      description: '以寿命为核心规则，记忆决定扣除额度',
      consequence: '亲密关系成为最昂贵的记忆',
    }]
    const rerolledOptions = [
      { id: 'a2', slotId: 'slot-1', label: '声名', description: '失去社会声名', consequence: '同盟不再信任' },
      { id: 'b2', slotId: 'slot-2', label: '血缘', description: '失去血缘身份', consequence: '家族无法识别' },
      { id: 'c2', slotId: 'slot-3', label: '感官', description: '失去一种感官', consequence: '战斗能力持续衰减' },
    ]
    const results: AgentRuntimeResult[] = [{
      content: '',
      sessionId: 'fusion-reroll-start',
      toolCalls: [{
        type: 'toolCall',
        id: 'fusion-reroll-ask',
        name: 'ask_user_question',
        arguments: {
          mode: 'new',
          questionId: 'cost-fusion-reroll',
          anchorKey: 'irreversible_cost',
          question: '不可逆代价如何形成长线？',
          options: originalOptions,
        },
      }],
    }, {
      content: '',
      sessionId: 'fusion-reroll-generation',
      toolCalls: [{
        type: 'toolCall',
        id: 'fusion-reroll-generation-tool',
        name: 'submit_foundation_fusion',
        arguments: {
          questionId: 'cost-fusion-reroll',
          revision: 2,
          candidates: fusionCandidates,
        },
      }],
    }, {
      content: '',
      sessionId: 'fusion-reroll-new-originals',
      toolCalls: [{
        type: 'toolCall',
        id: 'fusion-reroll-tool',
        name: 'ask_user_question',
        arguments: {
          mode: 'reroll',
          questionId: 'cost-fusion-reroll',
          revision: 3,
          replacements: rerolledOptions,
        },
      }],
    }]
    pipelineHost.buildAgentRuntime = () => ({
      execute: vi.fn(),
      stream: vi.fn(async (): Promise<AgentRuntimeResult> => results.shift()!),
    })

    const started = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'start' },
    })
    const current = started.foundationInterview!.currentQuestion!
    const message = started.messages.find((candidate) => candidate.id === current.messageId)!
    const original = message.segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (original.kind !== 'askQuestion') throw new Error('expected Ask segment')
    const draft = {
      sourceOptionIds: ['a', 'c'],
      strategy: 'causal' as const,
    }
    const generated = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'generate-fusion',
        messageId: message.id,
        questionId: original.questionId,
        revision: original.revision,
        draft,
      },
    })
    const generatedAsk = generated.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (generatedAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(generatedAsk.foundationFusion?.generation?.stale).toBe(false)

    const rerolled = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'reroll',
        messageId: message.id,
        questionId: generatedAsk.questionId,
        revision: generatedAsk.revision,
        tags: ['代价不足'],
      },
    })
    const rerolledAsk = rerolled.messages
      .find((candidate) => candidate.id === message.id)!
      .segments!.find((candidate) => candidate.kind === 'askQuestion')!
    if (rerolledAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(rerolledAsk.options).toEqual(rerolledOptions)
    expect(rerolledAsk.foundationFusion).toMatchObject({
      draft: { sourceOptionIds: [], strategy: 'causal' },
      generation: {
        generation: 1,
        candidates: fusionCandidates,
        stale: true,
      },
    })
  })

  it('locks one card and rerolls only the unlocked slot identities', async () => {
    const ref = await handlers.createScratch({})
    providerStore.list = () => [
      { id: 'provider-1', defaultModel: 'gpt-mock', temperature: 0.7 },
      { id: 'provider-2', defaultModel: 'other-model', temperature: 0.5 },
    ]
    const results: AgentRuntimeResult[] = [
      {
        content: '',
        sessionId: 'grill-first',
        toolCalls: [{
          type: 'toolCall',
          id: 'ask-1',
          name: 'ask_user_question',
          arguments: {
            mode: 'new',
            questionId: 'cost-1',
            anchorKey: 'irreversible_cost',
            question: '不可逆代价是什么？',
            options: [
              { id: 'a', slotId: 'slot-1', label: '记忆', description: '失去记忆', consequence: '关系断裂' },
              { id: 'b', slotId: 'slot-2', label: '身份', description: '失去身份', consequence: '无法回归' },
              { id: 'c', slotId: 'slot-3', label: '寿命', description: '消耗寿命', consequence: '结局倒计时' },
            ],
          },
        }],
      },
      {
        content: '',
        sessionId: 'grill-reroll',
        tokens: { prompt: 50, completion: 16 },
        toolCalls: [{
          type: 'toolCall',
          id: 'reroll-1',
          name: 'ask_user_question',
          arguments: {
            mode: 'reroll',
            questionId: 'cost-1',
            revision: 2,
            replacements: [
              {
                id: 'b2',
                slotId: 'slot-2',
                label: '债务继承',
                description: '每次胜利把债务转给亲近者',
                consequence: '越成功越会伤害同盟',
              },
              {
                id: 'c2',
                slotId: 'slot-3',
                label: '神性侵蚀',
                description: '每次使用力量失去一种人类欲望',
                consequence: '终局可能不再理解自己守护的人',
              },
            ],
          },
        }],
      },
    ]
    let resolveConcurrent!: (result: AgentRuntimeResult) => void
    const concurrentResult = new Promise<AgentRuntimeResult>((resolve) => {
      resolveConcurrent = resolve
    })
    const stream = vi.fn(async (): Promise<AgentRuntimeResult> =>
      results.shift() ?? concurrentResult)
    pipelineHost.buildAgentRuntime = () => ({
      execute: vi.fn(),
      stream,
    })
    const started = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'start' },
    })
    const current = started.foundationInterview!.currentQuestion!
    const message = started.messages.find((candidate) => candidate.id === current.messageId)!
    const original = message.segments!.find((segment) => segment.kind === 'askQuestion')!
    if (original.kind !== 'askQuestion') throw new Error('expected Ask segment')
    await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'toggle-lock',
        messageId: message.id,
        questionId: original.questionId,
        revision: original.revision,
        optionId: 'a',
      },
    })
    const rerolled = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'reroll',
        messageId: message.id,
        questionId: original.questionId,
        revision: original.revision,
        tags: ['代价不足'],
      },
    })
    const updatedMessage = rerolled.messages.find((candidate) => candidate.id === message.id)!
    const updated = updatedMessage.segments!.find((segment) => segment.kind === 'askQuestion')!
    if (updated.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(updated.revision).toBe(2)
    expect(updated.options.map((option) => option.id)).toEqual(['a', 'b2', 'c2'])
    expect(updated.lockedOptionIds).toEqual(['a'])
    expect(rerolled.foundationInterview?.negativePreferences).toContain('代价不足')

    const concurrentReroll = handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'reroll',
        messageId: message.id,
        questionId: updated.questionId,
        revision: updated.revision,
        tags: ['太跳脱'],
      },
    })
    await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(3))
    await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'toggle-lock',
        messageId: message.id,
        questionId: updated.questionId,
        revision: updated.revision,
        optionId: 'b2',
      },
    })
    resolveConcurrent({
      content: '',
      sessionId: 'grill-concurrent-reroll',
      tokens: { prompt: 42, completion: 12 },
      toolCalls: [{
        type: 'toolCall',
        id: 'reroll-concurrent',
        name: 'ask_user_question',
        arguments: {
          mode: 'reroll',
          questionId: 'cost-1',
          revision: 3,
          replacements: [{
            id: 'c3',
            slotId: 'slot-3',
            label: '神性追偿',
            description: '每次胜利都留下神性债务',
            consequence: '终局必须集中清算',
          }],
        },
      }],
    })
    const afterConcurrent = await concurrentReroll
    const afterConcurrentMessage = afterConcurrent.messages.find((candidate) => candidate.id === message.id)!
    const preserved = afterConcurrentMessage.segments!.find((segment) => segment.kind === 'askQuestion')!
    if (preserved.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(preserved.options.map((option) => option.id)).toEqual(['a', 'b2', 'c2'])
    expect(preserved.lockedOptionIds).toEqual(['a', 'b2'])
    expect(afterConcurrent.foundationInterview?.status).toBe('error')

    results.push({
      content: '',
      sessionId: 'grill-invalid-reroll',
      toolCalls: [{
        type: 'toolCall',
        id: 'reroll-invalid',
        name: 'ask_user_question',
        arguments: {
          mode: 'reroll',
          questionId: 'cost-1',
          revision: 3,
          replacements: [{
            id: 'wrong',
            slotId: 'slot-locked-or-unknown',
            label: '非法覆盖',
            description: '不属于请求的 slot',
            consequence: '不应落盘',
          }],
        },
      }],
    })
    const afterInvalid = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'reroll',
        messageId: message.id,
        questionId: updated.questionId,
        revision: updated.revision,
        tags: ['太常规'],
      },
    })
    const afterInvalidMessage = afterInvalid.messages.find((candidate) => candidate.id === message.id)!
    const afterInvalidAsk = afterInvalidMessage.segments!.find((segment) => segment.kind === 'askQuestion')!
    if (afterInvalidAsk.kind !== 'askQuestion') throw new Error('expected Ask segment')
    expect(afterInvalidAsk.options.map((option) => option.id)).toEqual(['a', 'b2', 'c2'])
    expect(afterInvalidAsk.lockedOptionIds).toEqual(['a', 'b2'])
    expect(afterInvalid.foundationInterview?.status).toBe('error')

    const switched = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'switch-model',
        modelOverride: 'provider-2::other-model',
        confirmed: true,
      },
    })
    expect(switched.foundationInterview?.model).toMatchObject({
      providerId: 'provider-2',
      modelSlug: 'other-model',
    })
    expect(switched.foundationInterview?.usageLineages).toHaveLength(2)
    expect(switched.foundationInterview?.usageLineages[0]?.usage.calls).toBeGreaterThan(0)
    expect(switched.foundationInterview?.usageLineages[1]?.usage.calls).toBe(0)
  })

  it('discards a Brief result when the live ledger changes during generation and retains the old Brief', async () => {
    const ref = await handlers.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const base = createFoundationInterview({
      messages: session.messages,
      providerId: 'provider-1',
      modelSlug: 'gpt-mock',
    })
    const anchors = Object.fromEntries(FOUNDATION_ANCHOR_KEYS.map((key, index) => [key, {
      ...base.anchors[key],
      status: 'custom' as const,
      customText: `旧决定 ${index + 1}`,
    }])) as FoundationInterviewV1['anchors']
    const prepared = { ...base, anchors }
    const oldBrief = createFoundationBrief(prepared, {
      sourceSummary: '旧来源摘要',
      narrativeSummary: '旧连贯摘要',
    })
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: {
        ...prepared,
        status: 'ready',
        briefDraft: oldBrief,
        interactionMode: {
          kind: 'brief_review',
          briefCreatedAt: oldBrief.createdAt,
          pendingAnchorKeys: [],
        },
      },
    })
    pipelineHost.buildAgentRuntime = () => ({
      execute: vi.fn(),
      stream: vi.fn(async (): Promise<AgentRuntimeResult> => {
        const live = store.read({ id: ref.id, scope: 'scratch' })!
        store.setFoundationInterview({
          id: ref.id,
          scope: 'scratch',
          interview: {
            ...live.foundationInterview!,
            anchors: {
              ...live.foundationInterview!.anchors,
              premise_hook: {
                ...live.foundationInterview!.anchors.premise_hook,
                customText: '生成期间写入的新决定',
              },
            },
          },
        })
        return {
          content: '',
          sessionId: 'brief-cas',
          tokens: { prompt: 30, completion: 8 },
          toolCalls: [{
            type: 'toolCall',
            id: 'brief-cas-submit',
            name: 'submit_foundation_brief_v3',
            arguments: {
              synthesis: {
                projectDefinition: {
                  text: '不应落盘的新项目定义',
                  decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
                },
                coherenceClaims: [],
                serializationLogic: {
                  repeatableLoop: {
                    text: '不应落盘的循环',
                    decisionRefs: [{ kind: 'anchor', key: 'conflict_mechanism' }],
                  },
                  escalationPath: {
                    text: '不应落盘的升级',
                    decisionRefs: [{ kind: 'anchor', key: 'escalation_engine' }],
                  },
                },
                terminalPromise: {
                  text: '不应落盘的终局',
                  decisionRefs: [{ kind: 'anchor', key: 'emotional_promise' }],
                },
                weakLinks: [],
              },
            },
          }],
        }
      }),
    })

    const result = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })
    expect(result.foundationInterview?.anchors.premise_hook.customText)
      .toBe('生成期间写入的新决定')
    expect(result.foundationInterview?.briefDraft).toEqual(oldBrief)
    expect(result.foundationInterview?.error).toContain('本次结果已丢弃')
    expect(result.foundationInterview?.status).toBe('ready')
  })

  it('keeps a ready V2 Brief readable when switching to a new cache lineage', async () => {
    const ref = await handlers.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const interview = createFoundationInterview({
      messages: session.messages,
      providerId: 'provider-1',
      modelSlug: 'gpt-mock',
    })
    const brief = createFoundationBriefV2(
      interview,
      { sourceSummary: '来源', narrativeSummary: '摘要' },
      [],
      foundationBriefBasisFingerprint(interview, session.messages),
    )
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: { ...interview, status: 'ready', briefDraft: brief },
    })
    const providers = [
      { id: 'provider-1', defaultModel: 'gpt-mock', temperature: 0.7 },
      { id: 'provider-2', defaultModel: 'other-model', temperature: 0.4 },
    ]
    handlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: {
        getActive: () => providers[0]!,
        list: () => providers,
      } as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })

    const switched = await handlers.foundationCommand({
      sessionId: ref.id,
      command: {
        kind: 'switch-model',
        modelOverride: 'provider-2::other-model',
        confirmed: true,
      },
    })
    expect(switched.foundationInterview?.briefDraft).toMatchObject({
      version: 2,
      reviewState: 'needs_review',
      unresolvedCommentIds: [],
    })
    expect(store.read({ id: ref.id, scope: 'scratch' })?.foundationInterview?.model)
      .toMatchObject({ providerId: 'provider-2', modelSlug: 'other-model' })
  })

  it('rejects overlapping Foundation Brief generations before a late result can overwrite state', async () => {
    const ref = await handlers.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const baseInterview = createFoundationInterview({
      messages: session.messages,
      providerId: 'provider-1',
      modelSlug: 'gpt-mock',
    })
    const interview = {
      ...baseInterview,
      anchors: {
        ...baseInterview.anchors,
        premise_hook: {
          ...baseInterview.anchors.premise_hook,
          status: 'custom' as const,
          customText: '已确认的前提钩子',
        },
      },
    }
    store.setFoundationInterview({ id: ref.id, scope: 'scratch', interview })
    let resolveFirst!: (result: AgentRuntimeResult) => void
    const firstResult = new Promise<AgentRuntimeResult>((resolve) => {
      resolveFirst = resolve
    })
    pipelineHost.buildAgentRuntime = () => ({
      execute: vi.fn(),
      stream: vi.fn(() => firstResult),
    })

    const first = handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })
    await expect(handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })).rejects.toThrow(/已有模型调用进行中/)
    resolveFirst({
      content: '',
      sessionId: 'brief-first',
      tokens: { prompt: 10, completion: 4 },
      toolCalls: [{
        type: 'toolCall',
        id: 'brief-first-submit',
        name: 'submit_foundation_brief_v3',
        arguments: makeFoundationBriefV3Arguments({ projectDefinition: '前提钩子已经确认。' }),
      }],
    })
    await expect(first).resolves.toMatchObject({
      foundationInterview: { status: 'ready' },
    })
  })

  it('rejects grounding an ambiguous comment with its currently selected card', async () => {
    const ref = await handlers.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const base = createFoundationInterview({
      messages: session.messages,
      providerId: 'provider-1',
      modelSlug: 'gpt-mock',
    })
    const segment: AskQuestionSegment = {
      kind: 'askQuestion',
      toolCallId: 'tool-selected-grounding',
      questionId: 'question-selected-grounding',
      interviewId: base.id,
      anchorKey: 'premise_hook',
      question: '选择前提钩子',
      options: [
        { id: 'a', label: '调查旧档', description: '调查神籍司旧档', consequence: '失去身份' },
        { id: 'b', label: '逃祭活牲', description: '从祭典逃生', consequence: '持续被追捕' },
        { id: 'c', label: '失格神官', description: '追查同僚', consequence: '反复重演旧案' },
      ],
      allowFreeform: true,
      allowSkip: true,
      allowCancel: true,
      revision: 1,
      state: 'waiting',
    }
    const response = { kind: 'option' as const, optionId: 'b', note: '照之前那个处理' }
    let archive = archiveFoundationQuestion(base.evidenceArchive!, segment)
    archive = archiveFoundationDecision(archive, {
      segment,
      response,
      decisionId: 'anchor:premise_hook',
      reason: response.note,
    })
    const answered = recordFoundationResponse({
      ...base,
      evidenceArchive: archive,
      currentQuestion: {
        messageId: 'assistant-selected-grounding',
        questionId: segment.questionId,
        revision: segment.revision,
      },
    }, segment, response)
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: { ...answered, status: 'ready' },
    })
    const selectedCard = archive.artifacts.find((artifact) =>
      artifact.kind === 'card' && artifact.optionId === 'b')!
    const selectedRef = readFoundationEvidence(archive, [selectedCard.artifactId])[0]!.ref
    const invalidFinal = {
      content: '',
      sessionId: 'brief-selected-grounding-final',
      tokens: { prompt: 12, completion: 4 },
      toolCalls: [{
        type: 'toolCall' as const,
        id: 'submit-selected-grounding',
        name: 'resolve_foundation_comments_v3',
        arguments: makeFoundationCommentResolutionsV3Arguments([
          {
            commentId: 'anchor:premise_hook',
            commentHash: foundationContentHash(response.note),
            status: 'grounded',
            interpretation: '模型猜测作者指当前卡',
            canonicalSupplement: '把当前卡扩成另一个设定',
            evidenceRefs: [selectedRef],
          },
        ]),
      }],
    } satisfies AgentRuntimeResult
    const results: AgentRuntimeResult[] = [{
      content: '',
      sessionId: 'brief-selected-grounding-read',
      tokens: { prompt: 10, completion: 2 },
      toolCalls: [{
        type: 'toolCall',
        id: 'read-selected-grounding',
        name: 'read_foundation_evidence',
        arguments: { artifactIds: [selectedCard.artifactId] },
      }],
    }, invalidFinal, invalidFinal]
    pipelineHost.buildAgentRuntime = () => ({
      execute: vi.fn(),
      stream: vi.fn(async () => results.shift()!),
    })

    const result = await handlers.foundationCommand({
      sessionId: ref.id,
      command: { kind: 'generate-brief' },
    })
    expect(result.foundationInterview?.status).toBe('error')
    expect(result.foundationInterview?.briefDraft).toBeUndefined()
    expect(result.foundationInterview?.error).toContain('当前 comment 与选中决定之外的证据')
  })
})

describe('Ship 1 auto session title', () => {
  let tmp: string
  let store: SessionStore
  let bus: EventBus
  let broadcast: ReturnType<typeof vi.fn>
  let providerStore: {
    getActive: () => {
      id: string
      defaultModel: string
      temperature: number
      kind?: 'preset' | 'custom'
      models?: ReadonlyArray<{
        slug: string
        capabilities?: string[]
        metadataStatus?: 'complete' | 'partial'
      }>
    } | null
  }
  let pipelineHost: { buildAgentRuntime: (bus: EventBus) => AgentRuntime }
  let handlers: SessionHandlers

  const plainProvider = { id: 'provider-1', defaultModel: 'gpt-mock', temperature: 0.7 }
  const toolCapableProvider = {
    id: 'provider-1',
    defaultModel: 'gpt-mock',
    temperature: 0.7,
    kind: 'preset' as const,
    models: [{ slug: 'gpt-mock', capabilities: ['工具'], metadataStatus: 'complete' as const }],
  }

  function makeTurnRuntime(input: {
    reply: string
    execute: AgentRuntime['execute']
  }): { execute: ReturnType<typeof vi.fn>; stream: ReturnType<typeof vi.fn> } {
    const stream = vi.fn(async (
      _req: AgentRuntimeRequest,
      callbacks: AgentRuntimeStreamCallbacks,
    ): Promise<AgentRuntimeResult> => {
      callbacks.onTextDelta?.(input.reply)
      return { content: input.reply, sessionId: 'mock-session-stream' }
    })
    return { execute: vi.fn(input.execute), stream }
  }

  async function flushMicrotasks(times = 20): Promise<void> {
    for (let i = 0; i < times; i++) await Promise.resolve()
  }

  beforeEach(() => {
    ipcHandlers.clear()
    tmp = mkdtempSync(join(tmpdir(), 'muses-autotitle-test-'))
    store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    bus = new EventBus()
    broadcast = vi.fn()
    providerStore = { getActive: () => plainProvider }
    pipelineHost = { buildAgentRuntime: () => makeMockRuntime() }
    handlers = new SessionHandlers({
      store,
      bookManager: { getCurrent: () => null } as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('fires a one-shot title call after the first ok finalize (raw streaming path)', async () => {
    const ref = await handlers.createScratch({})
    const { execute, stream } = makeTurnRuntime({
      reply: '好的，我们来分析这个开头。',
      execute: async (): Promise<AgentRuntimeResult> => ({
        content: '龙族复仇计划',
        sessionId: 'title-call',
      }),
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))

    await handlers.appendMessage({ sessionId: ref.id, text: '帮我分析这个开头' })

    // The title call is fire-and-forget, but the execute() invocation itself
    // happens synchronously within the turn.
    expect(execute).toHaveBeenCalledTimes(1)
    const titleReq = execute.mock.calls[0]![0] as AgentRuntimeRequest
    expect(titleReq.agent).toBe('chat')
    expect(titleReq.tools).toBeUndefined()
    expect(titleReq.messages[0]).toMatchObject({ role: 'system' })
    expect(titleReq.messages[0]!.content).toContain('标题')
    expect(titleReq.messages.at(-1)!.content).toContain('帮我分析这个开头')
    expect(titleReq.messages.at(-1)!.content).toContain('好的，我们来分析这个开头。')
    expect(titleReq.route).toMatchObject({ provider: 'provider-1', model: 'gpt-mock' })

    await vi.waitFor(() => {
      expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('龙族复仇计划')
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.titleAuto).toBe(false)
    expect(broadcast).toHaveBeenCalledWith('event:session-updated', expect.objectContaining({
      id: ref.id,
      ref: expect.objectContaining({ title: '龙族复仇计划' }),
    }))
  })

  it('fires the title call on the orchestrator (tools) finalize path too', async () => {
    providerStore.getActive = () => toolCapableProvider
    const ref = await handlers.createScratch({})
    const { execute, stream } = makeTurnRuntime({
      reply: 'orchestrator reply',
      execute: async (): Promise<AgentRuntimeResult> => ({
        content: '工具路径标题',
        sessionId: 'title-call',
      }),
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))

    await handlers.appendMessage({ sessionId: ref.id, text: 'tools turn' })

    // Sanity: the tools path really ran (stream received tool definitions).
    expect(stream).toHaveBeenCalled()
    expect((stream.mock.calls[0]![0] as AgentRuntimeRequest).tools).toBeDefined()
    // The only execute() call is the auto-title one-shot.
    expect(execute).toHaveBeenCalledTimes(1)
    expect((execute.mock.calls[0]![0] as AgentRuntimeRequest).tools).toBeUndefined()
    await vi.waitFor(() => {
      expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('工具路径标题')
    })
  })

  it('does NOT fire when the user renamed the session before the first finalize', async () => {
    const ref = await handlers.createScratch({})
    await handlers.rename({ id: ref.id, title: '手动标题' })
    const { execute, stream } = makeTurnRuntime({
      reply: 'reply',
      execute: async (): Promise<AgentRuntimeResult> => ({ content: '机器标题', sessionId: 't' }),
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))

    await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })

    expect(execute).not.toHaveBeenCalled()
    expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('手动标题')
  })

  it('a rename landing while the title call is in flight still wins (write-time guard)', async () => {
    const ref = await handlers.createScratch({})
    let resolveTitle: ((result: AgentRuntimeResult) => void) | undefined
    const { execute, stream } = makeTurnRuntime({
      reply: 'reply',
      execute: (): Promise<AgentRuntimeResult> => new Promise((resolve) => {
        resolveTitle = resolve
      }),
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))

    await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })
    // The title call is now in flight; the user renames before it resolves.
    expect(execute).toHaveBeenCalledTimes(1)
    await handlers.rename({ id: ref.id, title: '用户定名' })
    resolveTitle!({ content: '机器标题', sessionId: 't' })
    await flushMicrotasks()

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('用户定名')
    expect(session.titleAuto).toBe(false)
  })

  it('keeps the placeholder when the title call fails, and never auto-retries', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const ref = await handlers.createScratch({})
      const { execute, stream } = makeTurnRuntime({
        reply: 'reply one',
        execute: async (): Promise<AgentRuntimeResult> => {
          throw new Error('llm down')
        },
      })
      pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))

      await handlers.appendMessage({ sessionId: ref.id, text: '原始占位标题' })
      expect(execute).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalled())

      const after = store.read({ id: ref.id, scope: 'scratch' })!
      expect(after.title).toBe('原始占位标题')
      expect(after.titleAuto).toBe(true)

      // One-shot: the next ok finalize must NOT fire another title call.
      await handlers.appendMessage({ sessionId: ref.id, text: '第二条消息' })
      expect(execute).toHaveBeenCalledTimes(1)
      expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('原始占位标题')
    } finally {
      consoleError.mockRestore()
    }
  })

  it('keeps the placeholder when the model returns only quotes/punctuation/whitespace', async () => {
    const ref = await handlers.createScratch({})
    const { execute, stream } = makeTurnRuntime({
      reply: 'reply',
      execute: async (): Promise<AgentRuntimeResult> => ({
        content: '「」\n这里是解释废话',
        sessionId: 't',
      }),
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))

    await handlers.appendMessage({ sessionId: ref.id, text: '原占位' })
    expect(execute).toHaveBeenCalledTimes(1)
    await flushMicrotasks()

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('原占位')
    expect(session.titleAuto).toBe(true)
  })

  it('sanitizes noisy model output before persisting (wrappers + explanation lines)', async () => {
    const ref = await handlers.createScratch({})
    const { execute, stream } = makeTurnRuntime({
      reply: 'reply',
      execute: async (): Promise<AgentRuntimeResult> => ({
        content: '「龙族复仇计划」。\n这是一个关于复仇的故事',
        sessionId: 't',
      }),
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))

    await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })

    await vi.waitFor(() => {
      expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('龙族复仇计划')
    })
  })

  it('never fires for sessions without titleAuto (explicit creation title = manual)', async () => {
    const ref = await handlers.createScratch({ title: '我的设定讨论' })
    const { execute, stream } = makeTurnRuntime({
      reply: 'reply',
      execute: async (): Promise<AgentRuntimeResult> => ({ content: '机器标题', sessionId: 't' }),
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => ({ execute, stream }))

    await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })

    expect(execute).not.toHaveBeenCalled()
    expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('我的设定讨论')
  })
})

describe('Ship 3 finish status on finalized messages', () => {
  let tmp: string
  let store: SessionStore
  let bus: EventBus
  let broadcast: ReturnType<typeof vi.fn>
  let providerStore: {
    getActive: () => {
      id: string
      defaultModel: string
      temperature: number
      kind?: 'preset' | 'custom'
      models?: ReadonlyArray<{
        slug: string
        capabilities?: string[]
        metadataStatus?: 'complete' | 'partial'
      }>
    } | null
  }
  let pipelineHost: { buildAgentRuntime: (bus: EventBus) => AgentRuntime }
  let handlers: SessionHandlers

  const plainProvider = { id: 'provider-1', defaultModel: 'gpt-mock', temperature: 0.7 }
  const toolCapableProvider = {
    id: 'provider-1',
    defaultModel: 'gpt-mock',
    temperature: 0.7,
    kind: 'preset' as const,
    models: [{ slug: 'gpt-mock', capabilities: ['工具'], metadataStatus: 'complete' as const }],
  }

  function makeRuntime(result: AgentRuntimeResult): {
    execute: ReturnType<typeof vi.fn>
    stream: ReturnType<typeof vi.fn>
  } {
    const stream = vi.fn(async (
      _req: AgentRuntimeRequest,
      callbacks: AgentRuntimeStreamCallbacks,
    ): Promise<AgentRuntimeResult> => {
      callbacks.onTextDelta?.(result.content)
      return result
    })
    // The only execute() call a chat turn makes is the Ship-1 auto-title
    // one-shot; give it a benign title so it stays silent.
    const execute = vi.fn(async (): Promise<AgentRuntimeResult> => ({
      content: '机器标题',
      sessionId: 'title-call',
    }))
    return { execute, stream }
  }

  beforeEach(() => {
    ipcHandlers.clear()
    tmp = mkdtempSync(join(tmpdir(), 'muses-finish-test-'))
    store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    bus = new EventBus()
    broadcast = vi.fn()
    providerStore = { getActive: () => plainProvider }
    pipelineHost = { buildAgentRuntime: () => makeMockRuntime() }
    handlers = new SessionHandlers({
      store,
      bookManager: { getCurrent: () => null } as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('raw streaming path: degraded+length result lands finish on the finalized message', async () => {
    const ref = await handlers.createScratch({})
    pipelineHost.buildAgentRuntime = vi.fn(() => makeRuntime({
      content: 'truncated reply',
      sessionId: 'mock-session-length',
      status: 'degraded',
      stopReason: 'length',
    }))

    const result = await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })

    expect(result.assistantMsg.pending).toBe(false)
    expect(result.assistantMsg.finish).toEqual({ status: 'length', stopReason: 'length' })
    // Persisted: a fresh read from disk carries the same finish.
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const persisted = session.messages.find((m) => m.id === result.assistantMsg.id)!
    expect(persisted.finish).toEqual({ status: 'length', stopReason: 'length' })
  })

  it('raw streaming path: degraded with a non-length stopReason maps to degraded finish', async () => {
    const ref = await handlers.createScratch({})
    pipelineHost.buildAgentRuntime = vi.fn(() => makeRuntime({
      content: '',
      sessionId: 'mock-session-silent',
      status: 'degraded',
      stopReason: 'silent_failure',
    }))

    const result = await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })

    expect(result.assistantMsg.finish).toEqual({ status: 'degraded', stopReason: 'silent_failure' })
  })

  it('raw streaming path: a clean result writes no finish field', async () => {
    const ref = await handlers.createScratch({})
    pipelineHost.buildAgentRuntime = vi.fn(() => makeRuntime({
      content: 'full reply',
      sessionId: 'mock-session-ok',
    }))

    const result = await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })

    expect(result.assistantMsg.pending).toBe(false)
    expect(result.assistantMsg.finish).toBeUndefined()
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const persisted = session.messages.find((m) => m.id === result.assistantMsg.id)!
    expect(persisted.finish).toBeUndefined()
  })

  it('orchestrator (tools) path: the final runtime result status lands finish', async () => {
    providerStore.getActive = () => toolCapableProvider
    const ref = await handlers.createScratch({})
    const runtime = makeRuntime({
      content: 'orchestrator truncated',
      sessionId: 'mock-session-tools',
      status: 'degraded',
      stopReason: 'length',
    })
    pipelineHost.buildAgentRuntime = vi.fn(() => runtime)

    const result = await handlers.appendMessage({ sessionId: ref.id, text: 'tools turn' })

    // Sanity: the tools path really ran (stream received tool definitions).
    expect((runtime.stream.mock.calls[0]![0] as AgentRuntimeRequest).tools).toBeDefined()
    expect(result.assistantMsg.finish).toEqual({ status: 'length', stopReason: 'length' })
  })

  it('orchestrator (tools) path: a clean final result writes no finish field', async () => {
    providerStore.getActive = () => toolCapableProvider
    const ref = await handlers.createScratch({})
    pipelineHost.buildAgentRuntime = vi.fn(() => makeRuntime({
      content: 'orchestrator full reply',
      sessionId: 'mock-session-tools-ok',
    }))

    const result = await handlers.appendMessage({ sessionId: ref.id, text: 'tools turn' })

    expect(result.assistantMsg.finish).toBeUndefined()
  })
})
