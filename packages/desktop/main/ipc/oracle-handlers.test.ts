/**
 * Behavioral tests for oracle:run-in-session session-updated {id,ref}
 * and chat-streaming-done on decline / failure / success (#100649).
 */
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ipcMain, BrowserWindow } from 'electron'
import { SessionStore } from '../sessions/session-store'
import { resolveToolCallGate, __resetToolCallGatesForTests } from '../sessions/tool-call-gates'
import {
  configureSharedOracleRunner,
  __resetOracleServiceForTests,
  activeOracleRunCount,
} from '../oracle/oracle-service'
import type { ProviderProfile } from '../../shared/ipc-contract'
import type { XaiResearchOutcome } from '../oracle/xai-research-client'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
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

import { wireOracleHandlers } from './oracle-handlers'

function profile(over: Partial<ProviderProfile> & Pick<ProviderProfile, 'id'>): ProviderProfile {
  return {
    label: over.id,
    kind: 'preset',
    presetId: over.presetId ?? 'xai',
    baseURL: 'https://api.x.ai/v1',
    apiKeySource: 'manual',
    apiKey: 'xk',
    models: [{ slug: 'grok-3', name: 'Grok 3', enabled: true }],
    temperature: 0.7,
    isEnabled: true,
    authMode: 'api_key',
    ...over,
  }
}

const baseInput = {
  query: '番茄 玄幻',
  platform: 'tomato' as const,
  board: 'bestseller' as const,
  timeWindow: 'week' as const,
  intent: 'topic_scan' as const,
  language: 'zh' as const,
}

