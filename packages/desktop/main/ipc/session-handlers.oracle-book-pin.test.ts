/**
 * Oracle consent book-pin: turn bookId A must survive current→B before proposal (#101101).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from '../sessions/session-store'
import {
  EventBus,
  MockAgentRuntime,
  type AgentRuntimeRequest,
} from '@muses/writing-core'
import {
  configureSharedOracleRunner,
  __resetOracleServiceForTests,
  activeOracleRunCount,
} from '../oracle/oracle-service'
import { __resetToolCallGatesForTests } from '../sessions/tool-call-gates'
import type { OracleInput } from '@muses/writing-contracts'
import type { XaiResearchOutcome } from '../oracle/xai-research-client'
import type { ProviderProfile } from '../../shared/ipc-contract'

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

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (channel: string, fn: IpcHandler) => ipcMainMock.handle(channel, fn) },
}))

vi.mock('../providers/provider-store', () => ({
  providerStore: {
    listWithKeys: () => [],
    getRoutingConfig: () => ({
      schemaVersion: 2,
      agents: {},
      defaults: { provider: 'xai', model: 'grok-3', temperature: 0.7 },
      allowStyleClassMixing: false,
    }),
  },
}))

vi.mock('../pipeline-host', () => ({
  PipelineHost: {
    get: () => ({
      bus: {},
      buildAgentRuntime: () => ({
        execute: async () => ({ content: 'offline', sessionId: 's' }),
      }),
    }),
  },
}))

import { dispatchStandalone, wireSessionHandlers } from './session-handlers'

function xaiProfile(): ProviderProfile {
  return {
    id: 'xai',
    label: 'xai',
    kind: 'preset',
    presetId: 'xai',
    baseURL: 'https://api.x.ai/v1',
    apiKeySource: 'manual',
    apiKey: 'xk',
    models: [{ slug: 'grok-3', name: 'Grok 3', enabled: true }],
    temperature: 0.7,
    isEnabled: true,
    authMode: 'api_key',
  }
}

describe('Oracle consent book pin (#101101 / #101371)', () => {
  let tmp: string

  beforeEach(() => {
    ipcMainMock.reset()
    __resetToolCallGatesForTests()
    __resetOracleServiceForTests()
    tmp = mkdtempSync(join(tmpdir(), 'oracle-book-pin-'))
  })

  afterEach(() => {
    __resetOracleServiceForTests()
    __resetToolCallGatesForTests()
    rmSync(tmp, { recursive: true, force: true })
  })

  it('proposal arrives while current is B but turn bookId=A → card+runner stay A', async () => {
    const bookA = join(tmp, 'book-a')
    const bookB = join(tmp, 'book-b')
    mkdirSync(bookA, { recursive: true })
    mkdirSync(bookB, { recursive: true })

    let current = {
      summary: { path: bookA, bookId: 'book-a', genre: '玄幻' },
    }

    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch') })
    const ref = store.createInBook({
      bookRoot: bookA,
      bookId: 'book-a',
      title: 'A session',
    })

    const seenOracleInputs: OracleInput[] = []
    configureSharedOracleRunner({
      listProfiles: () => [xaiProfile()],
      researchFn: async (): Promise<XaiResearchOutcome> => ({
        ok: true,
        text: JSON.stringify({
          headline: '本周玄幻热度观察足够长',
          trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
          recommendations: ['先对标'],
          sources: [],
          titles: [],
        }),
        usedServerTools: [],
        sources: [],
        annotations: [],
        searchLifecycle: [],
        researchMode: 'partial',
        raw: {},
        requestModel: 'grok-4.20-multi-agent',
      }),
      loadSystemPrompt: () => 'sys',
    })
    // Wrap run to capture input after configure
    const { getSharedOracleRunner } = await import('../oracle/oracle-service')
    const runner = getSharedOracleRunner()
    const origRun = runner.run.bind(runner)
    runner.run = async (req) => {
      seenOracleInputs.push(req.input)
      return origRun(req)
    }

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

    const proposalPayloads: Array<{ args?: { input?: { bookId?: string; genre?: string } } }> = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      if (!req.messages.some((m) => m.role === 'user' && String(m.content).includes('[tool'))) {
        // Before returning the tool call (= proposal time), current is already B
        current = {
          summary: { path: bookB, bookId: 'book-b', genre: '都市' },
        }
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: 'call-oracle',
              name: 'oracle',
              arguments: { query: '扫榜' },
            },
          ],
        }
      }
      return { content: 'done', sessionId: 's' }
    })

    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        proposalPayloads.push(payload as (typeof proposalPayloads)[number])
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
      bookManager: { getCurrent: () => current } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus: new EventBus(),
      broadcast: broadcast as never,
      resolveBookRoot: (bookId: string) =>
        bookId === 'book-a' ? bookA : bookId === 'book-b' ? bookB : null,
    })

    // Start turn while current is still A
    expect(current.summary.bookId).toBe('book-a')
    await ipcMainMock.invoke('session:append-message', {
      sessionId: ref.id,
      text: '请扫榜',
    })

    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]!.args?.input?.bookId).toBe('book-a')
    expect(proposalPayloads[0]!.args?.input?.genre).toBe('玄幻')
    // Current was B by proposal time
    expect(current.summary.bookId).toBe('book-b')

    expect(seenOracleInputs.length).toBeGreaterThanOrEqual(1)
    expect(seenOracleInputs[0]!.bookId).toBe('book-a')
    expect(seenOracleInputs[0]!.genre).toBe('玄幻')

    const session = store.read({ id: ref.id, scope: 'book', bookRoot: bookA })
    const toolSeg = session?.messages
      .flatMap((m) => m.segments ?? [])
      .find((s): s is Extract<typeof s, { kind: 'toolCall' }> => s.kind === 'toolCall')
    expect(toolSeg).toBeDefined()
    if (!toolSeg) throw new Error('expected toolCall segment')
    expect((toolSeg.args as { input?: { bookId?: string } }).input?.bookId).toBe('book-a')
    // Final durable shape after approve+run (#101603)
    expect(toolSeg.state).toBe('done')
    expect(toolSeg.items?.length).toBeGreaterThanOrEqual(1)
    expect(toolSeg.items!.every((it) => it.state === 'done')).toBe(true)
    expect(toolSeg.artifact?.kind).toBe('oracle-report')
    expect(typeof toolSeg.runId).toBe('string')
    expect(toolSeg.runId!.length).toBeGreaterThan(0)
    expect(activeOracleRunCount()).toBe(0)
  })

  it('scratch null-book consent stays no-book after current→B before approve (#102615)', async () => {
    const bookB = join(tmp, 'book-b')
    mkdirSync(bookB, { recursive: true })

    let current: { summary: { path: string; bookId: string; genre: string } } | null = null

    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch') })
    const ref = store.createScratch({ title: 'Oracle scratch' })

    const seenOracleInputs: OracleInput[] = []
    configureSharedOracleRunner({
      listProfiles: () => [xaiProfile()],
      researchFn: async (): Promise<XaiResearchOutcome> => ({
        ok: true,
        text: JSON.stringify({
          headline: '无书上下文扫榜观察足够长',
          trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
          recommendations: ['先对标'],
          sources: [],
          titles: [],
        }),
        usedServerTools: [],
        sources: [],
        annotations: [],
        searchLifecycle: [],
        researchMode: 'partial',
        raw: {},
        requestModel: 'grok-4.20-multi-agent',
      }),
      loadSystemPrompt: () => 'sys',
    })
    const { getSharedOracleRunner } = await import('../oracle/oracle-service')
    const runner = getSharedOracleRunner()
    const origRun = runner.run.bind(runner)
    runner.run = async (req) => {
      seenOracleInputs.push(req.input)
      return origRun(req)
    }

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

    const proposalPayloads: Array<{ args?: { input?: { bookId?: string } } }> = []
    const runtime = new MockAgentRuntime().setDefault((req: AgentRuntimeRequest) => {
      if (!req.messages.some((m) => m.role === 'user' && String(m.content).includes('[tool'))) {
        // Before proposal: open book B (must not re-inject on approve)
        current = {
          summary: { path: bookB, bookId: 'book-b', genre: '都市' },
        }
        return {
          content: '',
          sessionId: 's',
          toolCalls: [
            {
              type: 'toolCall',
              id: 'call-oracle-null',
              name: 'oracle',
              arguments: { query: '扫榜' },
            },
          ],
        }
      }
      return { content: 'done', sessionId: 's' }
    })

    const broadcast = vi.fn((channel: string, payload: unknown) => {
      if (channel === 'event:tool-call-proposal') {
        proposalPayloads.push(payload as (typeof proposalPayloads)[number])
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
      bookManager: { getCurrent: () => current } as never,
      providerStore: providerStore as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus: new EventBus(),
      broadcast: broadcast as never,
      resolveBookRoot: (bookId: string) => (bookId === 'book-b' ? bookB : null),
    })

    // Turn starts with no active book; mock opens B before proposal.
    expect(current).toBe(null)
    await ipcMainMock.invoke('session:append-message', {
      sessionId: ref.id,
      text: '请扫榜',
    })

    expect(proposalPayloads).toHaveLength(1)
    expect(proposalPayloads[0]!.args?.input?.bookId).toBeUndefined()
    // Re-read mutable book pointer after turn (CFA may pin null; use snapshot).
    const afterCurrent = current as { summary: { bookId: string } } | null
    expect(afterCurrent?.summary.bookId).toBe('book-b')

    expect(seenOracleInputs.length).toBeGreaterThanOrEqual(1)
    expect(seenOracleInputs[0]!.bookId).toBeUndefined()

    const session = store.read({ id: ref.id, scope: 'scratch' })
    const toolSeg = session?.messages
      .flatMap((m) => m.segments ?? [])
      .find((s): s is Extract<typeof s, { kind: 'toolCall' }> => s.kind === 'toolCall')
    expect(toolSeg).toBeDefined()
    if (!toolSeg) throw new Error('expected toolCall segment')
    expect((toolSeg.args as { input?: { bookId?: string } }).input?.bookId).toBeUndefined()
    expect(toolSeg.state).toBe('done')
    expect(toolSeg.artifact?.kind).toBe('oracle-report')
    expect(activeOracleRunCount()).toBe(0)
  })

  it('invalid Oracle tool args fail closed — no proposal / no dispatch (#101427)', async () => {
    const store = new SessionStore({ scratchRoot: join(tmp, 'scratch') })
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
    const proposalPayloads: unknown[] = []
    let dispatched = false
    configureSharedOracleRunner({
      listProfiles: () => [xaiProfile()],
      researchFn: async () => {
        dispatched = true
        throw new Error('should not dispatch')
      },
      loadSystemPrompt: () => 'sys',
    })

    const runtime = new MockAgentRuntime().setDefault(() => ({
      content: '',
      sessionId: 's',
      toolCalls: [
        {
          type: 'toolCall',
          id: 'call-oracle-bad',
          name: 'oracle',
          arguments: { query: '扫榜', platform: 'not-a-platform', board: 'nope' },
        },
      ],
    }))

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
      bookManager: { getCurrent: () => null } as never,
      providerStore: {
        getActive: () => provider,
        list: () => [provider],
      } as never,
      pipelineHost: { buildAgentRuntime: () => runtime },
      bus: new EventBus(),
      broadcast: broadcast as never,
    })

    const created = await ipcMainMock.invoke('session:create-scratch', {})
    const sessionId = (created as { id: string }).id
    await ipcMainMock.invoke('session:append-message', {
      sessionId,
      text: '扫榜',
    })

    expect(proposalPayloads).toHaveLength(0)
    expect(dispatched).toBe(false)
    const session = store.read({ id: sessionId, scope: 'scratch' })
    const toolSeg = session?.messages
      .flatMap((m) => m.segments ?? [])
      .find((s) => s.kind === 'toolCall')
    expect(toolSeg).toBeUndefined()
  })
})

describe('dispatchStandalone Oracle registry cleanup (#102312)', () => {
  let tmp: string

  beforeEach(() => {
    __resetToolCallGatesForTests()
    __resetOracleServiceForTests()
    tmp = mkdtempSync(join(tmpdir(), 'oracle-registry-'))
  })

  afterEach(() => {
    __resetOracleServiceForTests()
    __resetToolCallGatesForTests()
    rmSync(tmp, { recursive: true, force: true })
  })

  it('onProgress throw after register still leaves activeOracleRunCount=0', async () => {
    configureSharedOracleRunner({
      listProfiles: () => [xaiProfile()],
      researchFn: async () => {
        throw new Error('research must not run after onProgress fault')
      },
      loadSystemPrompt: () => 'sys',
    })
    const out = await dispatchStandalone(
      { getCurrent: () => null } as never,
      'oracle',
      { query: '扫榜' },
      'sess-registry',
      undefined,
      () => {
        throw new Error('progress boom')
      },
    )
    expect(out.ok).toBe(false)
    expect(out.error).toMatch(/progress boom/)
    expect(activeOracleRunCount()).toBe(0)
  })

  it('consent-pinned input without bookId ignores later current book B (#102615)', async () => {
    const seen: OracleInput[] = []
    configureSharedOracleRunner({
      listProfiles: () => [xaiProfile()],
      researchFn: async (): Promise<XaiResearchOutcome> => ({
        ok: true,
        text: JSON.stringify({
          headline: '无书上下文扫榜观察足够长',
          trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
          recommendations: ['先对标'],
          sources: [],
          titles: [],
        }),
        usedServerTools: [],
        sources: [],
        annotations: [],
        searchLifecycle: [],
        researchMode: 'partial',
        raw: {},
        requestModel: 'grok-3',
      }),
      loadSystemPrompt: () => 'sys',
    })
    const { getSharedOracleRunner } = await import('../oracle/oracle-service')
    const runner = getSharedOracleRunner()
    const origRun = runner.run.bind(runner)
    runner.run = async (req) => {
      seen.push(req.input)
      return origRun(req)
    }

    const pinnedNoBook: OracleInput = {
      query: '扫榜',
      platform: 'tomato',
      board: 'bestseller',
      timeWindow: 'week',
      intent: 'topic_scan',
      language: 'zh',
    }
    const out = await dispatchStandalone(
      {
        getCurrent: () => ({
          summary: { path: '/b', bookId: 'book-b', genre: '都市' },
        }),
      } as never,
      'oracle',
      {
        query: '扫榜',
        input: pinnedNoBook,
        consentPreview: { track: 'xAI', agentCount: 4, quotaWarning: '', summary: '' },
      },
      'sess-pinned-null',
    )
    expect(out.ok).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.bookId).toBeUndefined()
  })

  it('direct flat args still inject current book (#102615)', async () => {
    const seen: OracleInput[] = []
    configureSharedOracleRunner({
      listProfiles: () => [xaiProfile()],
      researchFn: async (): Promise<XaiResearchOutcome> => ({
        ok: true,
        text: JSON.stringify({
          headline: '有书上下文扫榜观察足够长',
          trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
          recommendations: ['先对标'],
          sources: [],
          titles: [],
        }),
        usedServerTools: [],
        sources: [],
        annotations: [],
        searchLifecycle: [],
        researchMode: 'partial',
        raw: {},
        requestModel: 'grok-3',
      }),
      loadSystemPrompt: () => 'sys',
    })
    const { getSharedOracleRunner } = await import('../oracle/oracle-service')
    const runner = getSharedOracleRunner()
    const origRun = runner.run.bind(runner)
    runner.run = async (req) => {
      seen.push(req.input)
      return origRun(req)
    }

    const out = await dispatchStandalone(
      {
        getCurrent: () => ({
          summary: { path: '/b', bookId: 'book-b', genre: '都市' },
        }),
      } as never,
      'oracle',
      { query: '扫榜' },
      'sess-direct-inject',
    )
    expect(out.ok).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.bookId).toBe('book-b')
    expect(seen[0]!.genre).toBe('都市')
  })
})
