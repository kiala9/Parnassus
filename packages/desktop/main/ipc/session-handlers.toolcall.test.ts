import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from '../sessions/session-store'
import {
  EventBus,
  MockAgentRuntime,
  type AgentRuntimeRequest,
} from '@muses/writing-core'
import { emptyRuntimeState, type CodexEntry, type RuntimeState, type RuntimeStateDelta } from '@muses/writing-contracts'

type IpcHandler = (event: unknown, input: unknown) => unknown | Promise<unknown>

const ipcMainMock = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  handle(channel: string, fn: IpcHandler): void {
    this.handlers.set(channel, fn)
  },
  reset(): void {
    this.handlers.clear()
  },
  async invoke(channel: string, input?: unknown): Promise<unknown> {
    const fn = this.handlers.get(channel)
    if (!fn) throw new Error('no handler: ' + channel)
    return fn({}, input)
  },
}))

const bookManagerMock = vi.hoisted(() => ({
  getCurrent: vi.fn((): unknown => null),
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (channel: string, fn: IpcHandler) => ipcMainMock.handle(channel, fn) },
}))

vi.mock('../book/book-manager', () => ({ bookManager: bookManagerMock }))

import { dispatchStandalone, wireSessionHandlers } from './session-handlers'

describe('session-handlers orchestrator tool-call gate', () => {
  let tmp: string

  beforeEach(() => {
    ipcMainMock.reset()
    bookManagerMock.getCurrent.mockReset()
    tmp = mkdtempSync(join(tmpdir(), 'muses-toolcall-test-'))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  async function runApprovedToolCall(input: {
    name: string
    args: Record<string, unknown>
    currentBook?: unknown
  }): Promise<{ assistantText: string; requests: AgentRuntimeRequest[] }> {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'provider-1',
      defaultModel: 'gpt-mock',
      temperature: 0.7,
      kind: 'custom' as const,
      baseURL: 'https://example.test/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk-test',
      models: [{ slug: 'gpt-mock', name: 'GPT Mock', enabled: true, capabilities: [] }],
    }
    const providerStore = {
      getActive: () => provider,
      list: () => [provider],
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: `call-${input.name}`,
              name: input.name,
              arguments: input.args,
            },
          ],
        }
      }
      return {
        content: req.messages.at(-1)?.content ?? '',
        sessionId: 's',
      }
    })
    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        queueMicrotask(() => {
          void ipcMainMock.invoke('chat:resolve-tool-call', {
            toolCallId: (payload as { toolCallId: string }).toolCallId,
            decision: 'approve',
          })
        })
      }
    })

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => input.currentBook ?? null } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus,
      broadcast: broadcast as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    const appended = await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: `run ${input.name}`,
    })
    return {
      assistantText: (appended as { assistantMsg: { content: string } }).assistantMsg.content,
      requests,
    }
  }

  function plannerRuntimeState(): RuntimeState {
    return {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 8 },
      bookBible: {
        storyFrame: '灵脉纪元',
        volumeMap: '',
        roles: '',
        bookRules: '',
        rawPendingHooks: '',
      },
    }
  }

  function plannerOutputFor(chapter: number) {
    return {
      body: `OUTLINE planner ${chapter}`,
      frontmatter: {
        chapter,
        goal: `g${chapter}`,
        isGoldenOpening: false,
        threadRefs: [],
      },
    }
  }

  function bookManagerForPipeline(pipeline: unknown) {
    return {
      getCurrent: () => ({
        summary: { path: join(tmp, 'book'), bookId: 'b1' },
        pipeline,
        codexStore: { list: () => [] },
      }),
    }
  }

  it('surfaces a plan proposal, dispatches on approval, feeds result, and finalizes the resumed assistant text', async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'provider-1',
      defaultModel: 'gpt-mock',
      temperature: 0.7,
      kind: 'custom' as const,
      baseURL: 'https://example.test/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk-test',
      models: [{ slug: 'gpt-mock', name: 'GPT Mock', enabled: true, capabilities: [] }],
    }
    const providerStore = {
      getActive: () => provider,
      list: () => [provider],
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: 'c1',
              name: 'plan',
              arguments: { chapterRange: '51-55', brief: 'x' },
            },
          ],
        }
      }
      const lastMessage = req.messages.at(-1)?.content ?? ''
      return {
        content:
          lastMessage.includes('第 51 章：g51') && lastMessage.includes('第 55 章：g55')
            ? '细纲到位，要继续吗？'
            : 'missing tool result',
        sessionId: 's',
      }
    })
    const dispatchStandaloneMock = vi.fn(async (req: unknown) => {
      const chapter = (req as { input: { chapterNumber: number } }).input.chapterNumber
      return plannerOutputFor(chapter)
    })
    const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)
    const runtimeState = plannerRuntimeState()
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      codexStore: { list: () => [] },
      pipeline: {
        dispatchStandalone: dispatchStandaloneMock,
        applyStagedOutlineDelta,
        runtimeState: () => runtimeState,
      },
    }
    bookManagerMock.getCurrent.mockReturnValue(currentBook)

    const proposalPayloads: unknown[] = []
    const statePayloads: unknown[] = []
    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        proposalPayloads.push(payload)
        queueMicrotask(() => {
          void ipcMainMock.invoke('chat:resolve-tool-call', {
            toolCallId: (payload as { toolCallId: string }).toolCallId,
            decision: 'approve',
          })
        })
      }
      if (channel === 'event:tool-call-state') {
        statePayloads.push(payload)
      }
    })

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => currentBook } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus,
      broadcast: broadcast as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    const appended = await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: 'plan 51-55',
    })

    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]).toMatchObject({
      sessionId,
      toolCallId: 'c1',
      agent: 'planner',
      summary: expect.stringContaining('51-55'),
      args: { chapterRange: '51-55', brief: 'x' },
    })
    expect(dispatchStandaloneMock).toHaveBeenCalledTimes(5)
    const calls = dispatchStandaloneMock.mock.calls.map(([req]) => req as {
      agent: string
      stage: string
      chapter: number
      signal: AbortSignal
      input: { chapterNumber: number; userContext?: string }
    })
    expect(calls.map((c) => c.input.chapterNumber)).toEqual([51, 52, 53, 54, 55])
    expect(calls.map((c) => c.chapter)).toEqual([51, 52, 53, 54, 55])
    expect(calls.every((c) => c.agent === 'planner' && c.stage === 'planning')).toBe(true)
    expect(calls.every((c) => c.input.userContext === 'x')).toBe(true)
    expect(calls.every((c) => c.signal instanceof AbortSignal)).toBe(true)
    expect(applyStagedOutlineDelta).toHaveBeenCalledTimes(1)
    const upserts = applyStagedOutlineDelta.mock.calls[0]![0].stagedOutlineOps?.upsert ?? []
    expect(upserts.map((o) => o?.chapter)).toEqual([51, 52, 53, 54, 55])
    expect(upserts[0]).toMatchObject({
      chapter: 51,
      memo: 'OUTLINE planner 51',
      goal: 'g51',
      brief: 'x',
      status: 'staged',
      stagedAtChapter: 8,
    })
    expect(requests).toHaveLength(2)
    expect(requests[0]!.tools?.map((t) => t.name).sort()).toEqual([
      'audit',
      'getFactsAbout',
      'getProjectContext',
      'getRecentDecisions',
      'getSecrets',
      'getTasteRules',
      'oracle',
      'plan',
      'readBible',
      'readHooksNear',
      'recordClue',
      'recordDecision',
      'recordSecret',
      'recordTaste',
    ])
    expect(requests[0]!.messages[0]!.content).toContain('# 当前项目')
    expect(requests[0]!.messages[0]!.content).toContain('灵脉纪元')
    expect(requests[0]!.messages[0]!.content).toContain('plan(chapterRange, brief)')
    expect(requests[1]!.messages.at(-1)?.content).toContain('第 51 章：g51')
    expect((appended as { assistantMsg: { content: string } }).assistantMsg.content).toBe('细纲到位，要继续吗？')
    expect(statePayloads.some((p) => (p as { state?: string }).state === 'done')).toBe(true)

    const final = store.read({ id: sessionId, scope: 'scratch' })!
    const assistant = final.messages.find((m) => m.role === 'assistant')!
    expect(assistant.segments?.some((seg) => seg.kind === 'toolCall' && seg.state === 'done')).toBe(true)
  })

  it('plan single chapter stages one outline', async () => {
    const runtimeState = plannerRuntimeState()
    const dispatchStandaloneMock = vi.fn(async (req: unknown) => {
      const chapter = (req as { input: { chapterNumber: number } }).input.chapterNumber
      return plannerOutputFor(chapter)
    })
    const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)
    const out = await dispatchStandalone(
      bookManagerForPipeline({
        dispatchStandalone: dispatchStandaloneMock,
        applyStagedOutlineDelta,
        runtimeState: () => runtimeState,
      }) as never,
      'planner',
      { chapterRange: '2', brief: 'single' },
      'sess',
    )

    expect(out.ok).toBe(true)
    expect(dispatchStandaloneMock).toHaveBeenCalledTimes(1)
    expect((dispatchStandaloneMock.mock.calls[0]![0] as { input: { chapterNumber: number; userContext?: string } }).input).toMatchObject({
      chapterNumber: 2,
      userContext: 'single',
    })
    expect(applyStagedOutlineDelta).toHaveBeenCalledTimes(1)
    expect(applyStagedOutlineDelta.mock.calls[0]![0].stagedOutlineOps?.upsert[0]).toMatchObject({
      chapter: 2,
      memo: 'OUTLINE planner 2',
      goal: 'g2',
      brief: 'single',
      status: 'staged',
    })
  })

  it('records a synthetic planning run per staged chapter and links it on the progress item', async () => {
    const runtimeState = plannerRuntimeState()
    const dispatchStandaloneMock = vi.fn(async (req: unknown) => {
      const chapter = (req as { input: { chapterNumber: number } }).input.chapterNumber
      // The full planner output carries rawResponse (frontmatter + sections);
      // the synthetic run must record rawResponse, not the stripped body.
      return {
        ...plannerOutputFor(chapter),
        rawResponse: `---\nchapter: ${chapter}\ngoal: g${chapter}\n---\n## 当前任务\n做点什么`,
      }
    })
    const applyStagedOutlineDelta = vi.fn((d: RuntimeStateDelta) => runtimeState)
    const recorded: Array<{ runId: string; type: string; text?: string }> = []
    const runArchiveStore = {
      beginRun: vi.fn((meta: { runId: string }) => recorded.push({ runId: meta.runId, type: 'begin' })),
      appendEvent: vi.fn((runId: string, e: { type: string; text?: string }) =>
        recorded.push({ runId, type: e.type, ...(e.text ? { text: e.text } : {}) })),
      finalizeRun: vi.fn((rec: { runId: string }) => recorded.push({ runId: rec.runId, type: 'finalize' })),
      writeCheckpoint: vi.fn(),
    }
    const ticks: Array<Array<{ label: string; state: string; chapter?: number; runId?: string }>> = []
    const out = await dispatchStandalone(
      bookManagerForPipeline({
        dispatchStandalone: dispatchStandaloneMock,
        applyStagedOutlineDelta,
        runtimeState: () => runtimeState,
        runArchiveStore,
      }) as never,
      'planner',
      { chapterRange: '2', brief: 'x' },
      'sess',
      undefined,
      (items) => ticks.push(items.map((it) => ({ ...it }))),
    )

    expect(out.ok).toBe(true)
    const types = recorded.map((e) => e.type)
    expect(types).toEqual(
      expect.arrayContaining(['begin', 'run-started', 'stage-entered', 'delta', 'stage-exited', 'run-ended', 'finalize']),
    )
    // the delta carried the full rawResponse (frontmatter + section), not the stripped body
    const delta = recorded.find((e) => e.type === 'delta')
    expect(delta?.text).toContain('## 当前任务')
    expect(delta?.text).toContain('goal: g2')
    // synthetic runId is prefixed so handleRunsList can filter it out of history
    const runId = recorded[0]!.runId
    expect(runId.startsWith('planrun-')).toBe(true)
    // the final progress tick links the run on the chapter item and carries
    // the outline goal as the film-frame detail line (TBO Ship3 B7).
    const last = ticks.at(-1)!
    expect(last[0]).toMatchObject({ label: '第 2 章 细纲', state: 'done', chapter: 2, runId, detail: 'g2' })
  })

  it('invalid plan range returns an error without dispatching', async () => {
    const runtimeState = plannerRuntimeState()
    const dispatchStandaloneMock = vi.fn(async () => plannerOutputFor(2))
    const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)

    const out = await dispatchStandalone(
      bookManagerForPipeline({
        dispatchStandalone: dispatchStandaloneMock,
        applyStagedOutlineDelta,
        runtimeState: () => runtimeState,
      }) as never,
      'planner',
      { chapterRange: 'nope', brief: 'x' },
      'sess',
    )

    expect(out.ok).toBe(false)
    expect(out.error).toContain('bad chapterRange')
    expect(dispatchStandaloneMock).not.toHaveBeenCalled()
    expect(applyStagedOutlineDelta).not.toHaveBeenCalled()
  })

  it('plan fails loud before the chapter loop when CodexStore is missing', async () => {
    const runtimeState = plannerRuntimeState()
    const dispatchStandaloneMock = vi.fn(async () => plannerOutputFor(2))
    const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)

    const out = await dispatchStandalone(
      {
        getCurrent: () => ({
          summary: { path: join(tmp, 'book'), bookId: 'b1' },
          pipeline: {
            dispatchStandalone: dispatchStandaloneMock,
            applyStagedOutlineDelta,
            runtimeState: () => runtimeState,
          },
        }),
      } as never,
      'planner',
      { chapterRange: '2-3', brief: 'x' },
      'sess',
    )

    expect(out).toEqual({ ok: false, error: 'plan requires CodexStore' })
    expect(dispatchStandaloneMock).not.toHaveBeenCalled()
    expect(applyStagedOutlineDelta).not.toHaveBeenCalled()
  })

  it('planner timeout records a failed chapter and returns staged partial results', async () => {
    vi.useFakeTimers()
    try {
      const runtimeState = plannerRuntimeState()
      const dispatchStandaloneMock = vi.fn((req: unknown) => {
        const chapter = (req as { input: { chapterNumber: number }; signal: AbortSignal }).input.chapterNumber
        const signal = (req as { signal: AbortSignal }).signal
        if (chapter === 2) return Promise.resolve(plannerOutputFor(chapter))
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error(`aborted chapter ${chapter}`)))
        })
      })
      const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)

      const pending = dispatchStandalone(
        bookManagerForPipeline({
          dispatchStandalone: dispatchStandaloneMock,
          applyStagedOutlineDelta,
          runtimeState: () => runtimeState,
        }) as never,
        'planner',
        { chapterRange: '2-3', brief: 'x' },
        'sess',
      )

      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(180_000)
      const out = await pending

      expect(out.ok).toBe(true)
      expect(out.result).toMatchObject({
        staged: [2],
        failed: [{ chapter: 3, error: 'aborted chapter 3' }],
      })
      expect(dispatchStandaloneMock).toHaveBeenCalledTimes(2)
      expect(applyStagedOutlineDelta).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('per-chapter failure emits the failed chapter as failed with the error detail, never stuck on doing', async () => {
    const runtimeState = plannerRuntimeState()
    const dispatchStandaloneMock = vi.fn((req: unknown) => {
      const chapter = (req as { input: { chapterNumber: number } }).input.chapterNumber
      if (chapter === 3) throw new Error('planner failed 3')
      return Promise.resolve(plannerOutputFor(chapter))
    })
    const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)
    const ticks: { label: string; state: string; detail?: string }[][] = []
    const out = await dispatchStandalone(
      bookManagerForPipeline({
        dispatchStandalone: dispatchStandaloneMock,
        applyStagedOutlineDelta,
        runtimeState: () => runtimeState,
      }) as never,
      'planner',
      { chapterRange: '2-3', brief: 'x' },
      'sess',
      undefined,
      (items) => ticks.push(items.map((it) => ({ label: it.label, state: it.state, ...(it.detail ? { detail: it.detail } : {}) }))),
    )

    expect(out.ok).toBe(true)
    expect(out.result).toMatchObject({ staged: [2], failed: [{ chapter: 3 }] })
    // TBO Ship3 B7: a failed chapter surfaces in-flight as 'failed' with the
    // error line as detail — not a stuck 'doing' spinner, and no longer the
    // old honest-but-mute 'pending' reset.
    const last = ticks.at(-1)!
    expect(last).toEqual([
      { label: '第 2 章 细纲', state: 'done', detail: 'g2' },
      { label: '第 3 章 细纲', state: 'failed', detail: 'planner failed 3' },
    ])
  })

  it('per-chapter timeout marks the chapter failed (not pending) — controller abort is not a user abort', async () => {
    vi.useFakeTimers()
    try {
      const runtimeState = plannerRuntimeState()
      const dispatchStandaloneMock = vi.fn((req: unknown) => {
        const chapter = (req as { input: { chapterNumber: number }; signal: AbortSignal }).input.chapterNumber
        const signal = (req as { signal: AbortSignal }).signal
        if (chapter === 2) return Promise.resolve(plannerOutputFor(chapter))
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error(`aborted chapter ${chapter}`)))
        })
      })
      const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)
      const ticks: { state: string; detail?: string }[][] = []

      const pending = dispatchStandalone(
        bookManagerForPipeline({
          dispatchStandalone: dispatchStandaloneMock,
          applyStagedOutlineDelta,
          runtimeState: () => runtimeState,
        }) as never,
        'planner',
        { chapterRange: '2-3', brief: 'x' },
        'sess',
        undefined,
        (items) => ticks.push(items.map((it) => ({ state: it.state, ...(it.detail ? { detail: it.detail } : {}) }))),
      )

      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(180_000)
      const out = await pending

      expect(out.ok).toBe(true)
      const last = ticks.at(-1)!
      expect(last[1]).toMatchObject({ state: 'failed', detail: 'aborted chapter 3' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('user abort leaves the interrupted chapter pending — an un-run chapter is not a failure', async () => {
    const runtimeState = plannerRuntimeState()
    const chatController = new AbortController()
    const dispatchStandaloneMock = vi.fn((req: unknown) => {
      const chapter = (req as { input: { chapterNumber: number } }).input.chapterNumber
      if (chapter === 2) return Promise.resolve(plannerOutputFor(chapter))
      // user hits stop while chapter 3 is in flight
      chatController.abort()
      throw new Error('aborted by user')
    })
    const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)
    const ticks: { state: string }[][] = []
    const out = await dispatchStandalone(
      bookManagerForPipeline({
        dispatchStandalone: dispatchStandaloneMock,
        applyStagedOutlineDelta,
        runtimeState: () => runtimeState,
      }) as never,
      'planner',
      { chapterRange: '2-4', brief: 'x' },
      'sess',
      chatController.signal,
      (items) => ticks.push(items.map((it) => ({ state: it.state }))),
    )

    expect(out.ok).toBe(true)
    expect(out.result).toMatchObject({ staged: [2] })
    const last = ticks.at(-1)!
    expect(last.map((it) => it.state)).toEqual(['done', 'pending', 'pending'])
  })

  it('planner all-fail returns an error while preserving failed details', async () => {
    const runtimeState = plannerRuntimeState()
    const dispatchStandaloneMock = vi.fn((req: unknown) => {
      const chapter = (req as { input: { chapterNumber: number } }).input.chapterNumber
      throw new Error(`planner failed ${chapter}`)
    })
    const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)

    const out = await dispatchStandalone(
      bookManagerForPipeline({
        dispatchStandalone: dispatchStandaloneMock,
        applyStagedOutlineDelta,
        runtimeState: () => runtimeState,
      }) as never,
      'planner',
      { chapterRange: '2-3', brief: 'x' },
      'sess',
    )

    expect(out.ok).toBe(false)
    expect(out.error).toContain('第 2 章')
    expect(out.result).toMatchObject({
      staged: [],
      failed: [
        { chapter: 2, error: 'planner failed 2' },
        { chapter: 3, error: 'planner failed 3' },
      ],
    })
    expect(applyStagedOutlineDelta).not.toHaveBeenCalled()
  })

  it('planner staging stops before the next chapter when the chat signal aborts', async () => {
    const runtimeState = plannerRuntimeState()
    const chatController = new AbortController()
    const dispatchStandaloneMock = vi.fn(async (req: unknown) => {
      const chapter = (req as { input: { chapterNumber: number } }).input.chapterNumber
      chatController.abort()
      return plannerOutputFor(chapter)
    })
    const applyStagedOutlineDelta = vi.fn((delta: RuntimeStateDelta) => runtimeState)

    const out = await dispatchStandalone(
      bookManagerForPipeline({
        dispatchStandalone: dispatchStandaloneMock,
        applyStagedOutlineDelta,
        runtimeState: () => runtimeState,
      }) as never,
      'planner',
      { chapterRange: '2-4', brief: 'x' },
      'sess',
      chatController.signal,
    )

    expect(out.ok).toBe(true)
    expect(dispatchStandaloneMock).toHaveBeenCalledTimes(1)
    expect(applyStagedOutlineDelta).toHaveBeenCalledTimes(1)
    expect(applyStagedOutlineDelta.mock.calls[0]![0].stagedOutlineOps?.upsert.map((o) => o.chapter)).toEqual([2])
  })

  it("PM-5a routes recordDecision to pipeline.applyDecisionDelta", async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'provider-1',
      defaultModel: 'gpt-mock',
      temperature: 0.7,
      kind: 'custom' as const,
      baseURL: 'https://example.test/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk-test',
      models: [{ slug: 'gpt-mock', name: 'GPT Mock', enabled: true, capabilities: [] }],
    }
    const providerStore = {
      getActive: () => provider,
      list: () => [provider],
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: 'c-decision',
              name: 'recordDecision',
              arguments: { text: '先写3章再改', kind: 'process' },
            },
          ],
        }
      }
      const lastMessage = req.messages.at(-1)?.content ?? ''
      return {
        content: lastMessage.includes('已记录决策：先写3章再改') ? '已记住。' : 'missing decision result',
        sessionId: 's',
      }
    })
    let captured: RuntimeStateDelta | undefined
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 9 },
    }
    const pipeline = {
      runtimeState: () => runtimeState,
      dispatchStandalone: async () => ({}),
      applyDecisionDelta: (delta: RuntimeStateDelta) => {
        captured = delta
        return { ...runtimeState, decisions: delta.decisionOps?.upsert ?? [] }
      },
    }
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline,
    }
    bookManagerMock.getCurrent.mockReturnValue(currentBook)

    const proposalPayloads: unknown[] = []
    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        proposalPayloads.push(payload)
        queueMicrotask(() => {
          void ipcMainMock.invoke('chat:resolve-tool-call', {
            toolCallId: (payload as { toolCallId: string }).toolCallId,
            decision: 'approve',
          })
        })
      }
    })

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => currentBook } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus,
      broadcast: broadcast as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    const appended = await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: '这个决定记一下',
    })

    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]).toMatchObject({
      sessionId,
      toolCallId: 'c-decision',
      agent: 'orchestrator',
      summary: expect.stringContaining('先写3章再改'),
      args: { text: '先写3章再改', kind: 'process' },
    })
    expect(captured?.decisionOps?.upsert[0]?.text).toBe('先写3章再改')
    expect(captured?.decisionOps?.upsert[0]?.sessionId).toBe(sessionId)
    expect((appended as { assistantMsg: { content: string } }).assistantMsg.content).toBe('已记住。')
  })

  it("PM-5b routes recordTaste to pipeline.applyTasteDelta with lazy seed", async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'provider-1',
      defaultModel: 'gpt-mock',
      temperature: 0.7,
      kind: 'custom' as const,
      baseURL: 'https://example.test/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk-test',
      models: [{ slug: 'gpt-mock', name: 'GPT Mock', enabled: true, capabilities: [] }],
    }
    const providerStore = {
      getActive: () => provider,
      list: () => [provider],
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: 'c-taste',
              name: 'recordTaste',
              arguments: { text: '少用比喻', category: 'diction', severity: 'soft' },
            },
          ],
        }
      }
      const lastMessage = req.messages.at(-1)?.content ?? ''
      return {
        content: lastMessage.includes('已记录口味规则：少用比喻') ? '已记住口味。' : 'missing taste result',
        sessionId: 's',
      }
    })
    let captured: RuntimeStateDelta | undefined
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 9 },
    }
    const pipeline = {
      runtimeState: () => runtimeState,
      dispatchStandalone: async () => ({}),
      applyTasteDelta: (delta: RuntimeStateDelta) => {
        captured = delta
        return { ...runtimeState, tasteRules: delta.tasteRuleOps?.upsert ?? [] }
      },
    }
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline,
    }
    bookManagerMock.getCurrent.mockReturnValue(currentBook)

    const proposalPayloads: unknown[] = []
    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        proposalPayloads.push(payload)
        queueMicrotask(() => {
          void ipcMainMock.invoke('chat:resolve-tool-call', {
            toolCallId: (payload as { toolCallId: string }).toolCallId,
            decision: 'approve',
          })
        })
      }
    })

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => currentBook } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus,
      broadcast: broadcast as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    const appended = await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: '这个口味记一下',
    })

    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]).toMatchObject({
      sessionId,
      toolCallId: 'c-taste',
      agent: 'orchestrator',
      summary: expect.stringContaining('少用比喻'),
      args: { text: '少用比喻', category: 'diction', severity: 'soft' },
    })
    expect(captured?.tasteRuleOps?.upsert.some((r) => r.source === 'seeded')).toBe(true)
    expect(captured?.tasteRuleOps?.upsert.find((r) => r.text === '少用比喻')?.source).toBe('user_declared')
    expect((appended as { assistantMsg: { content: string } }).assistantMsg.content).toBe('已记住口味。')
  })

  it('PM-6 recordSecret reports no active book', async () => {
    const { assistantText } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周', revealChapter: 12 },
    })

    expect(assistantText).toContain('ERROR: no active book')
  })

  it('PM-6 recordSecret rejects missing text or revealChapter', async () => {
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 7 },
    }
    const applySecretDelta = vi.fn()
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline: {
        runtimeState: () => runtimeState,
        dispatchStandalone: async () => ({}),
        applySecretDelta,
      },
    }

    const { assistantText } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周' },
      currentBook,
    })

    expect(assistantText).toContain('ERROR: recordSecret requires text + revealChapter')
    expect(applySecretDelta).not.toHaveBeenCalled()
  })

  it('PM-6 recordSecret routes to pipeline.applySecretDelta and returns id', async () => {
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 7 },
    }
    let captured: RuntimeStateDelta | undefined
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline: {
        runtimeState: () => runtimeState,
        dispatchStandalone: async () => ({}),
        applySecretDelta: (delta: RuntimeStateDelta) => {
          captured = delta
          return { ...runtimeState, secrets: delta.secretOps?.upsert ?? [] }
        },
      },
    }

    const { assistantText } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周', revealChapter: 12, kind: 'culprit' },
      currentBook,
    })

    expect(captured?.secretOps?.upsert[0]).toMatchObject({
      text: '凶手是管家老周',
      revealChapter: 12,
      kind: 'culprit',
      status: 'hidden',
    })
    expect(assistantText).toContain('id=secret-')
  })

  it('PM-6 recordClue rejects missing required fields', async () => {
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 7 },
      secrets: [
        {
          id: 'secret-1',
          text: '凶手是管家老周',
          revealChapter: 12,
          status: 'hidden' as const,
          clues: [],
          createdAt: '2026-06-03T00:00:00.000Z',
        },
      ],
    }
    const applySecretDelta = vi.fn()
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline: {
        runtimeState: () => runtimeState,
        dispatchStandalone: async () => ({}),
        applySecretDelta,
      },
    }

    const { assistantText } = await runApprovedToolCall({
      name: 'recordClue',
      args: { secretId: 'secret-1', text: '鞋印方向不对' },
      currentBook,
    })

    expect(assistantText).toContain('ERROR: recordClue requires secretId + text + plantedChapter')
    expect(applySecretDelta).not.toHaveBeenCalled()
  })

  it('PM-6 recordClue rejects unknown secretId', async () => {
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 7 },
    }
    const applySecretDelta = vi.fn()
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      codexStore: { list: () => [] },
      pipeline: {
        runtimeState: () => runtimeState,
        dispatchStandalone: async () => ({}),
        applySecretDelta,
      },
    }

    const { assistantText } = await runApprovedToolCall({
      name: 'recordClue',
      args: { secretId: 'missing-secret', text: '鞋印方向不对', plantedChapter: 3 },
      currentBook,
    })

    expect(assistantText).toContain('ERROR: unknown secretId: missing-secret')
    expect(applySecretDelta).not.toHaveBeenCalled()
  })

  it('PM-6 recordClue routes to pipeline.applySecretDelta and returns clue text', async () => {
    const codexSecret: CodexEntry = {
      id: 'codex:secret:secret-1',
      kind: 'secret',
      name: '凶手是管家老周',
      version: 1,
      aliases: [],
      tags: [],
      status: 'active',
      links: [],
      source: 'migrated',
      legacyKeys: ['secrets/secret-1'],
      createdAt: '2026-06-03T00:00:00.000Z',
      updatedAt: '2026-06-03T00:00:00.000Z',
      data: {
        text: '凶手是管家老周',
        secretKind: 'culprit',
        revealChapter: 12,
        status: 'hidden',
        clues: [],
        authorApproved: false,
      },
    }
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 7 },
      secrets: [],
    }
    let captured: RuntimeStateDelta | undefined
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      codexStore: { list: () => [codexSecret] },
      pipeline: {
        runtimeState: () => runtimeState,
        dispatchStandalone: async () => ({}),
        applySecretDelta: (delta: RuntimeStateDelta) => {
          captured = delta
          return { ...runtimeState, secrets: delta.secretOps?.upsert ?? [] }
        },
      },
    }

    const { assistantText } = await runApprovedToolCall({
      name: 'recordClue',
      args: { secretId: 'secret-1', text: '鞋印方向不对', plantedChapter: 3 },
      currentBook,
    })

    expect(captured?.secretOps?.upsert[0]?.clues[0]).toMatchObject({
      text: '鞋印方向不对',
      plantedChapter: 3,
    })
    expect(assistantText).toContain('鞋印方向不对')
  })

  it('PM-6 recordClue uses read-model secrets unconditionally (even when codexSeeded=false)', async () => {
    const staleSecret = {
      id: 'secret-1',
      text: '旧秘密文本',
      revealChapter: 9,
      status: 'hidden' as const,
      clues: [],
      createdAt: '2026-06-03T00:00:00.000Z',
    }
    const codexSecret: CodexEntry = {
      id: 'codex:secret:secret-1',
      kind: 'secret',
      name: '新秘密',
      version: 1,
      aliases: [],
      tags: [],
      status: 'active',
      links: [],
      source: 'migrated',
      legacyKeys: ['secrets/secret-1'],
      createdAt: '2026-06-03T00:00:00.000Z',
      updatedAt: '2026-06-03T00:00:00.000Z',
      data: {
        text: 'Codex 秘密文本',
        secretKind: 'culprit',
        revealChapter: 12,
        status: 'hidden',
        clues: [],
        authorApproved: false,
      },
    }
    const runtimeState = {
      ...emptyRuntimeState(),
      codexSeeded: false,
      worldClock: { currentChapter: 7 },
      secrets: [staleSecret],
    }
    let captured: RuntimeStateDelta | undefined
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      codexStore: { list: () => [codexSecret] },
      pipeline: {
        runtimeState: () => runtimeState,
        dispatchStandalone: async () => ({}),
        applySecretDelta: (delta: RuntimeStateDelta) => {
          captured = delta
          return { ...runtimeState, secrets: delta.secretOps?.upsert ?? [] }
        },
      },
    }

    const { assistantText } = await runApprovedToolCall({
      name: 'recordClue',
      args: { secretId: 'secret-1', text: '鞋印方向不对', plantedChapter: 3 },
      currentBook,
    })

    expect(captured?.secretOps?.upsert[0]).toMatchObject({
      id: 'secret-1',
      text: 'Codex 秘密文本',
      revealChapter: 12,
    })
    expect(assistantText).toContain('Codex 秘密文本')
    expect(assistantText).not.toContain('旧秘密文本')
  })
})
