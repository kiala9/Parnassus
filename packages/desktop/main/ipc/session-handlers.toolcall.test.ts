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
import {
  commitAuthorCodexTransactionWith,
  type AuthorCodexCommitInput,
} from '../book/author-codex-commit'
import {
  BookTransactionCoordinator,
  BookTransactionManifestStore,
  CodexStore,
} from '@muses/writing-core'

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
    commitAuthorCodexTransaction?: (commit: AuthorCodexCommitInput) => unknown
    /** Override the provider tool-call id to model retries / distinct calls. */
    toolCallId?: string
  }): Promise<{
    assistantText: string
    requests: AgentRuntimeRequest[]
    broadcast: ReturnType<typeof vi.fn>
    commits: AuthorCodexCommitInput[]
  }> {
    const commits: AuthorCodexCommitInput[] = []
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
              id: input.toolCallId ?? `call-${input.name}`,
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
      bookManager: {
        getCurrent: () => input.currentBook ?? null,
        ...(input.commitAuthorCodexTransaction
          ? {
              commitAuthorCodexTransaction: (commit: AuthorCodexCommitInput) => {
                commits.push(commit)
                return input.commitAuthorCodexTransaction!(commit)
              },
            }
          : {}),
      } as never,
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
      broadcast,
      commits,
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

  it('uses the runtime model resolution for a live OAuth model and executes readBible', async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'openai',
      defaultModel: 'gpt-5.6-sol',
      temperature: 0.7,
      kind: 'preset' as const,
      presetId: 'openai',
      useOauth: true,
      oauthTokenRef: 'oauth-openai',
      models: [{
        slug: 'gpt-5.6-sol',
        name: 'GPT-5.6 Sol',
        enabled: true,
        capabilities: ['CTX:272K', '推理', '工具', '视觉'],
        metadataStatus: 'complete' as const,
      }],
    }
    const state = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 1 },
      bookBible: {
        storyFrame: '罪神注销令的真实故事框架',
        volumeMap: '',
        roles: '',
        bookRules: '',
        rawPendingHooks: '',
      },
    }
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'book-live-model' },
      codexStore: { list: () => [] },
      pipeline: { runtimeState: () => state },
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [{
            type: 'toolCall',
            id: 'call-read-bible',
            name: 'readBible',
            arguments: {},
          }],
        }
      }
      return {
        content: req.messages.at(-1)?.content ?? '',
        sessionId: 's',
      }
    })
    const resolveRuntimeModel = vi.fn(() => ({ api: 'openai-codex-responses' }))

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => currentBook } as never,
      providerStore: {
        getActive: () => provider,
        list: () => [provider],
      } as never,
      pipelineHost: {
        buildAgentRuntime: () => runtime,
        resolveRuntimeModel,
      },
      bus,
      broadcast: vi.fn() as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    const appended = await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: '读取本书 Bible 后再回答',
    })

    expect(resolveRuntimeModel).toHaveBeenCalledWith('openai', 'gpt-5.6-sol')
    expect(requests[0]?.tools?.map((tool) => tool.name)).toContain('readBible')
    expect(requests[1]?.messages.at(-1)?.content).toContain('罪神注销令的真实故事框架')
    expect((appended as { assistantMsg: { content: string } }).assistantMsg.content)
      .toContain('罪神注销令的真实故事框架')
  })

  it('pins read tools to the book active when the turn starts', async () => {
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
    const stateFor = (storyFrame: string) => ({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 1 },
      bookBible: {
        storyFrame,
        volumeMap: '',
        roles: '',
        bookRules: '',
        rawPendingHooks: '',
      },
    })
    const bookA = {
      summary: { path: join(tmp, 'book-a'), bookId: 'book-a' },
      codexStore: { list: () => [] },
      pipeline: { runtimeState: () => stateFor('BOOK_A_BIBLE') },
    }
    const bookB = {
      summary: { path: join(tmp, 'book-b'), bookId: 'book-b' },
      codexStore: { list: () => [] },
      pipeline: { runtimeState: () => stateFor('BOOK_B_BIBLE') },
    }
    let currentBook = bookA
    const getCurrent = vi.fn(() => currentBook)
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        // Simulate a focus switch while the provider is deciding which tool to
        // call. The tool must still read the turn-start book.
        currentBook = bookB
        return {
          content: '',
          sessionId: 's',
          toolCalls: [{ type: 'toolCall', id: 'call-read-a', name: 'readBible', arguments: {} }],
        }
      }
      return { content: req.messages.at(-1)?.content ?? '', sessionId: 's' }
    })

    wireSessionHandlers({
      store,
      bookManager: { getCurrent } as never,
      providerStore: { getActive: () => provider, list: () => [provider] } as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus,
      broadcast: vi.fn() as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: '读取当前书的 Bible',
    })

    const toolResult = requests[1]?.messages.at(-1)?.content ?? ''
    expect(toolResult).toContain('BOOK_A_BIBLE')
    expect(toolResult).not.toContain('BOOK_B_BIBLE')
  })

  it('Ship 2: a readBible call auto-creates a persisted readonly toolCall segment without consent', async () => {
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
    const state = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 1 },
      bookBible: {
        storyFrame: '寂静岭编年史的故事框架',
        volumeMap: '',
        roles: '',
        bookRules: '',
        rawPendingHooks: '',
      },
    }
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      codexStore: { list: () => [] },
      pipeline: { runtimeState: () => state },
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      if (requests.length === 1) {
        return {
          content: '',
          sessionId: 's',
          toolCalls: [{ type: 'toolCall', id: 'call-rb', name: 'readBible', arguments: {} }],
        }
      }
      return { content: '基于圣经的回答', sessionId: 's' }
    })
    const proposalPayloads: unknown[] = []
    const statePayloads: unknown[] = []
    // NOTE: deliberately no chat:resolve-tool-call wiring — a consent-free read
    // tool must complete the turn without any consent gate resolving.
    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') proposalPayloads.push(payload)
      if (channel === 'event:tool-call-state') statePayloads.push(payload)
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
      text: '看一下设定圣经',
    })

    // The auto-created segment is published through the same proposal channel
    // the renderer already consumes, flagged readonly (compact card).
    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]).toMatchObject({
      sessionId,
      toolCallId: 'call-rb',
      agent: 'orchestrator',
      readonly: true,
    })
    const states = statePayloads.map((p) => (p as { state?: string }).state)
    expect(states).toContain('running')
    expect(states).toContain('done')
    expect((appended as { assistantMsg: { content: string } }).assistantMsg.content)
      .toBe('基于圣经的回答')

    // Persisted running→done on the assistant message; survives a fresh reload.
    const reloaded = store.read({ id: sessionId, scope: 'scratch' })!
    const assistant = reloaded.messages.find((m) => m.role === 'assistant')!
    const seg = assistant.segments?.find(
      (s) => s.kind === 'toolCall' && s.toolCallId === 'call-rb',
    )
    expect(seg).toMatchObject({
      kind: 'toolCall',
      agent: 'orchestrator',
      state: 'done',
      readonly: true,
    })
    expect((seg as { resultText?: string } | undefined)?.resultText)
      .toContain('寂静岭编年史的故事框架')
  })

  it('does not enable tools for a preset model whose catalog capabilities exclude tools', async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const bus = new EventBus()
    const provider = {
      id: 'deepseek',
      defaultModel: 'deepseek-reasoner',
      temperature: 0.7,
      kind: 'preset' as const,
      presetId: 'deepseek',
      models: [{
        slug: 'deepseek-reasoner',
        name: 'DeepSeek Reasoner',
        enabled: true,
        capabilities: ['CTX:64K', '推理'],
      }],
    }
    const requests: AgentRuntimeRequest[] = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      requests.push(req)
      return { content: '纯对话回复', sessionId: 's' }
    })
    const resolveRuntimeModel = vi.fn(() => ({ api: 'openai-completions' }))

    wireSessionHandlers({
      store,
      bookManager: { getCurrent: () => null } as never,
      providerStore: {
        getActive: () => provider,
        list: () => [provider],
      } as never,
      pipelineHost: {
        buildAgentRuntime: () => runtime,
        resolveRuntimeModel,
      },
      bus,
      broadcast: vi.fn() as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: '普通聊天',
    })

    expect(resolveRuntimeModel).not.toHaveBeenCalled()
    expect(requests[0]?.tools).toBeUndefined()
  })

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
    // requests[2] is the Ship-1 auto-title one-shot (no tools, title prompt),
    // fired after the first ok finalize of this untitled session.
    expect(requests).toHaveLength(3)
    expect(requests[2]!.tools).toBeUndefined()
    expect(requests[0]!.tools?.map((t) => t.name).sort()).toEqual([
      'ask_user_question',
      'audit',
      'getFactsAbout',
      'getProjectContext',
      'getRecentDecisions',
      'getSecrets',
      'getTasteRules',
      'oracle',
      'plan',
      'readBible',
      'readChapter',
      'readHooksNear',
      'recordClue',
      'recordDecision',
      'recordSecret',
      'recordTaste',
      'searchChapters',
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
    const currentBook = {
      summary: { path: join(tmp, 'book'), bookId: 'b1' },
      pipeline: {
        runtimeState: () => runtimeState,
        dispatchStandalone: async () => ({}),
      },
    }

    const { assistantText } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周' },
      currentBook,
    })

    expect(assistantText).toContain('ERROR: recordSecret requires text + revealChapter')
  })

  /** Minimal secret entry the clue path can resolve by its runtime id. */
  function codexSecretEntry(overrides?: { id?: string; text?: string }): CodexEntry {
    return {
      id: overrides?.id ?? 'codex:secret:secret-1',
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
        text: overrides?.text ?? '凶手是管家老周',
        secretKind: 'culprit',
        revealChapter: 12,
        status: 'hidden',
        clues: [],
        authorApproved: false,
      },
    } as CodexEntry
  }

  function authorBook(input?: {
    bookId?: string
    entries?: CodexEntry[]
    /** Conflicting legacy runtime secrets — the author path must ignore these. */
    staleRuntimeSecrets?: unknown[]
  }) {
    const runtimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 7 },
      secrets: (input?.staleRuntimeSecrets ?? []) as never,
    }
    return {
      summary: { path: join(tmp, 'book'), bookId: input?.bookId ?? 'b1' },
      codexStore: { list: () => input?.entries ?? [] },
      pipeline: {
        runtimeState: () => runtimeState,
        dispatchStandalone: async () => ({}),
      },
    }
  }

  /** Stand-in for the manager seam: reports one changed id. */
  function acceptingCommit(changedId = 'codex:secret:new') {
    return () => ({
      changedIds: [changedId],
      entries: [],
      transaction: { manifest: {}, resumed: false },
    })
  }

  it('PM-6 recordSecret commits a Codex transaction and never dual-writes runtime secrets', async () => {
    const currentBook = authorBook()

    const { assistantText, commits, broadcast } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周', revealChapter: 12, kind: 'culprit' },
      currentBook,
      commitAuthorCodexTransaction: acceptingCommit(),
    })

    expect(commits).toHaveLength(1)
    expect(commits[0]!.bookId).toBe('b1')
    expect(commits[0]!.intents).toHaveLength(1)
    const intent = commits[0]!.intents[0] as unknown as {
      action: string
      entry: { id: string; data: { text: string } }
    }
    expect(intent.action).toBe('create')
    expect(intent.entry.data.text).toBe('凶手是管家老周')
    expect(assistantText).toContain(`id=${intent.entry.id}`)
    expect(broadcast).toHaveBeenCalledWith('event:codex-changed', {
      bookId: 'b1',
      changedIds: ['codex:secret:new'],
      reason: 'batch',
    })
  })

  it('PM-6 recordClue rejects missing required fields before committing', async () => {
    const currentBook = authorBook({ entries: [codexSecretEntry()] })

    const { assistantText, commits } = await runApprovedToolCall({
      name: 'recordClue',
      args: { secretId: 'secret-1', text: '鞋印方向不对' },
      currentBook,
      commitAuthorCodexTransaction: acceptingCommit(),
    })

    expect(assistantText).toContain('recordClue requires secretId + text + plantedChapter')
    expect(commits).toHaveLength(0)
  })

  it('PM-6 recordClue commits an appendUnique intent against the canonical secret', async () => {
    // A conflicting legacy runtime secret is present on purpose: the author
    // path reads Codex only, so this stale copy must never surface.
    const currentBook = authorBook({
      entries: [codexSecretEntry({ text: 'Codex 秘密文本' })],
      staleRuntimeSecrets: [
        {
          id: 'secret-1',
          text: '旧秘密文本',
          revealChapter: 9,
          status: 'hidden',
          clues: [],
          createdAt: '2026-06-03T00:00:00.000Z',
        },
      ],
    })

    const { assistantText, commits } = await runApprovedToolCall({
      name: 'recordClue',
      args: { secretId: 'secret-1', text: '鞋印方向不对', plantedChapter: 3 },
      currentBook,
      commitAuthorCodexTransaction: acceptingCommit('codex:secret:secret-1'),
    })

    expect(commits).toHaveLength(1)
    const intent = commits[0]!.intents[0] as unknown as {
      action: string
      id: string
      patch: {
        ops: Array<{ op: string; field: string; value: { text: string; plantedChapter: number } }>
      }
    }
    expect(intent.action).toBe('update')
    expect(intent.id).toBe('codex:secret:secret-1')
    expect(intent.patch.ops[0]).toMatchObject({ op: 'appendUnique', field: 'data.clues' })
    expect(intent.patch.ops[0]!.value).toMatchObject({ text: '鞋印方向不对', plantedChapter: 3 })
    // Confirmation quotes canonical Codex text, not the stale runtime copy.
    expect(assistantText).toContain('Codex 秘密文本')
    expect(assistantText).not.toContain('旧秘密文本')
    expect(assistantText).toContain('鞋印方向不对')
  })

  it('PM-6 recordClue rejects unknown secretId before committing', async () => {
    const { assistantText, commits } = await runApprovedToolCall({
      name: 'recordClue',
      args: { secretId: 'missing-secret', text: '鞋印方向不对', plantedChapter: 3 },
      currentBook: authorBook({ entries: [] }),
      commitAuthorCodexTransaction: acceptingCommit(),
    })

    expect(assistantText).toContain('unknown secretId: missing-secret')
    expect(commits).toHaveLength(0)
  })

  it('PM-6 author write fails closed when the manager transaction seam is absent', async () => {
    const currentBook = authorBook()

    const { assistantText } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周', revealChapter: 12 },
      currentBook,
    })

    expect(assistantText).toContain('author Codex write requires BookManager transaction seam')
  })

  // Determinism/stability of the id formula itself is unit-tested in
  // author-codex-identity.test.ts. It cannot be asserted through this harness:
  // every runApprovedToolCall creates a fresh scratch session and a fresh
  // pending assistant, so sessionId and assistantMsgId legitimately differ
  // between runs and the ids SHOULD differ. What is checked here instead is
  // that the wiring feeds real call coordinates through to the commit.
  it('PM-6 identity is derived per call and never hashes tool arguments', async () => {
    const idsFor = async (toolCallId: string, text: string) => {
      const res = await runApprovedToolCall({
        name: 'recordSecret',
        args: { text, revealChapter: 12 },
        currentBook: authorBook(),
        commitAuthorCodexTransaction: acceptingCommit(),
        toolCallId,
      })
      const intent = res.commits[0]!.intents[0] as unknown as { entry: { id: string } }
      return { txId: res.commits[0]!.transactionId, entityId: intent.entry.id }
    }

    const first = await idsFor('call-a', '凶手是管家老周')
    const second = await idsFor('call-b', '凶手是管家老周')

    // Distinct approvals are independent operations even with identical args.
    expect(second.txId).not.toBe(first.txId)
    expect(second.entityId).not.toBe(first.entityId)
    // Both remain path-safe regardless of what the author typed.
    for (const id of [first.txId, first.entityId, second.txId, second.entityId]) {
      expect(id).toMatch(/^[a-z]+-[0-9a-f]{32}$/)
    }
  })

  it('PM-6 hostile provider tool-call ids cannot escape into path segments', async () => {
    const { commits } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周', revealChapter: 12 },
      currentBook: authorBook(),
      commitAuthorCodexTransaction: acceptingCommit(),
      toolCallId: '../../etc/passwd: x',
    })

    const commit = commits[0]!
    const entityId = (commit.intents[0] as unknown as { entry: { id: string } }).entry.id
    for (const id of [commit.transactionId, entityId]) {
      expect(id).toMatch(/^[a-z]+-[0-9a-f]{32}$/)
      expect(id).not.toContain('..')
      expect(id).not.toContain('/')
      expect(id).not.toContain('\\')
      expect(id).not.toContain(':')
      expect(id).not.toContain(' ')
    }
  })

  it('PM-6 the commit always names the book that was actually current', async () => {
    const forBook = async (bookId: string) => {
      const res = await runApprovedToolCall({
        name: 'recordSecret',
        args: { text: '凶手是管家老周', revealChapter: 12 },
        currentBook: authorBook({ bookId }),
        commitAuthorCodexTransaction: acceptingCommit(),
        toolCallId: 'call-fixed',
      })
      return res.commits[0]!
    }

    // The manager seam re-validates this against the open book, so a stale or
    // rotated focus cannot land a write on the wrong book.
    expect((await forBook('book-a')).bookId).toBe('book-a')
    expect((await forBook('book-b')).bookId).toBe('book-b')
  })

  it('PM-6 a failed commit surfaces a retryable error and broadcasts nothing', async () => {
    const { assistantText, broadcast } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周', revealChapter: 12 },
      currentBook: authorBook(),
      commitAuthorCodexTransaction: () => {
        throw new Error('coordinator unavailable')
      },
    })

    expect(assistantText).toContain('coordinator unavailable')
    expect(broadcast).not.toHaveBeenCalledWith('event:codex-changed', expect.anything())
  })

  it('PM-6 a no-op commit reports success without broadcasting', async () => {
    const { assistantText, broadcast } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周', revealChapter: 12 },
      currentBook: authorBook(),
      commitAuthorCodexTransaction: () => ({
        changedIds: [],
        entries: [],
        transaction: null,
      }),
    })

    expect(assistantText).not.toContain('ERROR')
    expect(broadcast).not.toHaveBeenCalledWith('event:codex-changed', expect.anything())
  })

  /**
   * Everything above stubs the commit seam. These drive the REAL kernel — real
   * CodexStore, real manifest store, real coordinator, real
   * commitAuthorCodexTransactionWith — against a real book root on disk, which
   * is the only way to observe durable retry behaviour.
   */
  describe('PM-6 real kernel', () => {
    const BOOK_ID = 'book-real'

    function realBook() {
      const rootDir = mkdtempSync(join(tmp, 'real-book-'))
      const codexStore = CodexStore.load(rootDir)
      const manifestStore = new BookTransactionManifestStore({
        bookRoot: rootDir,
        expectedBookId: BOOK_ID,
      })
      const coordinator = new BookTransactionCoordinator(manifestStore)
      const runtimeState = {
        ...emptyRuntimeState(),
        worldClock: { currentChapter: 7 },
        secrets: [],
      }
      const bookManager = {
        getCurrent: () => ({
          summary: { path: rootDir, bookId: BOOK_ID },
          codexStore,
          pipeline: {
            runtimeState: () => runtimeState,
            dispatchStandalone: async () => ({}),
          },
        }),
        commitAuthorCodexTransaction: (input: AuthorCodexCommitInput) =>
          commitAuthorCodexTransactionWith({ codexStore, manifestStore, coordinator }, input),
      }
      return { rootDir, codexStore, bookManager }
    }

    /** One fixed approved call — reuse it verbatim to model a retry. */
    function authorContext(toolCallId: string) {
      return {
        bookId: BOOK_ID,
        sessionId: 'sess-real',
        assistantMsgId: 'msg-real',
        toolCallId,
        now: '2026-07-20T00:00:00.000Z',
      }
    }

    const secrets = (store: CodexStore) =>
      store.list().filter((e) => e.kind === 'secret' && e.status !== 'archived')

    it('recordSecret writes one durable entry, and retrying the same call is idempotent', async () => {
      const { codexStore, bookManager } = realBook()
      const ctx = authorContext('call-secret')
      const args = { text: '凶手是管家老周', revealChapter: 12, kind: 'culprit' }

      const first = await dispatchStandalone(
        bookManager as never,
        'recordSecret',
        args,
        'sess-real',
        undefined,
        undefined,
        undefined,
        ctx,
        undefined,
      )
      expect(first.ok).toBe(true)
      expect(secrets(codexStore)).toHaveLength(1)
      const createdId = secrets(codexStore)[0]!.id

      // Same approved call replayed — must resume, not write a second secret.
      const retry = await dispatchStandalone(
        bookManager as never,
        'recordSecret',
        args,
        'sess-real',
        undefined,
        undefined,
        undefined,
        ctx,
        undefined,
      )
      expect(retry.ok).toBe(true)
      expect(secrets(codexStore)).toHaveLength(1)
      expect(secrets(codexStore)[0]!.id).toBe(createdId)
    })

    it('recordClue appends once, and retrying the committed call does not double-append', async () => {
      const { codexStore, bookManager } = realBook()
      const secretCtx = authorContext('call-secret')
      const clueCtx = authorContext('call-clue')

      await dispatchStandalone(
        bookManager as never,
        'recordSecret',
        { text: '凶手是管家老周', revealChapter: 12 },
        'sess-real',
        undefined,
        undefined,
        undefined,
        secretCtx,
        undefined,
      )
      const secretId = secrets(codexStore)[0]!.id

      const clueArgs = { secretId, text: '鞋印方向不对', plantedChapter: 3 }
      const first = await dispatchStandalone(
        bookManager as never,
        'recordClue',
        clueArgs,
        'sess-real',
        undefined,
        undefined,
        undefined,
        clueCtx,
        undefined,
      )
      expect(first.ok).toBe(true)
      const afterFirst = secrets(codexStore)[0]! as { data: { clues: unknown[] }; version: number }
      expect(afterFirst.data.clues).toHaveLength(1)

      // The entry version has advanced, so a naive rebuild would plan against
      // version 2 and diverge from the stored manifest. The frozen intents must
      // be replayed instead, leaving exactly one clue.
      const retry = await dispatchStandalone(
        bookManager as never,
        'recordClue',
        clueArgs,
        'sess-real',
        undefined,
        undefined,
        undefined,
        clueCtx,
        undefined,
      )
      expect(retry.ok).toBe(true)
      const afterRetry = secrets(codexStore)[0]! as { data: { clues: unknown[] } }
      expect(afterRetry.data.clues).toHaveLength(1)
    })

    it('refuses an edited retry of a committed call, leaving disk on the original', async () => {
      const { codexStore, bookManager } = realBook()
      const ctx = authorContext('call-secret')
      const broadcast = vi.fn()

      const first = await dispatchStandalone(
        bookManager as never,
        'recordSecret',
        { text: '凶手是管家老周', revealChapter: 12 },
        'sess-real',
        undefined,
        undefined,
        undefined,
        ctx,
        broadcast as never,
      )
      expect(first.ok).toBe(true)
      broadcast.mockClear()

      // Same approved call, edited arguments. Identity is arg-independent by
      // design, so this lands on the committed transaction id — it must be
      // refused rather than resumed-and-reported-as-the-new-text.
      const edited = await dispatchStandalone(
        bookManager as never,
        'recordSecret',
        { text: '凶手其实是园丁', revealChapter: 3 },
        'sess-real',
        undefined,
        undefined,
        undefined,
        ctx,
        broadcast as never,
      )

      expect(edited.ok).toBe(false)
      expect(edited.error).toContain('different content')
      // No phantom success: the edited text must not be reported as written.
      expect(String(edited.result ?? '')).not.toContain('凶手其实是园丁')
      // Disk still holds the original, unchanged and un-duplicated.
      const stored = secrets(codexStore)
      expect(stored).toHaveLength(1)
      expect((stored[0] as { data: { text: string; revealChapter: number } }).data.text).toBe(
        '凶手是管家老周',
      )
      expect((stored[0] as { data: { revealChapter: number } }).data.revealChapter).toBe(12)
      expect(broadcast).not.toHaveBeenCalledWith('event:codex-changed', expect.anything())
    })

    it('refuses an edited clue retry the same way', async () => {
      const { codexStore, bookManager } = realBook()
      await dispatchStandalone(
        bookManager as never,
        'recordSecret',
        { text: '凶手是管家老周', revealChapter: 12 },
        'sess-real',
        undefined,
        undefined,
        undefined,
        authorContext('call-secret'),
        undefined,
      )
      const secretId = secrets(codexStore)[0]!.id
      const clueCtx = authorContext('call-clue')

      await dispatchStandalone(
        bookManager as never,
        'recordClue',
        { secretId, text: '鞋印方向不对', plantedChapter: 3 },
        'sess-real',
        undefined,
        undefined,
        undefined,
        clueCtx,
        undefined,
      )

      const edited = await dispatchStandalone(
        bookManager as never,
        'recordClue',
        { secretId, text: '完全不同的伏笔', plantedChapter: 9 },
        'sess-real',
        undefined,
        undefined,
        undefined,
        clueCtx,
        undefined,
      )

      expect(edited.ok).toBe(false)
      // Two layers guard this. The clue path trips the earlier one: the intent
      // builder sees a deterministic clue id already present with different
      // content and raises a clue-id conflict before a transaction is ever
      // prepared. The commit-seam fingerprint check behind it is what catches
      // the secret path (previous test).
      expect(edited.error).toMatch(/clue id conflict|different content/)
      const clues = (secrets(codexStore)[0] as { data: { clues: Array<{ text: string }> } }).data
        .clues
      expect(clues).toHaveLength(1)
      expect(clues[0]!.text).toBe('鞋印方向不对')
    })

    it('rejects empty intents even when a manifest already exists', () => {
      const { codexStore, bookManager } = realBook()

      expect(() =>
        bookManager.commitAuthorCodexTransaction({
          bookId: BOOK_ID,
          transactionId: 'authortx-empty',
          now: '2026-07-20T00:00:00.000Z',
          intents: [],
        }),
      ).toThrow(/non-empty array/)
      expect(secrets(codexStore)).toHaveLength(0)
    })

    it('rejects a create intent with no durable id', () => {
      const { codexStore, bookManager } = realBook()

      expect(() =>
        bookManager.commitAuthorCodexTransaction({
          bookId: BOOK_ID,
          transactionId: 'authortx-anon',
          now: '2026-07-20T00:00:00.000Z',
          intents: [{ action: 'create', entry: { kind: 'secret' } }] as never,
        }),
      ).toThrow()
      expect(secrets(codexStore)).toHaveLength(0)
    })

    it('refuses to write when the author switched books after approving', async () => {
      const { codexStore, bookManager } = realBook()

      const result = await dispatchStandalone(
        bookManager as never,
        'recordSecret',
        { text: '凶手是管家老周', revealChapter: 12 },
        'sess-real',
        undefined,
        undefined,
        undefined,
        { ...authorContext('call-secret'), bookId: 'book-somewhere-else' },
        undefined,
      )

      expect(result.ok).toBe(false)
      expect(result.error).toContain('active book changed')
      expect(secrets(codexStore)).toHaveLength(0)
    })
  })

  it('PM-6 internal author context never leaks into the public tool schemas', async () => {
    const { requests } = await runApprovedToolCall({
      name: 'recordSecret',
      args: { text: '凶手是管家老周', revealChapter: 12 },
      currentBook: authorBook(),
      commitAuthorCodexTransaction: acceptingCommit(),
    })

    const tools = requests[0]?.tools ?? []
    const authored = tools.filter((t) => t.name === 'recordSecret' || t.name === 'recordClue')
    expect(authored.length).toBeGreaterThan(0)
    for (const tool of authored) {
      const serialized = JSON.stringify(tool)
      for (const leaked of ['toolCallId', 'assistantMsgId', 'sessionId', 'transactionId']) {
        expect(serialized).not.toContain(leaked)
      }
    }
  })
})
