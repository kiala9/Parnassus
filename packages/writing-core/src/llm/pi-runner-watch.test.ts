/**
 * LLM hardening T4: RequestWatch integration on both pi-runner paths.
 * Mock provider scripts per scenario; fake timers drive deadlines/backoff.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LlmHealthEvent, MusesEvent } from '@muses/writing-contracts'
import { EventBus } from '../events/event-bus.js'
import {
  executeStreamWithInstrumentation,
  executeWithInstrumentation,
} from './pi-runner.js'
import { WatchTimeoutError, hardCapForAgent } from './request-watch.js'
import type { AgentRuntimeRequest, PhysicalProviderCallPhaseV0 } from './agent-runtime.js'
import type {
  PresetConfig,
  ProviderConfig,
  ProviderStoreReadable,
} from './model-handle.js'

const piAiMocks = vi.hoisted(() => ({
  calculateCost: vi.fn(),
  complete: vi.fn(),
  getModel: vi.fn(),
  stream: vi.fn(),
  getSupportedThinkingLevels: vi.fn(() => ['off']),
}))

vi.mock('@earendil-works/pi-ai', () => ({
  calculateCost: piAiMocks.calculateCost,
  complete: piAiMocks.complete,
  getModel: piAiMocks.getModel,
  stream: piAiMocks.stream,
  getSupportedThinkingLevels: piAiMocks.getSupportedThinkingLevels,
}))

function makeBus(): { bus: EventBus; events: MusesEvent[] } {
  const bus = new EventBus()
  const events: MusesEvent[] = []
  bus.onAny((event) => {
    events.push(event)
  })
  return { bus, events }
}

function healthStates(events: MusesEvent[]): string[] {
  return events
    .filter((e): e is LlmHealthEvent => e.type === 'llm.health')
    .map((e) => e.state)
}

function healthEvents(events: MusesEvent[]): LlmHealthEvent[] {
  return events.filter((e): e is LlmHealthEvent => e.type === 'llm.health')
}

const profile: ProviderConfig = {
  id: 'p1',
  kind: 'preset',
  presetId: 'openai',
  baseURL: 'https://api.openai.com/v1',
  apiKeySource: 'manual',
  apiKey: 'sk-test',
}

const presets: readonly PresetConfig[] = [
  { id: 'openai', oauthProviderKey: 'openai-codex' },
]

const providerStore: ProviderStoreReadable = {
  get: (id) => (id === 'p1' ? profile : undefined),
  getActive: () => profile,
  getPreset: (id) => presets.find((preset) => preset.id === id),
}

function baseReq(
  overrides: Partial<AgentRuntimeRequest> = {},
): AgentRuntimeRequest {
  return {
    agent: 'writer',
    stage: 'writing',
    bookId: 'book-1',
    chapter: 3,
    messages: [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hello' },
    ],
    route: {
      matched: true,
      provider: 'p1',
      model: 'gpt-5',
      temperature: 0.7,
    },
    ...overrides,
  }
}

function responseWithText(text: string) {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-completions',
    provider: 'openai',
    model: 'gpt-5',
    usage: {
      input: 100,
      output: 50,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 150,
      cost: { input: 0.001, output: 0.0032, cacheRead: 0, cacheWrite: 0, total: 0.0042 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  }
}

beforeEach(() => {
  vi.useRealTimers()
  piAiMocks.calculateCost.mockReset()
  piAiMocks.complete.mockReset()
  piAiMocks.getModel.mockReset()
  piAiMocks.getModel.mockReturnValue(undefined)
  piAiMocks.stream.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// complete() path
// ---------------------------------------------------------------------------

describe('complete() path with watch', () => {
  it('fences CONNECT and MODEL_REQUEST but counts only the successful model request', async () => {
    const phases: PhysicalProviderCallPhaseV0[] = []
    piAiMocks.complete.mockImplementation(
      (_model: unknown, _context: unknown, options: {
        beforePhysicalProviderCall?: (phase: PhysicalProviderCallPhaseV0) => void
      }) => {
        options.beforePhysicalProviderCall?.('CONNECT')
        options.beforePhysicalProviderCall?.('MODEL_REQUEST')
        return Promise.resolve(responseWithText('phase-safe'))
      },
    )
    const { bus, events } = makeBus()
    const result = await executeWithInstrumentation(providerStore, bus, undefined, baseReq({
      beforePhysicalProviderCall: (phase) => { phases.push(phase) },
    }))
    expect(result.content).toBe('phase-safe')
    expect(phases).toEqual(['CONNECT', 'MODEL_REQUEST'])
    expect(events.find((event) => event.type === 'llm.call')).toMatchObject({
      status: 'success',
      providerRequestCount: 1,
    })
  })

  it('restores exact STALE_CONTEXT when a microtask drifts between CONNECT and MODEL_REQUEST', async () => {
    let stale = false
    const phases: PhysicalProviderCallPhaseV0[] = []
    const staleError = Object.assign(new Error('STALE_CONTEXT: drift after transport connect'), {
      code: 'STALE_CONTEXT' as const,
    })
    piAiMocks.complete.mockImplementation(
      (_model: unknown, _context: unknown, options: {
        beforePhysicalProviderCall?: (phase: PhysicalProviderCallPhaseV0) => void
      }) => {
        options.beforePhysicalProviderCall?.('CONNECT')
        return Promise.resolve().then(() => {
          options.beforePhysicalProviderCall?.('MODEL_REQUEST')
          return responseWithText('must-not-start')
        })
      },
    )
    const { bus, events } = makeBus()
    let received: unknown
    try {
      await executeWithInstrumentation(providerStore, bus, undefined, baseReq({
        beforePhysicalProviderCall: (phase) => {
          phases.push(phase)
          if (phase === 'CONNECT') queueMicrotask(() => { stale = true })
          if (phase === 'MODEL_REQUEST' && stale) throw staleError
        },
      }))
    } catch (cause) {
      received = cause
    }
    expect(received).toBe(staleError)
    expect(phases).toEqual(['CONNECT', 'MODEL_REQUEST'])
    expect(events.find((event) => event.type === 'llm.call')).toMatchObject({
      status: 'failed',
      providerRequestCount: 0,
    })
  })

  it('re-fences the final physical complete start after transient retry microtask drift', async () => {
    vi.useFakeTimers()
    let stale = false
    let physicalCalls = 0
    piAiMocks.complete.mockImplementation(
      (_model: unknown, _context: unknown, options: { beforePhysicalProviderCall?: () => void }) => {
        options.beforePhysicalProviderCall?.()
        physicalCalls += 1
        if (physicalCalls === 1) {
          queueMicrotask(() => { stale = true })
          return Promise.reject(new Error('connect ECONNREFUSED 1.2.3.4:443'))
        }
        return Promise.resolve(responseWithText('must-not-run'))
      },
    )
    const { bus } = makeBus()
    const promise = executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({
        beforePhysicalProviderCall: () => {
          if (stale) throw new Error('STALE_CONTEXT: exact provider pin drifted')
        },
      }),
    )
    const rejected = expect(promise).rejects.toThrow(/STALE_CONTEXT/)
    await vi.advanceTimersByTimeAsync(2_001)
    await rejected
    expect(piAiMocks.complete).toHaveBeenCalledTimes(2)
    expect(physicalCalls).toBe(1)
  })

  it('transient connection error retries with backoff and succeeds on attempt 2', async () => {
    vi.useFakeTimers()
    let call = 0
    piAiMocks.complete.mockImplementation(
      (_model: unknown, _context: unknown, options: { beforePhysicalProviderCall?: () => void }) => {
        options.beforePhysicalProviderCall?.()
        call += 1
        return call === 1
          ? Promise.reject(new Error('connect ECONNREFUSED 1.2.3.4:443'))
          : Promise.resolve(responseWithText('recovered'))
      },
    )
    const { bus, events } = makeBus()

    const promise = executeWithInstrumentation(providerStore, bus, undefined, baseReq())
    await vi.advanceTimersByTimeAsync(2_001) // backoff base 2s
    const result = await promise

    expect(result.content).toBe('recovered')
    expect(piAiMocks.complete).toHaveBeenCalledTimes(2)
    expect(healthStates(events)).toEqual([
      'connecting', 'streaming', 'retrying', 'connecting', 'streaming', 'ok',
    ])
    const retrying = healthEvents(events).find((e) => e.state === 'retrying')
    expect(retrying).toMatchObject({
      classification: 'transient',
      attempt: 2,
      maxAttempts: 5,
      nextRetryMs: 2_000,
    })
    const llmCall = events.find((e) => e.type === 'llm.call')
    expect(llmCall).toMatchObject({ status: 'success', providerRequestCount: 2 })
  })

  it('Architect complete() must not inherit streaming output-idle (6min still under hard cap)', async () => {
    vi.useFakeTimers()
    piAiMocks.complete.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve(responseWithText('architect complete body')), 6 * 60_000)
        }),
    )
    const { bus } = makeBus()
    const promise = executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ agent: 'architect', stage: 'architecting', chapter: 0 }),
    )
    await vi.advanceTimersByTimeAsync(6 * 60_000 + 1)
    const result = await promise
    expect(result.content).toBe('architect complete body')
    expect(piAiMocks.complete).toHaveBeenCalledTimes(1)
  })

  it('429 with Retry-After: 7 delays the next attempt ~7s', async () => {
    vi.useFakeTimers()
    piAiMocks.complete
      .mockRejectedValueOnce(
        Object.assign(new Error('HTTP 429 too many requests'), {
          headers: { 'retry-after': '7' },
        }),
      )
      .mockResolvedValueOnce(responseWithText('after 429'))
    const { bus } = makeBus()

    const promise = executeWithInstrumentation(providerStore, bus, undefined, baseReq())
    await vi.advanceTimersByTimeAsync(6_900)
    expect(piAiMocks.complete).toHaveBeenCalledTimes(1) // still waiting
    await vi.advanceTimersByTimeAsync(200)
    const result = await promise
    expect(result.content).toBe('after 429')
    expect(piAiMocks.complete).toHaveBeenCalledTimes(2)
  })

  it('hang past the hard cap → expensive-timeout, exactly 1 retry, typed failure', async () => {
    vi.useFakeTimers()
    piAiMocks.complete.mockImplementation(
      (_model: unknown, _context: unknown, options: { beforePhysicalProviderCall?: () => void }) => {
        options.beforePhysicalProviderCall?.()
        return new Promise(() => {})
      },
    )
    const { bus, events } = makeBus()
    const cap = hardCapForAgent('planner') // 20min

    const promise = executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ agent: 'planner', stage: 'planning' }),
    )
    const expectation = expect(promise).rejects.toBeInstanceOf(WatchTimeoutError)
    await vi.advanceTimersByTimeAsync(cap + 1) // attempt 1 killed
    await vi.advanceTimersByTimeAsync(2_000) // backoff
    await vi.advanceTimersByTimeAsync(cap + 1) // attempt 2 killed → budget exhausted
    await expectation

    expect(piAiMocks.complete).toHaveBeenCalledTimes(2)
    const states = healthStates(events)
    expect(states.filter((s) => s === 'retrying')).toHaveLength(1)
    expect(states[states.length - 1]).toBe('failed')
    const failed = healthEvents(events).find((e) => e.state === 'failed')
    expect(failed).toMatchObject({ classification: 'expensive-timeout' })
    // luga review nit 2: maxAttempts reflects the class budget (1 retry =
    // 2 attempts total), not the flat transient budget of 5.
    const expensiveRetrying = healthEvents(events).find((e) => e.state === 'retrying')
    expect(expensiveRetrying).toMatchObject({ attempt: 2, maxAttempts: 2 })
    expect(failed).toMatchObject({ maxAttempts: 2 })
    const llmCall = events.find((e) => e.type === 'llm.call')
    expect(llmCall).toMatchObject({ status: 'failed', providerRequestCount: 2 })
  })

  it('permanent 400 fails immediately with zero retries', async () => {
    piAiMocks.complete.mockRejectedValue(new Error('HTTP 400 invalid request'))
    const { bus, events } = makeBus()

    await expect(
      executeWithInstrumentation(providerStore, bus, undefined, baseReq()),
    ).rejects.toThrow(/400/)

    expect(piAiMocks.complete).toHaveBeenCalledTimes(1)
    expect(healthStates(events)).toEqual(['connecting', 'streaming', 'failed'])
    expect(healthEvents(events)[2]).toMatchObject({ classification: 'permanent' })
  })

  it('user abort during the retry countdown stops everything with no failed health event', async () => {
    vi.useFakeTimers()
    const ctrl = new AbortController()
    piAiMocks.complete.mockRejectedValue(new Error('connect ECONNRESET'))
    const { bus, events } = makeBus()

    const promise = executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ signal: ctrl.signal }),
    )
    const expectation = expect(promise).rejects.toThrow(/abort/i)
    await vi.advanceTimersByTimeAsync(500) // inside the 2s backoff sleep
    ctrl.abort()
    await expectation

    expect(piAiMocks.complete).toHaveBeenCalledTimes(1)
    expect(healthStates(events)).not.toContain('failed')
  })
})

// ---------------------------------------------------------------------------
// stream path
// ---------------------------------------------------------------------------

describe('stream path with watch', () => {
  it('re-fences the final physical stream start after retry microtask drift', async () => {
    vi.useFakeTimers()
    let stale = false
    let physicalCalls = 0
    piAiMocks.stream.mockImplementation(
      (_model: unknown, _context: unknown, options: { beforePhysicalProviderCall?: () => void }) => {
        options.beforePhysicalProviderCall?.()
        physicalCalls += 1
        if (physicalCalls === 1) {
          queueMicrotask(() => { stale = true })
          return (async function* () {
            throw new Error('connect ECONNREFUSED 1.2.3.4:443')
          })()
        }
        return (async function* () {
          yield { type: 'done', reason: 'stop', message: responseWithText('must-not-run') } as const
        })()
      },
    )
    const { bus } = makeBus()
    const promise = executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({
        beforePhysicalProviderCall: () => {
          if (stale) throw new Error('STALE_CONTEXT: exact stream pin drifted')
        },
      }),
      {},
    )
    const rejected = expect(promise).rejects.toThrow(/STALE_CONTEXT/)
    await vi.advanceTimersByTimeAsync(2_001)
    await rejected
    expect(piAiMocks.stream).toHaveBeenCalledTimes(2)
    expect(physicalCalls).toBe(1)
  })

  it('TTFB hang (no first event within 90s) → transient retry → succeeds on attempt 2', async () => {
    vi.useFakeTimers()
    let call = 0
    piAiMocks.stream.mockImplementation(() => {
      call += 1
      if (call === 1) {
        return (async function* () {
          await new Promise<never>(() => {}) // never emits anything
        })()
      }
      return (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'text_delta', delta: 'second attempt content' } as const
        yield { type: 'done', reason: 'stop', message: responseWithText('second attempt content') } as const
      })()
    })
    const { bus, events } = makeBus()

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq(), {},
    )
    await vi.advanceTimersByTimeAsync(90_001) // TTFB fires
    await vi.advanceTimersByTimeAsync(2_001) // backoff
    const result = await promise

    expect(result.content).toBe('second attempt content')
    expect(piAiMocks.stream).toHaveBeenCalledTimes(2)
    const retrying = healthEvents(events).find((e) => e.state === 'retrying')
    expect(retrying).toMatchObject({ classification: 'transient' })
    expect(healthStates(events)[healthStates(events).length - 1]).toBe('ok')
  })

  it('IRON RULE: pre-sentinel silence within the hard cap is never killed', async () => {
    vi.useFakeTimers()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        // 15 minutes of silent thinking (writer hard cap is 20min) — the old
        // generic idle timeout would have killed this; the watch must not.
        await new Promise((resolve) => setTimeout(resolve, 15 * 60_000))
        yield { type: 'text_delta', delta: '迟到但完整的正文。' } as const
        yield { type: 'done', reason: 'stop', message: responseWithText('迟到但完整的正文。') } as const
      })(),
    )
    const { bus } = makeBus()

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq(), {},
    )
    await vi.advanceTimersByTimeAsync(15 * 60_000 + 1)
    const result = await promise
    expect(result.content).toContain('迟到但完整的正文')
    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
  })

  it('Architect: thinking/text refresh the 5min output-idle; silence past 5min would kill', async () => {
    vi.useFakeTimers()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        // Refresh just before the 5min quiet ceiling twice, then finish.
        await new Promise((resolve) => setTimeout(resolve, 299_000))
        yield { type: 'thinking_delta', delta: '仍在推演…' } as const
        await new Promise((resolve) => setTimeout(resolve, 299_000))
        yield { type: 'text_delta', delta: '=== SECTION: story_frame ===\nFrame.\n' } as const
        yield {
          type: 'done',
          reason: 'stop',
          message: responseWithText('=== SECTION: story_frame ===\nFrame.\n'),
        } as const
      })(),
    )
    const { bus } = makeBus()
    const promise = executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ agent: 'architect', stage: 'architecting', chapter: 0 }),
      {},
    )
    await vi.advanceTimersByTimeAsync(299_000 + 299_000 + 1)
    const result = await promise
    expect(result.content).toContain('story_frame')
    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
  })

  it('Architect: no text/thinking for 5min after start → output-idle expensive timeout', async () => {
    vi.useFakeTimers()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        await new Promise<never>(() => {}) // hang forever — only the watch may end it
      })(),
    )
    const { bus, events } = makeBus()
    const promise = executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ agent: 'architect', stage: 'architecting', chapter: 0 }),
      {},
    )
    const expectation = expect(promise).rejects.toSatisfy((err: unknown) => {
      return err instanceof WatchTimeoutError && err.reason === 'output-idle'
    })
    // First output-idle → one expensive retry → second output-idle → fail.
    await vi.advanceTimersByTimeAsync(300_001)
    await vi.advanceTimersByTimeAsync(2_001)
    await vi.advanceTimersByTimeAsync(300_001)
    await expectation
    expect(piAiMocks.stream).toHaveBeenCalledTimes(2)
    const failed = healthEvents(events).find((e) => e.state === 'failed')
    expect(failed).toMatchObject({ classification: 'expensive-timeout' })
  })

  it('post-sentinel thinking flood: writer settles immediately (settleMs 0, 卡 CHAPTER END regression)', async () => {
    vi.useFakeTimers()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'text_delta', delta: '正文。\n=== CHAPTER_END ===\n' } as const
        // Reasoning model keeps thinking forever after the sentinel, one delta
        // every 5s — under the old per-event 30s idle this never settled.
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 5_000))
          yield { type: 'thinking_delta', delta: 'still thinking…' } as const
        }
      })(),
    )
    const { bus, events } = makeBus()

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq(), {},
    )
    // writer contract: settleMs 0 — nothing legitimate follows CHAPTER_END,
    // so the stream settles on sighting, well before the first 5s thinking delta.
    await vi.advanceTimersByTimeAsync(1_000)
    const result = await promise

    expect(result).toMatchObject({
      status: 'degraded',
      stopReason: 'stream_settled_after_terminal_sentinel',
    })
    expect(result.content).toContain('CHAPTER_END')
    expect(healthStates(events)).toContain('settling')
    expect(healthStates(events)[healthStates(events).length - 1]).toBe('ok')
  })

  it('post-sentinel thinking flood: reviser still settles at +15s (NOTES window preserved)', async () => {
    vi.useFakeTimers()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'text_delta', delta: '修订稿。\n=== REVISION_END ===\n' } as const
        // Delayed tail sections (NOTES) may land up to ~10s after the
        // sentinel — the reviser's 15s settle window must survive.
        await new Promise((resolve) => setTimeout(resolve, 10_000))
        yield { type: 'text_delta', delta: '=== NOTES ===\n迟到的批注。' } as const
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 5_000))
          yield { type: 'thinking_delta', delta: 'still thinking…' } as const
        }
      })(),
    )
    const { bus, events } = makeBus()

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq({ agent: 'reviser', stage: 'revising' }), {},
    )
    await vi.advanceTimersByTimeAsync(15_001 + 5_000)
    const result = await promise

    expect(result).toMatchObject({
      status: 'degraded',
      stopReason: 'stream_settled_after_terminal_sentinel',
    })
    expect(result.content).toContain('迟到的批注')
    expect(healthStates(events)).toContain('settling')
    expect(healthStates(events)[healthStates(events).length - 1]).toBe('ok')
  })

  it('hard cap mid-stream after output started → typed failure, NO retry (double-delivery guard)', async () => {
    vi.useFakeTimers()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 60_000))
          yield { type: 'text_delta', delta: 'more text ' } as const
        }
      })(),
    )
    const { bus, events } = makeBus()
    const cap = hardCapForAgent('writer')

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq(), {},
    )
    const expectation = expect(promise).rejects.toBeInstanceOf(WatchTimeoutError)
    await vi.advanceTimersByTimeAsync(cap + 60_001)
    await expectation

    expect(piAiMocks.stream).toHaveBeenCalledTimes(1) // no reissue after partial output
    const failed = healthEvents(events).find((e) => e.state === 'failed')
    expect(failed).toMatchObject({ classification: 'expensive-timeout' })
  })

  it('user abort during stream retry countdown → immediate abort, no attempt 2, no failed health', async () => {
    vi.useFakeTimers()
    const ctrl = new AbortController()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        throw new Error('connect ECONNREFUSED 1.2.3.4:443')
      })(),
    )
    const { bus, events } = makeBus()

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq({ signal: ctrl.signal }), {},
    )
    const expectation = expect(promise).rejects.toThrow(/abort/i)
    await vi.advanceTimersByTimeAsync(500) // inside backoff sleep
    ctrl.abort()
    await expectation

    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
    expect(healthStates(events)).not.toContain('failed')
  })

  it('stream 401 → token refresh → retry once (parity with complete path)', async () => {
    piAiMocks.getModel.mockReturnValue({
      id: 'gpt-5.5',
      name: 'gpt-5.5',
      api: 'openai-codex-responses',
      provider: 'openai-codex',
      baseUrl: 'https://chatgpt.com/backend-api',
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 400000,
      maxTokens: 16384,
    })
    const oauthProfile: ProviderConfig = {
      ...profile,
      useOauth: true,
      oauthTokenRef: 'ref-1',
      apiKey: '',
    } as ProviderConfig
    const oauthProviderStore: ProviderStoreReadable = {
      get: (id) => (id === 'p1' ? oauthProfile : undefined),
      getActive: () => oauthProfile,
      getPreset: (id) => presets.find((p) => p.id === id),
    }
    const refresh = vi.fn(async () => ({
      refresh: 'r',
      access: 'at-fresh',
      expires: Date.now() + 3600_000,
    }))
    const oauthStore = {
      get: () => ({ refresh: 'r', access: 'at-stale', expires: Date.now() + 3600_000 }),
      refresh,
    }
    const keysSeen: string[] = []
    let call = 0
    piAiMocks.stream.mockImplementation(
      (_model: unknown, _ctx: unknown, opts: {
        apiKey: string
        beforePhysicalProviderCall?: () => void
      }) => {
        opts.beforePhysicalProviderCall?.()
        keysSeen.push(opts.apiKey)
        call += 1
        if (call === 1) {
          return (async function* () {
            throw new Error('HTTP 401 Unauthorized')
          })()
        }
        return (async function* () {
          yield { type: 'start', partial: {} } as const
          yield { type: 'text_delta', delta: 'authed' } as const
          yield { type: 'done', reason: 'stop', message: responseWithText('authed') } as const
        })()
      },
    )
    const { bus, events } = makeBus()

    const result = await executeStreamWithInstrumentation(
      oauthProviderStore,
      bus,
      undefined,
      baseReq({ route: { ...baseReq().route, model: 'gpt-5.5' } }),
      {},
      undefined,
      oauthStore,
    )

    expect(result.content).toBe('authed')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(piAiMocks.stream).toHaveBeenCalledTimes(2)
    expect(keysSeen[1]).toBe('at-fresh')
    expect(events.find((event) => event.type === 'llm.call')).toMatchObject({
      status: 'success',
      providerRequestCount: 2,
    })
  })

  it('pre-output transient stream failure retries and delivers clean content once', async () => {
    vi.useFakeTimers()
    let call = 0
    piAiMocks.stream.mockImplementation(() => {
      call += 1
      if (call === 1) {
        return (async function* () {
          throw new Error('fetch failed')
        })()
      }
      return (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'text_delta', delta: 'clean' } as const
        yield { type: 'done', reason: 'stop', message: responseWithText('clean') } as const
      })()
    })
    const { bus } = makeBus()
    const seen: string[] = []

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq(),
      { onTextDelta: (d) => seen.push(d) },
    )
    await vi.advanceTimersByTimeAsync(2_001)
    const result = await promise

    expect(result.content).toBe('clean')
    expect(seen.join('')).toBe('clean') // no duplicated partials from attempt 1
    expect(piAiMocks.stream).toHaveBeenCalledTimes(2)
  })
})
