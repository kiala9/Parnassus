/**
 * Ship 5 layer-1: mid-body SSE `terminated`专项.
 *
 * Root cause (reviewer-verified against pi-ai 0.74.2): pi-ai retries only the
 * connect phase; once the response body is being read, an Undici `terminated`
 * surfaces as an `error` stream event (errorMessage flattened, cause dropped)
 * and Muses neither classified it transient nor retried — and ANY thinking
 * delta set outputDelivered, disabling retry even with zero text tokens.
 *
 * Lock-in:
 *  1. terminated carries whatever diagnostic chain pi-ai preserved (cause).
 *  2. thinking-only terminated → rollback signal + auto-retry.
 *  3. partial-text terminated → fail-closed (no retry).
 *  4. terminated after a completed tool call → fail-closed.
 *  5. persistent terminated exhausts at 3 total attempts, then typed failure.
 *  6. non-terminated unknown stream error mid-thinking → fail-closed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LlmHealthEvent, MusesEvent } from '@muses/writing-contracts'
import { EventBus } from '../events/event-bus.js'
import {
  PiAiProviderError,
  executeStreamWithInstrumentation,
} from './pi-runner.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'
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

function zeroUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  }
}

function responseWithText(text: string) {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-completions',
    provider: 'openai',
    model: 'gpt-5',
    usage: { ...zeroUsage(), input: 100, output: 50, totalTokens: 150 },
    stopReason: 'stop',
    timestamp: Date.now(),
  }
}

/** The shape pi-ai pushes when the SSE body read dies mid-stream: an `error`
 * event whose AssistantMessage carries only the flattened errorMessage (plus,
 * on some transports, structured diagnostics). */
