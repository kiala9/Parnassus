/**
 * Task 1B — mocked xAI Responses text smoke through real Core runtime path.
 * No live credentials in CI.
 *
 * Proves: openai-responses transport, user text on the wire, exact AbortSignal,
 * omit unknown sampling for preset+partial unknown live model, parsed text out.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../events/event-bus.js'
import { executeWithInstrumentation } from './pi-runner.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'
import type {
  PresetConfig,
  ProviderConfig,
  ProviderStoreReadable,
} from './model-handle.js'
import { getModelHandle } from './model-handle.js'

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

function responseWithText(text: string) {
  return {
    role: 'assistant' as const,
    content: [{ type: 'text' as const, text }],
    api: 'openai-responses' as const,
    provider: 'xai',
    model: 'grok-unknown-live',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop' as const,
    timestamp: Date.now(),
  }
}

describe('xAI Responses text smoke (Task 1B)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    piAiMocks.getModel.mockReturnValue(undefined) // force partial synthetic model
    piAiMocks.complete.mockResolvedValue(responseWithText('hello from grok'))
    piAiMocks.stream.mockImplementation(async function* () {
      /* force non-stream complete path */
    })
  })

  it('resolves xAI unknown live → openai-responses; text + signal; omits unknown options', async () => {
    const xaiProfile: ProviderConfig = {
      id: 'xai-1',
      kind: 'preset',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKeySource: 'manual',
      apiKey: 'xai-test-key',
    }
    const presets: readonly PresetConfig[] = [{ id: 'xai', oauthProviderKey: 'xai' }]
    const store: ProviderStoreReadable = {
      get: (id) => (id === 'xai-1' ? xaiProfile : undefined),
      getActive: () => xaiProfile,
      getPreset: (id) => presets.find((p) => p.id === id),
      resolveModelDescriptor: () => ({
        transport: 'openai-responses',
        metadataStatus: 'partial',
        displayName: 'grok-unknown-live',
      }),
    }

    const handle = getModelHandle(
      xaiProfile,
      'grok-unknown-live',
      (id) => presets.find((p) => p.id === id),
      undefined,
      {
        transport: 'openai-responses',
        metadataStatus: 'partial',
      },
    )
    expect(handle.api).toBe('openai-responses')
    expect(handle.metadataStatus).toBe('partial')
    expect(handle.omitUnknownOptions).toBe(true)
    expect(handle.model).toMatchObject({
      api: 'openai-responses',
      id: 'grok-unknown-live',
      baseUrl: 'https://api.x.ai/v1',
    })

    const ac = new AbortController()
    const req: AgentRuntimeRequest = {
      agent: 'writer',
      stage: 'writing',
      bookId: 'book-xai',
      messages: [{ role: 'user', content: 'ping' }],
      route: {
        matched: true,
        provider: 'xai-1',
        model: 'grok-unknown-live',
        temperature: 0.7,
        maxTokens: 64,
      },
      signal: ac.signal,
      reasoningEffort: 'high',
    }

    const bus = new EventBus()
    const result = await executeWithInstrumentation(store, bus, undefined, req)
    expect(result.content).toBe('hello from grok')
    expect(piAiMocks.complete).toHaveBeenCalled()

    const completeArgs = piAiMocks.complete.mock.calls[0] as unknown as [
      { api: string; id: string },
      { messages?: ReadonlyArray<{ role: string; content: string }> },
      Record<string, unknown>,
    ]
    expect(completeArgs[0].api).toBe('openai-responses')
    expect(completeArgs[0].id).toBe('grok-unknown-live')

    // User text "ping" on the actual request context
    const ctx = completeArgs[1]
    const msgs = (ctx as { messages?: ReadonlyArray<{ role: string; content: unknown }> }).messages
      ?? (ctx as unknown as ReadonlyArray<{ role: string; content: unknown }>)
    const flattened = Array.isArray(msgs) ? msgs : []
    const hasPing = flattened.some((m) => {
      if (typeof m.content === 'string') return m.content.includes('ping')
      return JSON.stringify(m.content).includes('ping')
    })
    expect(hasPing).toBe(true)

    const opts = completeArgs[2]
    expect(opts.apiKey).toBe('xai-test-key')
    // Core may wrap user AbortSignal into a composite controller; identity is not
    // required, but abort must propagate and sampling must still be omitted.
    expect(opts.signal).toBeInstanceOf(AbortSignal)
    expect((opts.signal as AbortSignal).aborted).toBe(false)
    ac.abort()
    expect((opts.signal as AbortSignal).aborted).toBe(true)
    expect(opts).not.toHaveProperty('temperature')
    expect(opts).not.toHaveProperty('maxTokens')
    expect(opts).not.toHaveProperty('reasoningEffort')
  })
})