describe('oracle:run-in-session broadcasts (#100649)', () => {
  let tmp: string
  let store: SessionStore
  let send: ReturnType<typeof vi.fn>
  let handlers: Map<string, (...args: unknown[]) => unknown>

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'oracle-handlers-'))
    store = new SessionStore({ scratchRoot: join(tmp, 'scratch') })
    send = vi.fn()
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
      { webContents: { send } } as never,
    ])
    handlers = new Map()
    vi.mocked(ipcMain.handle).mockImplementation((channel, fn) => {
      handlers.set(channel, fn as (...args: unknown[]) => unknown)
      return undefined as never
    })
    __resetToolCallGatesForTests()
    __resetOracleServiceForTests()
    wireOracleHandlers({ sessionStore: store })
  })

  afterEach(() => {
    __resetOracleServiceForTests()
    __resetToolCallGatesForTests()
    rmSync(tmp, { recursive: true, force: true })
  })

  function getHandler(channel: string) {
    const fn = handlers.get(channel)
    if (!fn) throw new Error(`missing handler ${channel}`)
    return fn
  }

  function sessionEvents() {
    return send.mock.calls
      .filter((c) => c[0] === 'event:session-updated')
      .map((c) => c[1] as { id: string; ref?: { id: string; messageCount: number; bookId?: string } })
  }

  function streamingDoneEvents() {
    return send.mock.calls
      .filter((c) => c[0] === 'event:chat-streaming-done')
      .map((c) => c[1] as { sessionId: string; messageId: string; ok: boolean; error?: string })
  }

  async function approveFirstProposal(): Promise<void> {
    // Flush proposal broadcast then resolve gate from toolCallId in proposal
    await Promise.resolve()
    const proposal = send.mock.calls.find((c) => c[0] === 'event:tool-call-proposal')
    expect(proposal).toBeTruthy()
    const toolCallId = (proposal![1] as { toolCallId: string }).toolCallId
    expect(resolveToolCallGate(toolCallId, { decision: 'approve' })).toBe(true)
  }

  async function declineFirstProposal(): Promise<void> {
    await Promise.resolve()
    const proposal = send.mock.calls.find((c) => c[0] === 'event:tool-call-proposal')
    expect(proposal).toBeTruthy()
    const toolCallId = (proposal![1] as { toolCallId: string }).toolCallId
    expect(resolveToolCallGate(toolCallId, { decision: 'decline' })).toBe(true)
  }

  it('pending + decline emit session-updated {id,ref} and chat-streaming-done', async () => {
    const ref = store.createScratch({ title: 'Oracle scratch' })
    const run = getHandler('oracle:run-in-session')
    const p = run({}, {
      sessionId: ref.id,
      userText: '/oracle 扫榜',
      input: baseInput,
    }) as Promise<unknown>
    await declineFirstProposal()
    const result = await p
    expect(result).toMatchObject({ ok: false, code: 'consent_declined' })

    const updates = sessionEvents()
    expect(updates.length).toBeGreaterThanOrEqual(2)
    for (const u of updates) {
      expect(u.id).toBe(ref.id)
      expect(u.ref).toBeTruthy()
      expect(u.ref!.id).toBe(ref.id)
      expect(typeof u.ref!.messageCount).toBe('number')
    }
    const done = streamingDoneEvents()
    expect(done).toHaveLength(1)
    expect(done[0]).toMatchObject({
      sessionId: ref.id,
      ok: false,
      error: 'user declined',
    })
    expect(done[0]!.messageId).toBeTruthy()
  })

  it('failure emits session-updated {id,ref} + chat-streaming-done ok:false', async () => {
    configureSharedOracleRunner({
      listProfiles: () => [profile({ id: 'xai', apiKey: 'xk' })],
      researchFn: async (): Promise<XaiResearchOutcome> => ({
        ok: false,
        error: 'quota exceeded',
        errorCategory: 'quota',
      }),
      loadSystemPrompt: () => 'sys',
    })
    const ref = store.createScratch({ title: 'Oracle fail' })
    const run = getHandler('oracle:run-in-session')
    const p = run({}, {
      sessionId: ref.id,
      userText: '/oracle 扫榜',
      input: baseInput,
    }) as Promise<unknown>
    await approveFirstProposal()
    const result = await p
    expect(result).toMatchObject({ ok: false })

    const updates = sessionEvents()
    expect(updates.every((u) => u.ref && u.ref.id === ref.id)).toBe(true)
    const done = streamingDoneEvents()
    expect(done).toHaveLength(1)
    expect(done[0]).toMatchObject({
      sessionId: ref.id,
      ok: false,
      error: 'quota exceeded',
    })
  })

  it('success emits session-updated {id,ref} + chat-streaming-done ok:true', async () => {
    configureSharedOracleRunner({
      listProfiles: () => [profile({ id: 'xai', apiKey: 'xk' })],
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
    const ref = store.createScratch({ title: 'Oracle ok' })
    const run = getHandler('oracle:run-in-session')
    const p = run({}, {
      sessionId: ref.id,
      userText: '/oracle 扫榜',
      input: baseInput,
    }) as Promise<unknown>
    await approveFirstProposal()
    const result = await p
    expect(result).toMatchObject({ ok: true })

    const updates = sessionEvents()
    expect(updates.length).toBeGreaterThanOrEqual(2)
    expect(updates.every((u) => u.ref && u.id === ref.id)).toBe(true)
    // No bare {id}-only payloads
    expect(updates.every((u) => 'ref' in u && u.ref != null)).toBe(true)
    const done = streamingDoneEvents()
    expect(done).toHaveLength(1)
    expect(done[0]).toMatchObject({ sessionId: ref.id, ok: true })
    expect(done[0]!.error).toBeUndefined()
  })

  it('A→B book switch mid-run still re-reads via captured loc bookRoot A (#101066)', async () => {
    const bookA = join(tmp, 'book-a')
    const bookB = join(tmp, 'book-b')
    mkdirSync(bookA, { recursive: true })
    mkdirSync(bookB, { recursive: true })

    let currentPath = bookA
    const bookManager = {
      getCurrent: () => ({
        summary: {
          path: currentPath,
          bookId: currentPath === bookA ? 'book-a' : 'book-b',
          genre: currentPath === bookA ? '玄幻' : '都市',
        },
      }),
    }

    handlers.clear()
    send.mockClear()
    __resetToolCallGatesForTests()
    __resetOracleServiceForTests()
    wireOracleHandlers({ sessionStore: store, bookManager: bookManager as never })

    let releaseResearch!: () => void
    const holdResearch = new Promise<void>((resolve) => {
      releaseResearch = resolve
    })
    let researchStarted = false

    configureSharedOracleRunner({
      listProfiles: () => [profile({ id: 'xai', apiKey: 'xk' })],
      researchFn: async (): Promise<XaiResearchOutcome> => {
        researchStarted = true
        // Switch active book while provider call is in-flight
        currentPath = bookB
        await holdResearch
        return {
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
        }
      },
      loadSystemPrompt: () => 'sys',
    })

    const ref = store.createInBook({
      bookRoot: bookA,
      bookId: 'book-a',
      title: 'Book A Oracle',
    })
    const run = getHandler('oracle:run-in-session')
    const p = run({}, {
      sessionId: ref.id,
      userText: '/oracle 扫榜',
      input: { ...baseInput, bookId: 'book-a' },
    }) as Promise<unknown>
    await approveFirstProposal()
    // Allow researchFn to start and flip current → B
    for (let i = 0; i < 10 && !researchStarted; i += 1) {
      await Promise.resolve()
    }
    expect(researchStarted).toBe(true)
    expect(currentPath).toBe(bookB)
    releaseResearch()
    const result = await p
    expect(result).toMatchObject({ ok: true })

    const updates = sessionEvents()
    expect(updates.length).toBeGreaterThanOrEqual(2)
    expect(updates.every((u) => u.ref?.bookId === 'book-a')).toBe(true)
    // Session durable under book A root, not B
    const fromA = store.read({ id: ref.id, scope: 'book', bookRoot: bookA })
    expect(fromA?.bookId).toBe('book-a')
    expect(fromA?.messages.length).toBeGreaterThan(0)
    expect(store.read({ id: ref.id, scope: 'book', bookRoot: bookB })).toBeNull()
  })

  it('running-state persistence throw after register still unregisters (#102312)', async () => {
    configureSharedOracleRunner({
      listProfiles: () => [profile({ id: 'xai', apiKey: 'xk' })],
      researchFn: async () => {
        throw new Error('research must not run after persist fault')
      },
      loadSystemPrompt: () => 'sys',
    })
    const spy = vi.spyOn(store, 'patchPendingAssistantSegments').mockImplementation(function (
      this: SessionStore,
      input,
    ) {
      const seg = input.segments[0]
      if (seg && seg.kind === 'toolCall' && seg.state === 'running') {
        throw new Error('persist running boom')
      }
      return SessionStore.prototype.patchPendingAssistantSegments.call(this, input)
    })

    const ref = store.createScratch({ title: 'Oracle leak' })
    const run = getHandler('oracle:run-in-session')
    const p = run({}, {
      sessionId: ref.id,
      userText: '/oracle 扫榜',
      input: baseInput,
    }) as Promise<unknown>
    await approveFirstProposal()
    await expect(p).rejects.toThrow(/persist running boom/)
    expect(activeOracleRunCount()).toBe(0)
    spy.mockRestore()
  })
})