function terminatedErrorEvent(diagnostics?: readonly unknown[]) {
  return {
    type: 'error',
    reason: 'error',
    error: {
      role: 'assistant',
      content: [],
      api: 'openai-codex-responses',
      provider: 'openai-codex',
      model: 'gpt-5',
      usage: zeroUsage(),
      stopReason: 'error',
      errorMessage: 'terminated',
      ...(diagnostics ? { diagnostics } : {}),
      timestamp: Date.now(),
    },
  } as const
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

describe('Ship 5 layer-1: terminated mid-body stream failure', () => {
  it('1. terminated with diagnostics: classified transient AND the diagnostic chain is preserved as cause', async () => {
    // Partial text delivered → fail-closed (no retry), but the thrown typed
    // error must carry whatever pi-ai recorded about the underlying failure,
    // and the failure classification must be transient.
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'text_delta', delta: 'partial body' } as const
        yield terminatedErrorEvent([
          {
            type: 'provider_transport_failure',
            timestamp: Date.now(),
            error: {
              name: 'SocketError',
              message: 'other side closed',
              code: 'UND_ERR_SOCKET',
            },
            details: { configuredTransport: 'sse' },
          },
        ])
      })(),
    )
    const { bus, events } = makeBus()

    let thrown: unknown
    try {
      await executeStreamWithInstrumentation(providerStore, bus, undefined, baseReq(), {})
    } catch (err) {
      thrown = err
    }

    expect(thrown).toBeInstanceOf(PiAiProviderError)
    const err = thrown as PiAiProviderError
    expect(err.message).toBe('PiAiProviderError: terminated')
    const cause = err.cause as Error | undefined
    expect(cause).toBeInstanceOf(Error)
    expect(cause?.name).toBe('SocketError')
    expect(cause?.message).toBe('other side closed')
    expect((cause as { code?: string }).code).toBe('UND_ERR_SOCKET')
    expect(piAiMocks.stream).toHaveBeenCalledTimes(1) // partial text → no retry
    const failed = healthEvents(events).find((e) => e.state === 'failed')
    expect(failed).toMatchObject({ classification: 'transient' })
  })

  it('2. thinking-only terminated → rollback signal once + auto-retry; only the successful attempt streams on', async () => {
    vi.useFakeTimers()
    let call = 0
    piAiMocks.stream.mockImplementation(() => {
      call += 1
      if (call === 1) {
        return (async function* () {
          yield { type: 'start', partial: {} } as const
          yield { type: 'thinking_delta', delta: 'old plan' } as const
          yield terminatedErrorEvent()
        })()
      }
      return (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'thinking_delta', delta: 'new plan' } as const
        yield { type: 'text_delta', delta: 'full answer' } as const
        yield {
          type: 'done',
          reason: 'stop',
          message: responseWithText('full answer'),
        } as const
      })()
    })
    const { bus, events } = makeBus()
    const seen: string[] = []
    const callbacks = {
      onThinkingDelta: (d: string) => seen.push(`thinking:${d}`),
      onTextDelta: (d: string) => seen.push(`text:${d}`),
      onAttemptRollback: (info: { attempt: number; reason: string }) =>
        seen.push(`rollback:${info.attempt}:${info.reason}`),
    }

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq(), callbacks,
    )
    await vi.advanceTimersByTimeAsync(2_001) // transient backoff
    const result = await promise

    expect(result.content).toBe('full answer')
    expect(piAiMocks.stream).toHaveBeenCalledTimes(2)
    // Rollback fired exactly once, after attempt 1's thinking and BEFORE the
    // retried attempt's deltas — a consumer truncating on the signal ends up
    // with only the successful attempt's thinking (no duplication).
    expect(seen).toEqual([
      'thinking:old plan',
      'rollback:1:PiAiProviderError: terminated',
      'thinking:new plan',
      'text:full answer',
    ])
    const retrying = healthEvents(events).find((e) => e.state === 'retrying')
    expect(retrying).toMatchObject({ classification: 'transient', attempt: 2 })
  })

  it('3. partial-text terminated → NO retry (fail-closed), same typed failure shape as today', async () => {
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'text_delta', delta: 'half a sentence' } as const
        yield terminatedErrorEvent()
      })(),
    )
    const { bus, events } = makeBus()
    const rollback = vi.fn()

    await expect(
      executeStreamWithInstrumentation(
        providerStore, bus, undefined, baseReq(),
        { onTextDelta: () => {}, onAttemptRollback: rollback },
      ),
    ).rejects.toThrow('PiAiProviderError: terminated')

    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
    expect(rollback).not.toHaveBeenCalled()
    expect(healthEvents(events).map((e) => e.state)).not.toContain('retrying')
  })

  it('4. terminated after a completed tool call → NO retry (fail-closed)', async () => {
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield {
          type: 'toolcall_end',
          contentIndex: 0,
          toolCall: { type: 'toolCall', id: 'c1', name: 'plan', arguments: {} },
          partial: {},
        } as const
        yield terminatedErrorEvent()
      })(),
    )
    const { bus } = makeBus()
    const rollback = vi.fn()

    await expect(
      executeStreamWithInstrumentation(
        providerStore, bus, undefined, baseReq(),
        { onToolCall: () => {}, onAttemptRollback: rollback },
      ),
    ).rejects.toThrow('PiAiProviderError: terminated')

    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
    expect(rollback).not.toHaveBeenCalled()
  })

  it('4b. terminated after a partial tool call → NO retry (fail-closed)', async () => {
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield {
          type: 'toolcall_delta',
          contentIndex: 0,
          delta: '{"chapterRange":"2',
          partial: {
            content: [{ type: 'toolCall', name: 'plan', arguments: { chapterRange: '2' } }],
          },
        } as const
        yield terminatedErrorEvent()
      })(),
    )
    const { bus, events } = makeBus()
    const rollback = vi.fn()
    const toolDelta = vi.fn()

    await expect(
      executeStreamWithInstrumentation(
        providerStore, bus, undefined, baseReq(),
        { onToolCallDelta: toolDelta, onAttemptRollback: rollback },
      ),
    ).rejects.toThrow('PiAiProviderError: terminated')

    expect(toolDelta).toHaveBeenCalledTimes(1)
    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
    expect(rollback).not.toHaveBeenCalled()
    expect(healthEvents(events).map((e) => e.state)).not.toContain('retrying')
  })

  it('4c. thinking-only terminated without a rollback consumer → NO retry', async () => {
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'thinking_delta', delta: 'cannot be rolled back' } as const
        yield terminatedErrorEvent()
      })(),
    )
    const { bus, events } = makeBus()

    await expect(
      executeStreamWithInstrumentation(
        providerStore, bus, undefined, baseReq(),
        { onThinkingDelta: () => {} },
      ),
    ).rejects.toThrow('PiAiProviderError: terminated')

    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
    expect(healthEvents(events).map((e) => e.state)).not.toContain('retrying')
  })

  it('4d. a partial tool callback that throws after delivery → NO retry', async () => {
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield {
          type: 'toolcall_delta',
          contentIndex: 0,
          delta: '{"chapterRange":"2',
          partial: {
            content: [{ type: 'toolCall', name: 'plan', arguments: { chapterRange: '2' } }],
          },
        } as const
      })(),
    )
    const { bus, events } = makeBus()
    const persisted: string[] = []

    await expect(
      executeStreamWithInstrumentation(
        providerStore, bus, undefined, baseReq(),
        {
          onToolCallDelta: (event) => {
            persisted.push(event.rawDelta)
            throw new Error('terminated')
          },
          onAttemptRollback: vi.fn(),
        },
      ),
    ).rejects.toThrow('terminated')

    expect(persisted).toEqual(['{"chapterRange":"2'])
    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
    expect(healthEvents(events).map((e) => e.state)).not.toContain('retrying')
  })

  it('5. persistent thinking-only terminated exhausts at 3 total attempts, then surfaces the typed failure', async () => {
    vi.useFakeTimers()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'thinking_delta', delta: 'retry me' } as const
        yield terminatedErrorEvent()
      })(),
    )
    const { bus, events } = makeBus()
    const rollback = vi.fn()

    const promise = executeStreamWithInstrumentation(
      providerStore, bus, undefined, baseReq(),
      { onThinkingDelta: () => {}, onAttemptRollback: rollback },
    )
    const expectation = expect(promise).rejects.toThrow(
      'PiAiProviderError: terminated',
    )
    await vi.advanceTimersByTimeAsync(2_001) // backoff before attempt 2
    await vi.advanceTimersByTimeAsync(4_001) // backoff before attempt 3
    await expectation

    // 1 initial + 2 rollback-retries = 3 total attempts (layer-1 cap).
    expect(piAiMocks.stream).toHaveBeenCalledTimes(3)
    expect(rollback).toHaveBeenCalledTimes(2)
    expect(rollback).toHaveBeenNthCalledWith(1, {
      attempt: 1,
      reason: 'PiAiProviderError: terminated',
    })
    expect(rollback).toHaveBeenNthCalledWith(2, {
      attempt: 2,
      reason: 'PiAiProviderError: terminated',
    })
    const failed = healthEvents(events).find((e) => e.state === 'failed')
    expect(failed).toMatchObject({ classification: 'transient' })
    const llmCall = events.find((e) => e.type === 'llm.call')
    expect(llmCall).toMatchObject({ status: 'failed' })
  })

  it('6. non-terminated unknown stream error mid-thinking → fail-closed (no retry, no rollback)', async () => {
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        yield { type: 'start', partial: {} } as const
        yield { type: 'thinking_delta', delta: 'thinking' } as const
        yield {
          type: 'error',
          reason: 'error',
          error: {
            role: 'assistant',
            content: [],
            api: 'openai-completions',
            provider: 'openai',
            model: 'gpt-5',
            usage: zeroUsage(),
            stopReason: 'error',
            errorMessage: 'weird provider glitch',
            timestamp: Date.now(),
          },
        } as const
      })(),
    )
    const { bus } = makeBus()
    const rollback = vi.fn()

    await expect(
      executeStreamWithInstrumentation(
        providerStore, bus, undefined, baseReq(),
        { onThinkingDelta: () => {}, onAttemptRollback: rollback },
      ),
    ).rejects.toThrow('PiAiProviderError: weird provider glitch')

    expect(piAiMocks.stream).toHaveBeenCalledTimes(1)
    expect(rollback).not.toHaveBeenCalled()
  })
})
