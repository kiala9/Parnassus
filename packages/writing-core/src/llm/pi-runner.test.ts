import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MusesEvent } from '@muses/writing-contracts'
import { EventBus } from '../events/event-bus.js'
import {
  buildLlmCallOptions,
  executeStreamWithInstrumentation,
  executeWithInstrumentation,
  injectAnthropicCacheBoundary,
  STREAM_TERMINAL_SENTINEL_SETTLE_TIMEOUT_MS,
  wireTemperatureFromCallOptions,
} from './pi-runner.js'
import {
  PiAiAgentRuntime,
  type AgentRuntimeRequest,
  type ApiCallLogInfo,
} from './agent-runtime.js'
import type {
  ModelHandle,
  PresetConfig,
  ProviderConfig,
  ProviderStoreReadable,
} from './model-handle.js'

const piAiMocks = vi.hoisted(() => ({
  calculateCost: vi.fn(),
  complete: vi.fn(),
  getModel: vi.fn(),
  stream: vi.fn(),
  // Mirror pi-ai's real getSupportedThinkingLevels: non-reasoning → ['off'];
  // otherwise EXTENDED_THINKING_LEVELS minus any thinkingLevelMap===null, with
  // xhigh only when explicitly mapped. resolveEffectiveReasoning calls this.
  getSupportedThinkingLevels: vi.fn((model: any) => {
    if (!model?.reasoning) return ['off']
    const order = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh']
    return order.filter((level) => {
      const mapped = model.thinkingLevelMap?.[level]
      if (mapped === null) return false
      if (level === 'xhigh') return mapped !== undefined
      return true
    })
  }),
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

function responseWithText(text: string, cost = 0.0042) {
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
      cost: {
        input: 0.001,
        output: 0.0032,
        cacheRead: 0,
        cacheWrite: 0,
        total: cost,
      },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  }
}

function responseWithToolCall(name: string, args: Record<string, unknown>) {
  return {
    ...responseWithText(''),
    content: [{ type: 'toolCall', id: 'call-1', name, arguments: args }],
    stopReason: 'toolUse',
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

describe('buildLlmCallOptions', () => {
  it('Codex OAuth handle omits temperature + maxTokens, keeps reasoning', () => {
    const h = { api: 'openai-codex-responses', oauth: { providerKey: 'openai-codex', tokenRef: 'r' } } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({ route: { ...baseReq().route, maxTokens: 4096 }, reasoningEffort: 'high' }),
      'tok',
    )
    expect(opts.temperature).toBeUndefined()
    expect(opts.maxTokens).toBeUndefined()
    expect(opts.reasoningEffort).toBe('high')
  })

  it('Anthropic handle without model metadata keeps in-range temperature + maxTokens, emits no OpenAI-style reasoningEffort', () => {
    // No model => no thinkingLevelMap => cannot map to a native effort, so no
    // thinking is enabled. streamAnthropic ignores reasoningEffort, so it is not
    // emitted (the old behavior sent an ignored key). In-range temp is unchanged.
    const h = { api: 'anthropic-messages', oauth: { providerKey: 'anthropic', tokenRef: 'r' } } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({ route: { ...baseReq().route, maxTokens: 4096 }, reasoningEffort: 'high' }),
      'tok',
    )
    expect(opts.temperature).toBe(0.7)
    expect(opts.maxTokens).toBe(4096)
    expect(opts.reasoningEffort).toBeUndefined()
    expect(opts.thinkingEnabled).toBeUndefined()
  })

  it('EXACT Architect shape: anthropic claude-opus-4-6 + temp 1.2 + xhigh -> native thinking (effort max), temperature OMITTED (400 fix)', () => {
    const opusModel = {
      id: 'claude-opus-4-6',
      reasoning: true,
      maxTokens: 32000,
      thinkingLevelMap: { minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'max' },
    }
    const h = {
      api: 'anthropic-messages',
      model: opusModel,
      oauth: { providerKey: 'anthropic', tokenRef: 'r' },
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        reasoningEffort: 'xhigh',
        route: { matched: true, provider: 'anthropic', model: 'claude-opus-4-6', temperature: 1.2 },
      }),
      'tok',
    )
    // 400 fix: Anthropic rejects temperature > 1.0 and requires it unset under
    // extended thinking -> omitted entirely.
    expect(opts.temperature).toBeUndefined()
    // Native reasoning: xhigh maps through thinkingLevelMap to the wire 'max'.
    expect(opts.thinkingEnabled).toBe(true)
    expect(opts.effort).toBe('max')
    // The OpenAI-style key must NOT be sent to Anthropic.
    expect(opts.reasoningEffort).toBeUndefined()
    // maxTokens still flows from the model ceiling.
    expect(opts.maxTokens).toBe(32000)
  })

  it('rewrites new Anthropic models to adaptive thinking and preserves native max effort', () => {
    const opus5 = {
      id: 'claude-opus-5',
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      adaptiveThinking: true,
      maxTokens: 128000,
    }
    const h = {
      api: 'anthropic-messages',
      model: opus5,
      oauth: { providerKey: 'anthropic', tokenRef: 'r' },
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        reasoningEffort: 'max',
        route: {
          matched: true,
          provider: 'anthropic',
          model: 'claude-opus-5',
          temperature: 1.2,
        },
      }),
      'tok',
    )

    expect(opts.thinkingEnabled).toBe(true)
    expect(opts.effort).toBe('max')
    expect(opts.interleavedThinking).toBe(false)
    expect(opts.temperature).toBeUndefined()
    expect(opts.maxTokens).toBe(128000)

    const payload = {
      thinking: {
        type: 'enabled',
        budget_tokens: 1024,
        display: 'summarized',
      },
      temperature: 0.7,
    }
    const transformed = (
      opts.onPayload as (value: unknown) => Record<string, unknown>
    )(payload)
    expect(transformed.thinking).toEqual({
      type: 'adaptive',
      display: 'summarized',
    })
    expect(transformed.output_config).toEqual({ effort: 'max' })
    expect(transformed.temperature).toBeUndefined()
  })

  it('recognizes future public Anthropic aliases as adaptive even without persisted capability metadata', () => {
    const sonnet5 = {
      id: 'claude-sonnet-5',
      reasoning: true,
      reasoningEfforts: ['low', 'high'],
      maxTokens: 128000,
    }
    const h = {
      api: 'anthropic-messages',
      model: sonnet5,
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        reasoningEffort: 'high',
        route: {
          matched: true,
          provider: 'anthropic',
          model: 'claude-sonnet-5',
          temperature: 0.7,
        },
      }),
      'tok',
    )
    expect(opts.interleavedThinking).toBe(false)
    expect(opts.onPayload).toBeTypeOf('function')
  })

  it('reasoning-capable Anthropic model with NO thinkingLevelMap still enables thinking via pi-ai fallback (high -> effort high, temp omitted)', () => {
    // e.g. claude-3-7-sonnet: reasoning:true but no explicit map. pi-ai's
    // getSupportedThinkingLevels treats absent map as supporting high, so the
    // native fallback maps high -> 'high' and thinking must turn on (previously
    // it silently ran without thinking because no string map entry existed).
    const legacyClaude = { id: 'claude-3-7-sonnet-20250219', reasoning: true, maxTokens: 8192 }
    const h = { api: 'anthropic-messages', model: legacyClaude, oauth: { providerKey: 'anthropic', tokenRef: 'r' } } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        reasoningEffort: 'high',
        route: { matched: true, provider: 'anthropic', model: 'claude-3-7-sonnet-20250219', temperature: 1.2 },
      }),
      'tok',
    )
    expect(opts.thinkingEnabled).toBe(true)
    expect(opts.effort).toBe('high')
    expect(opts.temperature).toBeUndefined()
    expect(opts.reasoningEffort).toBeUndefined()
  })

  it('Anthropic no-thinking (effort none) with persisted 1.2 clamps temperature to the provider ceiling 1.0', () => {
    const opusModel = {
      id: 'claude-opus-4-6',
      reasoning: true,
      thinkingLevelMap: { high: 'high', xhigh: 'max' },
    }
    const h = { api: 'anthropic-messages', model: opusModel, oauth: { providerKey: 'anthropic', tokenRef: 'r' } } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        route: { matched: true, provider: 'anthropic', model: 'claude-opus-4-6', temperature: 1.2, reasoningEffort: 'none' },
      }),
      'tok',
    )
    expect(opts.thinkingEnabled).toBeUndefined()
    expect(opts.effort).toBeUndefined()
    expect(opts.temperature).toBe(1.0)
  })

  it('preserves OpenAI behavior: openai-responses passes temperature 1.2 through UNCLAMPED and keeps reasoningEffort', () => {
    const gpt5 = { id: 'gpt-5', reasoning: true, maxTokens: 16384, thinkingLevelMap: { high: 'high', xhigh: 'max' } }
    const h = { api: 'openai-responses', model: gpt5 } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        reasoningEffort: 'xhigh',
        route: { matched: true, provider: 'openai', model: 'gpt-5', temperature: 1.2 },
      }),
      'tok',
    )
    // OpenAI accepts >1.0 temperature; the Anthropic clamp must not touch it.
    expect(opts.temperature).toBe(1.2)
    expect(opts.reasoningEffort).toBe('xhigh')
    expect(opts.thinkingEnabled).toBeUndefined()
    expect(opts.effort).toBeUndefined()
  })

  it('wireTemperatureFromCallOptions: number stays, omitted becomes null', () => {
    expect(wireTemperatureFromCallOptions({ temperature: 1.0 })).toBe(1.0)
    expect(wireTemperatureFromCallOptions({})).toBeNull()
    expect(wireTemperatureFromCallOptions({ temperature: undefined })).toBeNull()
  })

  it('no route maxTokens → defaults to the model metadata ceiling (always on the wire)', () => {
    // pi-ai only sends max_tokens when options.maxTokens is set; omitting it
    // hands the provider its server default (Volcano Ark: 4096 — burned
    // entirely by reasoning before any prose, runs fb2803ef/29430a74).
    const h = {
      api: 'openai-completions',
      model: { id: 'glm-5-2-260617', api: 'openai-completions', reasoning: false, maxTokens: 16384 },
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(h, baseReq(), 'tok')
    expect(opts.maxTokens).toBe(16384)
  })

  it('route maxTokens overrides the model metadata ceiling', () => {
    const h = {
      api: 'openai-completions',
      model: { id: 'glm-5-2-260617', api: 'openai-completions', reasoning: false, maxTokens: 16384 },
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({ route: { ...baseReq().route, maxTokens: 32768 } }),
      'tok',
    )
    expect(opts.maxTokens).toBe(32768)
  })

  it('routed deepseek-format model with no explicit effort emits auto-on reasoning', () => {
    const dsv4Model = {
      id: 'deepseek-v4-pro',
      api: 'openai-completions',
      reasoning: true,
      thinkingLevelMap: { minimal: null, low: null, medium: null, high: 'high', xhigh: 'max' },
    }
    const h = { api: 'openai-completions', model: dsv4Model } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        reasoningEffort: undefined,
        route: { matched: true, provider: 'opencode-go', model: 'deepseek-v4-pro', temperature: 0.7 },
      }),
      'tok',
    )
    expect(opts.reasoningEffort).toBe('high') // auto-on lowest; was previously undefined → thinking:disabled
  })

  it("route 'none' suppresses reasoning even for a reasoning model", () => {
    const dsv4Model = {
      id: 'deepseek-v4-pro',
      api: 'openai-completions',
      reasoning: true,
      thinkingLevelMap: { high: 'high', xhigh: 'max' },
    }
    const h = { api: 'openai-completions', model: dsv4Model } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        reasoningEffort: undefined,
        route: { matched: true, provider: 'opencode-go', model: 'deepseek-v4-pro', temperature: 0.7, reasoningEffort: 'none' },
      }),
      'tok',
    )
    expect(opts.reasoningEffort).toBeUndefined()
  })

  it('partial unknown OAuth model omits sampling but preserves req.signal', () => {
    const ctrl = new AbortController()
    const h = {
      api: 'openai-codex-responses',
      metadataStatus: 'partial',
      oauth: { providerKey: 'openai-codex', tokenRef: 'r' },
      model: { id: 'unknown-live', maxTokens: 16384 },
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        signal: ctrl.signal,
        route: { ...baseReq().route, maxTokens: 4096 },
        reasoningEffort: 'high',
      }),
      'tok',
    )
    expect(opts).toEqual({ apiKey: 'tok', signal: ctrl.signal })
    expect(opts.temperature).toBeUndefined()
    expect(opts.maxTokens).toBeUndefined()
    expect(opts.reasoningEffort).toBeUndefined()
  })

  it('API-key unknown preset with omitUnknownOptions omits sampling (#94463)', () => {
    const ctrl = new AbortController()
    const h = {
      api: 'openai-responses',
      metadataStatus: 'partial',
      omitUnknownOptions: true,
      headers: { 'X-From-Adapter': '1' },
      model: { id: 'not-a-real-openai-model', maxTokens: 16384 },
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({
        signal: ctrl.signal,
        route: { ...baseReq().route, maxTokens: 4096 },
        reasoningEffort: 'high',
      }),
      'tok',
    )
    expect(opts).toEqual({
      apiKey: 'tok',
      signal: ctrl.signal,
      headers: { 'X-From-Adapter': '1' },
    })
    expect(opts.temperature).toBeUndefined()
    expect(opts.maxTokens).toBeUndefined()
    expect(opts.reasoningEffort).toBeUndefined()
  })

  it('partial custom/proxy model keeps temperature + maxTokens (no silent regression)', () => {
    const h = {
      api: 'openai-completions',
      metadataStatus: 'partial',
      model: { id: 'proxy-model', maxTokens: 16384 },
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({ route: { ...baseReq().route, maxTokens: 8192 }, reasoningEffort: 'high' }),
      'tok',
    )
    expect(opts.temperature).toBe(0.7)
    expect(opts.maxTokens).toBe(8192)
  })

  it('partial custom openai-responses keeps sampling when omitUnknownOptions unset (#94498)', () => {
    const h = {
      api: 'openai-responses',
      metadataStatus: 'partial',
      model: { id: 'custom-responses-proxy', maxTokens: 16384 },
    } as unknown as ModelHandle
    const opts = buildLlmCallOptions(
      h,
      baseReq({ route: { ...baseReq().route, maxTokens: 8192 }, reasoningEffort: 'high' }),
      'tok',
    )
    expect(opts.temperature).toBe(0.7)
    expect(opts.maxTokens).toBe(8192)
    expect(opts.reasoningEffort).toBe('high')
  })
})

describe('ApiCallLogInfo route vs wire temperature', () => {
  const opusModel = {
    id: 'claude-opus-4-6',
    name: 'claude-opus-4-6',
    api: 'anthropic-messages',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    reasoning: true,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 200000,
    maxTokens: 32000,
    thinkingLevelMap: { minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'max' },
  }

  function anthropicStore(): ProviderStoreReadable {
    const anthropicProfile: ProviderConfig = {
      id: 'anthropic',
      kind: 'preset',
      presetId: 'anthropic',
      baseURL: 'https://api.anthropic.com',
      apiKeySource: 'manual',
      apiKey: 'sk-ant-test',
    }
    return {
      get: (id) => (id === 'anthropic' ? anthropicProfile : undefined),
      getActive: () => anthropicProfile,
      getPreset: (id) => (id === 'anthropic' ? { id: 'anthropic' } : undefined),
      resolveRuntimeModel: () => ({
        api: 'anthropic-messages',
        provider: 'anthropic',
        transport: 'anthropic-messages',
        metadataStatus: 'complete',
        source: 'registry',
        reasoning: true,
        maxOutput: 32000,
        auth: { apiKey: 'sk-ant-test', baseUrl: 'https://api.anthropic.com' },
      }),
    }
  }

  function architectReq(
    overrides: Partial<AgentRuntimeRequest> = {},
  ): AgentRuntimeRequest {
    return baseReq({
      agent: 'architect',
      stage: 'architecting',
      chapter: 0,
      route: {
        matched: true,
        provider: 'anthropic',
        model: 'claude-opus-4-6',
        temperature: 1.2,
      },
      ...overrides,
    })
  }

  it('Anthropic xhigh: log keeps route 1.2 and wireTemperature null (omitted)', async () => {
    piAiMocks.getModel.mockReturnValue(opusModel)
    piAiMocks.complete.mockResolvedValue(responseWithText('ok'))
    const logs: ApiCallLogInfo[] = []
    const { bus } = makeBus()
    await executeWithInstrumentation(
      anthropicStore(),
      bus,
      undefined,
      architectReq({ reasoningEffort: 'xhigh' }),
      (info) => {
        logs.push(info)
      },
    )
    expect(logs).toHaveLength(1)
    expect(logs[0]!.temperature).toBe(1.2)
    expect(logs[0]!.wireTemperature).toBeNull()
    expect(logs[0]!.reasoningEffort).toBe('xhigh')
    const opts = piAiMocks.complete.mock.calls[0]?.[2] as Record<string, unknown>
    expect(opts.temperature).toBeUndefined()
  })

  it('Anthropic no-thinking 1.2: log keeps route 1.2 and wireTemperature 1.0', async () => {
    piAiMocks.getModel.mockReturnValue(opusModel)
    piAiMocks.complete.mockResolvedValue(responseWithText('ok'))
    const logs: ApiCallLogInfo[] = []
    const { bus } = makeBus()
    await executeWithInstrumentation(
      anthropicStore(),
      bus,
      undefined,
      architectReq({
        route: {
          matched: true,
          provider: 'anthropic',
          model: 'claude-opus-4-6',
          temperature: 1.2,
          reasoningEffort: 'none',
        },
      }),
      (info) => {
        logs.push(info)
      },
    )
    expect(logs).toHaveLength(1)
    expect(logs[0]!.temperature).toBe(1.2)
    expect(logs[0]!.wireTemperature).toBe(1.0)
    const opts = piAiMocks.complete.mock.calls[0]?.[2] as Record<string, unknown>
    expect(opts.temperature).toBe(1.0)
  })
})

describe('executeWithInstrumentation', () => {
  it('1. !route.matched triggers pre-call degradation event', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('hi'))
    const { bus, events } = makeBus()
    const req = baseReq({
      route: { ...baseReq().route, matched: false },
    })

    await executeWithInstrumentation(providerStore, bus, undefined, req)

    const degradations = events.filter((event) => event.type === 'degradation')
    expect(degradations).toHaveLength(1)
    expect(degradations[0]).toMatchObject({
      source: 'router',
      reason: 'no route matched the query; fell back to defaults',
      attemptedAction: 'route for agent=writer',
      fallbackAction: 'using defaults model=gpt-5',
    })
  })

  it('2. silent-failure empty content and 0 tokens emits degradation and degraded status', async () => {
    piAiMocks.complete.mockResolvedValue({
      ...responseWithText(''),
      content: [],
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
      },
    })
    const { bus, events } = makeBus()

    await executeWithInstrumentation(providerStore, bus, undefined, baseReq())

    const degradations = events.filter((event) => event.type === 'degradation')
    expect(degradations).toHaveLength(1)
    expect(degradations[0]).toMatchObject({
      source: 'pi-runner.silentFailureDetection',
    })
    const llmCalls = events.filter((event) => event.type === 'llm.call')
    expect(llmCalls[0]).toMatchObject({ status: 'degraded' })
  })

  it('2b. pi-ai error response emits failed llm.call and throws provider error', async () => {
    piAiMocks.complete.mockResolvedValue({
      ...responseWithText(''),
      content: [],
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0,
        },
      },
      stopReason: 'error',
      errorMessage: '401 Invalid API key.',
    })
    const { bus, events } = makeBus()

    await expect(
      executeWithInstrumentation(providerStore, bus, undefined, baseReq()),
    ).rejects.toThrow(/PiAiProviderError: 401 Invalid API key\./)

    const degradations = events.filter((event) => event.type === 'degradation')
    expect(degradations).toHaveLength(0)
    const llmCalls = events.filter((event) => event.type === 'llm.call')
    expect(llmCalls).toHaveLength(1)
    expect(llmCalls[0]).toMatchObject({
      status: 'failed',
      errorMessage: 'PiAiProviderError: 401 Invalid API key.',
    })
  })

  it('3. normal call emits llm.call success with cost field', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('response text'))
    const { bus, events } = makeBus()

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
    )

    const llmCalls = events.filter((event) => event.type === 'llm.call')
    expect(llmCalls).toHaveLength(1)
    expect(llmCalls[0]).toMatchObject({
      status: 'success',
      cost: 0.0042,
      tokens: { prompt: 100, completion: 50 },
    })
    expect(result).toMatchObject({
      content: 'response text',
      cost: 0.0042,
      tokens: { prompt: 100, completion: 50 },
    })
  })

  it('3b. cache token classes thread through to llm.call event and result', async () => {
    const resp = responseWithText('cached call')
    resp.usage.cacheRead = 7
    resp.usage.cacheWrite = 9
    piAiMocks.complete.mockResolvedValue(resp)
    const { bus, events } = makeBus()

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
    )

    const llmCall = events.find((event) => event.type === 'llm.call')
    expect(llmCall).toMatchObject({
      status: 'success',
      tokens: { prompt: 100, completion: 50, cacheRead: 7, cacheWrite: 9 },
    })
    expect(result).toMatchObject({
      tokens: { prompt: 100, completion: 50, cacheRead: 7, cacheWrite: 9 },
    })
  })

  it('3c. zero cache traffic omits cache fields (absent ≠ measured zero)', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('uncached call'))
    const { bus, events } = makeBus()

    await executeWithInstrumentation(providerStore, bus, undefined, baseReq())

    const llmCall = events.find((event) => event.type === 'llm.call')
    expect(llmCall?.type).toBe('llm.call')
    if (llmCall?.type === 'llm.call') {
      expect(llmCall.tokens).toEqual({ prompt: 100, completion: 50 })
      expect(llmCall.tokens && 'cacheRead' in llmCall.tokens).toBe(false)
    }
  })

  it('marks length stopReason responses as degraded while preserving content', async () => {
    piAiMocks.complete.mockResolvedValue({
      ...responseWithText('partial response text'),
      stopReason: 'length',
    })
    const { bus, events } = makeBus()

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
    )

    expect(result).toMatchObject({
      content: 'partial response text',
      status: 'degraded',
      stopReason: 'length',
    })
    const llmCall = events.find((event) => event.type === 'llm.call')
    expect(llmCall).toMatchObject({
      status: 'degraded',
      stopReason: 'length',
    })
  })

  it('4. AbortSignal mid-call emits failed llm.call and rethrows', async () => {
    const ctrl = new AbortController()
    // The watch wraps each attempt in a derived signal (user signal +
    // per-attempt deadline controller), so assert propagation rather than
    // identity: aborting the user controller must abort what pi-ai received.
    let seenSignal: AbortSignal | undefined
    piAiMocks.complete.mockImplementation(
      async (
        _model: unknown,
        _context: unknown,
        opts: { readonly signal?: AbortSignal },
      ) => {
        seenSignal = opts.signal
        ctrl.abort()
        const err = new Error('aborted')
        err.name = 'AbortError'
        throw err
      },
    )
    const { bus, events } = makeBus()

    await expect(
      executeWithInstrumentation(
        providerStore,
        bus,
        undefined,
        baseReq({ signal: ctrl.signal }),
      ),
    ).rejects.toThrow(/abort/i)

    const llmCalls = events.filter((event) => event.type === 'llm.call')
    expect(llmCalls).toHaveLength(1)
    expect(llmCalls[0]).toMatchObject({
      status: 'failed',
      errorMessage: expect.stringMatching(/abort/i),
    })
    expect(seenSignal?.aborted).toBe(true)
  })

  it('5. verboseHandler throwing emits degradation but result still returned', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('ok'))
    const { bus, events } = makeBus()
    const verboseHandler = vi.fn(() => {
      throw new Error('disk full')
    })

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      verboseHandler,
      baseReq(),
    )

    expect(result.content).toBe('ok')
    const degradations = events.filter((event) => event.type === 'degradation')
    expect(degradations).toHaveLength(1)
    expect(degradations[0]).toMatchObject({
      source: 'pi-runner.verbosePromptLogger',
      reason: 'disk full',
    })
  })

  it('6. sessionId undefined generates synthetic session id', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('r'))
    const { bus } = makeBus()

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ sessionId: undefined }),
    )

    expect(result.sessionId).toMatch(/^session-/)
  })

  it('7. sessionId provided adds childSessionId to llm.call event', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('r'))
    const { bus, events } = makeBus()

    await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ sessionId: 'sess-abc' }),
    )

    const llmCall = events.find((event) => event.type === 'llm.call')
    expect(llmCall).toMatchObject({ childSessionId: 'sess-abc' })
  })

  it('8. providerStore.get undefined throws ProviderNotFound before pi-ai call', async () => {
    const emptyStore: ProviderStoreReadable = {
      get: () => undefined,
      getActive: () => undefined,
      getPreset: () => undefined,
    }
    const { bus } = makeBus()

    await expect(
      executeWithInstrumentation(emptyStore, bus, undefined, baseReq()),
    ).rejects.toThrow(/ProviderNotFound/)
    expect(piAiMocks.complete).not.toHaveBeenCalled()
  })

  it('9. verbose record messages structurally matches req.messages', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('r'))
    const { bus } = makeBus()
    const verboseHandler = vi.fn()
    const req = baseReq()

    await executeWithInstrumentation(providerStore, bus, verboseHandler, req)

    expect(verboseHandler).toHaveBeenCalledTimes(1)
    const record = verboseHandler.mock.calls[0]?.[0]
    expect(record?.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hello' },
    ])
    expect(record?.response).toBe('r')
  })

  it('10. cost field absent returns undefined and llm.call has no cost key', async () => {
    piAiMocks.complete.mockResolvedValue({
      ...responseWithText('r'),
      usage: {
        input: 10,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 15,
      },
    })
    const { bus, events } = makeBus()

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
    )

    expect(result.cost).toBeUndefined()
    const llmCall = events.find((event) => event.type === 'llm.call')
    expect(Object.prototype.hasOwnProperty.call(llmCall, 'cost')).toBe(false)
  })

  // P5-5 fix: OAuth Codex transport rejects temperature/maxTokens
  // ("Unsupported parameter: temperature"). The OAuth dispatch path
  // must omit them; non-OAuth keeps them.
  it('11. OAuth Codex dispatch omits temperature + maxTokens from complete() options', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('codex reply'))
    piAiMocks.getModel.mockReturnValue({
      id: 'gpt-5.5',
      name: 'gpt-5.5',
      api: 'openai-codex-responses',
      provider: 'openai-codex',
      baseUrl: 'https://chatgpt.com/backend-api',
      reasoning: true,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 400000,
      maxTokens: 16384,
    })
    const oauthProfile: ProviderProfile = {
      ...profile,
      useOauth: true,
      oauthTokenRef: 'ref-1',
      apiKey: '',
    }
    const oauthProviderStore: ProviderStoreReadable = {
      get: (id) => (id === 'p1' ? oauthProfile : undefined),
      getActive: () => oauthProfile,
      getPreset: (id) => presets.find((p) => p.id === id),
    }
    const oauthStore = {
      get: () => ({ refresh: 'r', access: 'at-bearer', expires: Date.now() + 3600_000 }),
      refresh: async () => ({ refresh: 'r', access: 'at-bearer', expires: Date.now() + 3600_000 }),
    }
    const { bus } = makeBus()

    await executeWithInstrumentation(
      oauthProviderStore,
      bus,
      undefined,
      baseReq({ route: { ...baseReq().route, model: 'gpt-5.5', maxTokens: 4096 } }),
      undefined,
      oauthStore,
    )

    const opts = piAiMocks.complete.mock.calls[0]?.[2] as Record<string, unknown>
    expect(opts).toBeDefined()
    expect('temperature' in opts).toBe(false)
    expect('maxTokens' in opts).toBe(false)
    expect(opts.apiKey).toBe('at-bearer')
  })

  it('11b. late-401 refresh uses failedApiKey + formatRequestAuth for retry apiKey (#94578)', async () => {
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
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-fmt',
      useOauth: true,
      oauthTokenRef: 'ref-fmt',
      apiKey: '',
    }
    const formatRequestAuth = vi.fn((credentials: { access: string }) => ({
      apiKey: `fmt:${credentials.access}`,
    }))
    const oauthProviderStore: ProviderStoreReadable = {
      get: (id) => (id === 'p1' ? oauthProfile : undefined),
      getActive: () => oauthProfile,
      getPreset: (id) => presets.find((p) => p.id === id),
      resolveRuntimeModel: () => ({
        api: 'openai-codex-responses',
        provider: 'openai-codex',
        transport: 'openai-responses',
        metadataStatus: 'complete',
        source: 'registry',
        auth: { apiKey: 'stale-access' },
        oauth: { providerKey: 'openai-codex', tokenRef: 'ref-fmt' },
        formatRequestAuth,
      }),
    }
    const refresh = vi.fn(async () => ({
      refresh: 'r',
      access: 'fresh-after-401',
      expires: Date.now() + 3600_000,
    }))
    const oauthStore = {
      get: () => ({ refresh: 'r', access: 'stale-access', expires: Date.now() + 3600_000 }),
      refresh,
    }
    let call = 0
    const keysSeen: string[] = []
    piAiMocks.complete.mockImplementation((_m: unknown, _c: unknown, opts: { apiKey: string }) => {
      keysSeen.push(opts.apiKey)
      call += 1
      if (call === 1) {
        return Promise.reject(new Error('HTTP 401 Unauthorized'))
      }
      return Promise.resolve(responseWithText('authed-after-refresh'))
    })
    const { bus } = makeBus()

    const result = await executeWithInstrumentation(
      oauthProviderStore,
      bus,
      undefined,
      baseReq({ route: { ...baseReq().route, model: 'gpt-5.5' } }),
      undefined,
      oauthStore,
    )

    expect(result.content).toBe('authed-after-refresh')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith('ref-fmt', { failedApiKey: 'stale-access' })
    expect(formatRequestAuth).toHaveBeenCalledWith(
      expect.objectContaining({ access: 'fresh-after-401' }),
    )
    expect(keysSeen[0]).toBe('stale-access')
    expect(keysSeen[1]).toBe('fmt:fresh-after-401')
  })

  it('12. non-OAuth dispatch keeps temperature + maxTokens', async () => {
    piAiMocks.complete.mockResolvedValue(responseWithText('reply'))
    const { bus } = makeBus()

    await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ route: { ...baseReq().route, maxTokens: 2048 } }),
    )

    const opts = piAiMocks.complete.mock.calls[0]?.[2] as Record<string, unknown>
    expect(opts.temperature).toBe(0.7)
    expect(opts.maxTokens).toBe(2048)
  })

  it('recovers non-streaming content when an OpenAI-compatible provider omits finish_reason', async () => {
    piAiMocks.complete.mockResolvedValue({
      ...responseWithText('recovered chapter text'),
      stopReason: 'error',
      errorMessage: 'Stream ended without finish_reason',
    })
    const { bus, events } = makeBus()

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
    )

    expect(result.content).toBe('recovered chapter text')
    expect(result).toMatchObject({
      status: 'degraded',
      stopReason: 'missing_finish_reason',
    })
    expect(events.find((e) => e.type === 'degradation')).toMatchObject({
      source: 'pi-runner.missingFinishReasonRecovery',
    })
    expect(events.find((e) => e.type === 'llm.call')).toMatchObject({
      status: 'degraded',
      stopReason: 'missing_finish_reason',
    })
  })
})

describe('tool-use (non-streaming)', () => {
  it('forwards req.tools into the pi-ai Context and returns toolCalls', async () => {
    const { bus } = makeBus()
    piAiMocks.complete.mockResolvedValue(
      responseWithToolCall('plan', { chapterRange: '5-8' }),
    )
    const tools = [
      { name: 'plan', description: 'make an outline', parameters: {} as never },
    ]

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ tools }),
    )

    // tools forwarded to pi-ai
    const ctxArg = piAiMocks.complete.mock.calls[0][1] as { tools?: unknown }
    expect(ctxArg.tools).toEqual(tools)
    // tool call extracted into the result
    expect(result.toolCalls).toEqual([
      { type: 'toolCall', id: 'call-1', name: 'plan', arguments: { chapterRange: '5-8' } },
    ])
  })

  it('omits Context.tools and result.toolCalls when no tools are given', async () => {
    const { bus } = makeBus()
    piAiMocks.complete.mockResolvedValue(responseWithText('hello'))

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
    )

    const ctxArg = piAiMocks.complete.mock.calls[0][1] as { tools?: unknown }
    expect(ctxArg.tools).toBeUndefined()
    expect(result.toolCalls).toBeUndefined()
    expect(result.content).toBe('hello')
  })
})

describe('executeStreamWithInstrumentation', () => {
  it('emits text and thinking deltas in event order and returns final usage', async () => {
    const { bus, events } = makeBus()
    const fakeStream = async function* () {
      yield { type: 'thinking_delta', delta: 'analyzing' } as const
      yield { type: 'text_delta', delta: 'Hi' } as const
      yield { type: 'text_delta', delta: ' world' } as const
      yield {
        type: 'done',
        reason: 'stop',
        message: responseWithText('Hi world', 0.0001),
      } as const
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())
    const seenText: string[] = []
    const seenThink: string[] = []

    const result = await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
      {
        onTextDelta: (d) => seenText.push(d),
        onThinkingDelta: (d) => seenThink.push(d),
      },
    )

    expect(seenText).toEqual(['Hi', ' world'])
    expect(seenThink).toEqual(['analyzing'])
    expect(result.content).toBe('Hi world')
    expect(result.tokens).toEqual({ prompt: 100, completion: 50 })
    expect(result.cost).toBe(0.0001)
    const llmCall = events.find((e) => e.type === 'llm.call')
    expect(llmCall).toMatchObject({
      status: 'success',
      tokens: { prompt: 100, completion: 50 },
      cost: 0.0001,
    })
  })

  it('marks streams that close without done as degraded while preserving content', async () => {
    const { bus, events } = makeBus()
    const fakeStream = async function* () {
      yield { type: 'text_delta', delta: 'partial ' } as const
      yield { type: 'text_delta', delta: 'stream' } as const
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())
    const seenText: string[] = []

    const result = await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
      {
        onTextDelta: (d) => seenText.push(d),
      },
    )

    expect(seenText.join('')).toBe('partial stream')
    expect(result).toMatchObject({
      content: 'partial stream',
      status: 'degraded',
      stopReason: 'stream_closed_without_done',
    })
    const llmCall = events.find((event) => event.type === 'llm.call')
    expect(llmCall).toMatchObject({
      status: 'degraded',
      stopReason: 'stream_closed_without_done',
    })
  })

  it('settles prose streams shortly after a terminal sentinel even when upstream never sends done', async () => {
    vi.useFakeTimers()
    const { bus, events } = makeBus()
    const raw = [
      '=== MODE_CONFIRMED ===',
      'auto',
      '',
      '=== FIXED_ISSUES ===',
      'aud-1',
      '',
      '=== REVISED_CONTENT ===',
      '修订后的正文。',
      '',
      '=== REVISION_END ===',
      '',
      '=== NOTES ===',
      '- 已完成。',
    ].join('\n')
    const fakeStream = async function* () {
      yield { type: 'text_delta', delta: raw } as const
      await new Promise<never>(() => {})
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())

    const promise = executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ agent: 'reviser', stage: 'revising' }),
      {},
    )

    await vi.advanceTimersByTimeAsync(STREAM_TERMINAL_SENTINEL_SETTLE_TIMEOUT_MS + 1)
    const result = await promise

    expect(result).toMatchObject({
      content: raw,
      status: 'degraded',
      stopReason: 'stream_settled_after_terminal_sentinel',
    })
    const llmCall = events.find((event) => event.type === 'llm.call')
    expect(llmCall).toMatchObject({
      status: 'degraded',
      stopReason: 'stream_settled_after_terminal_sentinel',
    })
  })

  it('does not stall a buffered prose stream whose first event arrives long after the old 180s threshold', async () => {
    vi.useFakeTimers()
    const { bus } = makeBus()
    const fakeStream = async function* () {
      // Real pi-ai pushes 'start' as soon as response headers arrive (ends
      // the TTFB window); a buffered / slow-reasoning provider then emits no
      // further events for 200s (past the old generic 180s idle timeout)
      // before the full content lands at once.
      yield { type: 'start', partial: {} } as const
      await new Promise((resolve) => setTimeout(resolve, 200_000))
      yield { type: 'text_delta', delta: '迟到但完整的正文。' } as const
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())

    const promise = executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ agent: 'writer', stage: 'writing' }),
      {},
    )
    await vi.advanceTimersByTimeAsync(200_001)
    const result = await promise
    expect(result.content).toContain('迟到但完整的正文')
  })

  it('does not truncate reviser NOTES that arrive after the terminal sentinel within the settle window', async () => {
    vi.useFakeTimers()
    const { bus } = makeBus()
    const head = [
      '=== MODE_CONFIRMED ===',
      'auto',
      '',
      '=== FIXED_ISSUES ===',
      'aud-1',
      '',
      '=== REVISED_CONTENT ===',
      '正文。',
      '',
      '=== REVISION_END ===',
      '',
    ].join('\n')
    const fakeStream = async function* () {
      yield { type: 'text_delta', delta: head } as const
      // NOTES land 10s after REVISION_END — must stay inside the settle window.
      await new Promise((resolve) => setTimeout(resolve, 10_000))
      yield { type: 'text_delta', delta: '\n=== NOTES ===\n- 延迟到达的备注。' } as const
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())

    const promise = executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ agent: 'reviser', stage: 'revising' }),
      {},
    )
    await vi.advanceTimersByTimeAsync(STREAM_TERMINAL_SENTINEL_SETTLE_TIMEOUT_MS + 11_000)
    const result = await promise
    expect(result.content).toContain('延迟到达的备注')
  })

  it('throws AbortError when signal aborts mid-stream', async () => {
    const { bus, events } = makeBus()
    const fakeStream = async function* () {
      yield { type: 'text_delta', delta: 'partial' } as const
      yield { type: 'text_delta', delta: 'never' } as const
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())
    const controller = new AbortController()

    await expect(
      executeStreamWithInstrumentation(
        providerStore,
        bus,
        undefined,
        baseReq({ signal: controller.signal }),
        {
          onTextDelta: (d) => {
            if (d === 'partial') controller.abort()
          },
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })

    const llmCall = events.find((e) => e.type === 'llm.call')
    expect(llmCall).toMatchObject({
      status: 'failed',
      errorMessage: expect.stringMatching(/abort/i),
    })
  })

  it('classifies pi-ai error event with stopReason=aborted as AbortError (preserves stop UX)', async () => {
    const { bus, events } = makeBus()
    const fakeStream = async function* () {
      yield { type: 'text_delta', delta: 'partial' } as const
      yield {
        type: 'error',
        error: {
          role: 'assistant',
          content: [],
          stopReason: 'aborted',
        },
      } as const
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())

    await expect(
      executeStreamWithInstrumentation(
        providerStore,
        bus,
        undefined,
        baseReq({}),
        { onTextDelta: () => {} },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })

    const llmCall = events.find((e) => e.type === 'llm.call')
    expect(llmCall).toMatchObject({ status: 'failed' })
  })

  it('falls back to pi.complete() when provider reports streaming unsupported (e.g. qwen 401 "not supported for format oa-compat")', async () => {
    const { bus, events } = makeBus()
    // Stream attempt blows up with the pi-ai "not supported for format" signature.
    piAiMocks.stream.mockImplementation(() => {
      throw new Error('PiAiProviderError: 401 Model qwen3.7-max is not supported for format oa-compat')
    })
    // Non-streaming complete() succeeds.
    piAiMocks.complete.mockResolvedValueOnce({
      role: 'assistant',
      content: [{ type: 'text', text: '你好！这里是 qwen 的回答。' }],
      stopReason: 'stop',
      usage: { inputTokens: 3, outputTokens: 12 },
    })

    const seenText: string[] = []
    const result = await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({}),
      {
        onTextDelta: (d) => seenText.push(d),
      },
    )

    // The streaming consumer still gets the content via the callback.
    expect(seenText.join('')).toBe('你好！这里是 qwen 的回答。')
    expect(result.content).toBe('你好！这里是 qwen 的回答。')

    // One degradation event flagged the streaming-unsupported fallback.
    const degradations = events.filter((e) => e.type === 'degradation')
    expect(degradations.some((d) => /not supported for format/i.test(d.reason))).toBe(true)

    // The downstream complete() emits a successful llm.call event — no failed event.
    const succeededCalls = events.filter((e) => e.type === 'llm.call' && e.status === 'success')
    expect(succeededCalls.length).toBe(1)
    expect(events.filter((e) => e.type === 'llm.call' && e.status === 'failed').length).toBe(0)
  })

  it('does NOT fall back on AbortError (abort wins outright)', async () => {
    const { bus, events } = makeBus()
    piAiMocks.stream.mockImplementation(() => {
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    })
    await expect(
      executeStreamWithInstrumentation(
        providerStore,
        bus,
        undefined,
        baseReq({}),
        { onTextDelta: () => {} },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    // Did NOT call complete() (no fallback).
    expect(piAiMocks.complete).not.toHaveBeenCalled()
    // Emitted a failed llm.call event.
    expect(events.some((e) => e.type === 'llm.call' && e.status === 'failed')).toBe(true)
  })

  it('throws underlying error when pi-ai stream throws and emits failed llm.call', async () => {
    const { bus, events } = makeBus()
    // Non-transient message: transient-classified failures now auto-retry
    // (see pi-runner-watch.test.ts); this test covers terminal propagation.
    piAiMocks.stream.mockImplementation(() => {
      throw new Error('pi-ai catastrophic failure')
    })

    await expect(
      executeStreamWithInstrumentation(
        providerStore,
        bus,
        undefined,
        baseReq(),
        {},
      ),
    ).rejects.toThrow('pi-ai catastrophic failure')

    const llmCall = events.find((e) => e.type === 'llm.call')
    expect(llmCall).toMatchObject({
      status: 'failed',
      errorMessage: 'pi-ai catastrophic failure',
    })
  })

  it('recovers streamed content when an OpenAI-compatible provider omits finish_reason', async () => {
    const { bus, events } = makeBus()
    const fakeStream = async function* () {
      yield { type: 'text_delta', delta: 'streamed ' } as const
      yield { type: 'text_delta', delta: 'chapter' } as const
      yield {
        type: 'error',
        error: {
          role: 'assistant',
          content: [{ type: 'text', text: 'streamed chapter' }],
          stopReason: 'error',
          errorMessage: 'Stream ended without finish_reason',
        },
      } as const
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())
    const seenText: string[] = []

    const result = await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
      {
        onTextDelta: (d) => seenText.push(d),
      },
    )

    expect(seenText.join('')).toBe('streamed chapter')
    expect(result.content).toBe('streamed chapter')
    expect(result).toMatchObject({
      status: 'degraded',
      stopReason: 'missing_finish_reason',
    })
    expect(events.find((e) => e.type === 'degradation')).toMatchObject({
      source: 'pi-runner.missingFinishReasonRecovery',
    })
    expect(events.find((e) => e.type === 'llm.call')).toMatchObject({
      status: 'degraded',
      stopReason: 'missing_finish_reason',
    })
  })

  it('treats empty content + empty thinking as silent-failure degradation', async () => {
    const { bus, events } = makeBus()
    const fakeStream = async function* () {
      yield {
        type: 'done',
        reason: 'stop',
        message: {
          ...responseWithText(''),
          content: [],
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
          },
        },
      } as const
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())

    const result = await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
      {},
    )

    expect(result.content).toBe('')
    const degradation = events.find((e) => e.type === 'degradation')
    expect(degradation).toMatchObject({
      source: 'pi-runner.silentFailureDetection',
    })
    const llmCall = events.find((e) => e.type === 'llm.call')
    expect(llmCall).toMatchObject({ status: 'degraded' })
  })
})

describe('tool-use (streaming)', () => {
  it('surfaces tool calls via onToolCall and in result.toolCalls', async () => {
    const { bus } = makeBus()
    const toolCall = {
      type: 'toolCall',
      id: 'call-1',
      name: 'plan',
      arguments: { chapterRange: '5-8' },
    } as const
    const fakeStream = async function* () {
      yield { type: 'toolcall_start', contentIndex: 0, partial: {} } as never
      yield { type: 'toolcall_delta', contentIndex: 0, delta: '{"chapterRange"', partial: {} } as never
      yield { type: 'toolcall_end', contentIndex: 0, toolCall, partial: {} } as never
      yield { type: 'done', reason: 'toolUse', message: responseWithToolCall('plan', { chapterRange: '5-8' }) } as never
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())
    const seen: unknown[] = []

    const result = await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ tools: [{ name: 'plan', description: 'd', parameters: {} as never }] }),
      { onToolCall: (c) => seen.push(c) },
    )

    expect(seen).toEqual([toolCall])
    expect(result.toolCalls).toEqual([
      { type: 'toolCall', id: 'call-1', name: 'plan', arguments: { chapterRange: '5-8' } },
    ])
  })
})

describe('tool-use silent-failure guard', () => {
  it('does not mark streaming tool-call-only responses as silent failure', async () => {
    const { bus } = makeBus()
    const toolCall = {
      type: 'toolCall',
      id: 'call-1',
      name: 'plan',
      arguments: { chapterRange: '5-8' },
    } as const
    const fakeStream = async function* () {
      yield { type: 'toolcall_end', contentIndex: 0, toolCall, partial: {} } as never
      yield { type: 'done', reason: 'toolUse', message: responseWithToolCall('plan', { chapterRange: '5-8' }) } as never
    }
    piAiMocks.stream.mockImplementation(() => fakeStream())

    const result = await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ tools: [{ name: 'plan', description: 'd', parameters: {} as never }] }),
      {},
    )

    expect(result.status).not.toBe('degraded')
    expect(result.stopReason).not.toBe('silent_failure')
    expect(result.toolCalls).toEqual([
      { type: 'toolCall', id: 'call-1', name: 'plan', arguments: { chapterRange: '5-8' } },
    ])
  })

  it('does not mark non-streaming zero-token tool-call-only responses as silent failure', async () => {
    const { bus } = makeBus()
    piAiMocks.complete.mockResolvedValue({
      ...responseWithToolCall('plan', {}),
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
      },
      content: [{ type: 'toolCall', id: 'c1', name: 'plan', arguments: {} }],
      stopReason: 'toolUse',
    })

    const result = await executeWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ tools: [{ name: 'plan', description: 'd', parameters: {} as never }] }),
    )

    expect(result.status).not.toBe('degraded')
    expect(result.stopReason).not.toBe('silent_failure')
    expect(result.toolCalls).toEqual([
      { type: 'toolCall', id: 'c1', name: 'plan', arguments: {} },
    ])
  })
})

describe('Audit Token Economy v1: anthropic cache boundary', () => {
  it('buildLlmCallOptions attaches onPayload only for anthropic + boundary index', () => {
    const anthropic = { api: 'anthropic-messages' } as unknown as ModelHandle
    const openai = { api: 'openai-completions' } as unknown as ModelHandle
    const withIdx = baseReq({ cacheBoundaryMessageIndex: 0 })
    expect(typeof buildLlmCallOptions(anthropic, withIdx, 'k').onPayload).toBe('function')
    expect(buildLlmCallOptions(openai, withIdx, 'k').onPayload).toBeUndefined()
    expect(buildLlmCallOptions(anthropic, baseReq(), 'k').onPayload).toBeUndefined()
  })

  it('injectAnthropicCacheBoundary wraps string content into a cached block', () => {
    const payload = { messages: [{ role: 'user', content: 'bundle text' }] }
    const out = injectAnthropicCacheBoundary(payload, 0) as typeof payload
    expect(out).toBe(payload)
    expect(out.messages[0]!.content).toEqual([
      { type: 'text', text: 'bundle text', cache_control: { type: 'ephemeral' } },
    ])
  })

  it('injectAnthropicCacheBoundary stamps the LAST block of array content', () => {
    const payload = {
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'a' },
            { type: 'text', text: 'b' },
          ],
        },
      ],
    }
    const out = injectAnthropicCacheBoundary(payload, 0) as typeof payload
    const blocks = out.messages[0]!.content as Array<Record<string, unknown>>
    expect(blocks[0]!.cache_control).toBeUndefined()
    expect(blocks[1]!.cache_control).toEqual({ type: 'ephemeral' })
  })

  it('injectAnthropicCacheBoundary keeps the payload unchanged on shape mismatch', () => {
    expect(injectAnthropicCacheBoundary(null, 0)).toBeUndefined()
    expect(injectAnthropicCacheBoundary({ messages: [] }, 0)).toBeUndefined()
    expect(injectAnthropicCacheBoundary({ messages: [{ content: [] }] }, 0)).toBeUndefined()
  })
})

describe('provider-neutral tool choice', () => {
  const tools = [{ name: 'ask', description: 'd', parameters: {} as never }]

  it('maps required to Anthropic any and OpenAI Completions required', () => {
    const anthropic = { api: 'anthropic-messages' } as unknown as ModelHandle
    const openai = { api: 'openai-completions' } as unknown as ModelHandle
    expect(buildLlmCallOptions(anthropic, baseReq({ toolChoice: 'required', tools }), 'k').toolChoice)
      .toBe('any')
    expect(buildLlmCallOptions(openai, baseReq({ toolChoice: 'required', tools }), 'k').toolChoice)
      .toBe('required')
  })

  it('enforces required in Responses payloads without leaking an unknown option', () => {
    for (const api of ['openai-responses', 'openai-codex-responses'] as const) {
      const handle = { api } as unknown as ModelHandle
      const options = buildLlmCallOptions(handle, baseReq({ toolChoice: 'required', tools }), 'k')
      expect(options.toolChoice).toBeUndefined()
      expect(typeof options.onPayload).toBe('function')
      const payload = { tool_choice: 'auto' }
      expect((options.onPayload as (value: unknown) => unknown)(payload)).toEqual({
        tool_choice: 'required',
      })
    }
  })

  it('composes Anthropic cache transforms with required tool choice', () => {
    const anthropic = { api: 'anthropic-messages' } as unknown as ModelHandle
    const options = buildLlmCallOptions(
      anthropic,
      baseReq({ toolChoice: 'required', cacheBoundaryMessageIndex: 0, tools }),
      'k',
    )
    expect(options.toolChoice).toBe('any')
    const payload = { messages: [{ role: 'user', content: 'source' }] }
    const out = (options.onPayload as (value: unknown) => typeof payload)(payload)
    expect(out.messages[0]!.content).toEqual([
      { type: 'text', text: 'source', cache_control: { type: 'ephemeral' } },
    ])
  })

  it('does not require a tool when the request has no tools', () => {
    const openai = { api: 'openai-completions' } as unknown as ModelHandle
    expect(buildLlmCallOptions(openai, baseReq({ toolChoice: 'required' }), 'k').toolChoice)
      .toBeUndefined()
  })
})

// ── Ship4 B2: content-filter auto-reroute (one shot) ────────────────────────
describe('Ship4 B2: content-filter auto-reroute', () => {
  const altRoute = {
    matched: true,
    provider: 'p1',
    model: 'gpt-5-mini',
    temperature: 0.7,
  } as const

  function makeRuntime(bus: EventBus): PiAiAgentRuntime {
    return new PiAiAgentRuntime(providerStore, bus)
  }

  it('primary content-filter + alternate success → rerouted result marked degraded', async () => {
    piAiMocks.complete
      .mockRejectedValueOnce(new Error('DataInspectionFailed: input moderated'))
      .mockResolvedValueOnce(responseWithText('rerouted text'))
    const { bus, events } = makeBus()
    const result = await makeRuntime(bus).execute(
      baseReq({ alternateRoutes: [altRoute] }),
    )
    expect(result.content).toBe('rerouted text')
    expect(result.status).toBe('degraded')
    expect(result.stopReason).toBe('content-filter-rerouted')
    const calls = events.filter((e) => e.type === 'llm.call')
    expect(calls).toHaveLength(2)
    expect(calls[0]!.status).toBe('failed')
    expect(calls[1]!.route.model).toBe('gpt-5-mini')
    const reroutes = events.filter(
      (e) => e.type === 'degradation' && e.source === 'content-filter-reroute',
    )
    expect(reroutes).toHaveLength(1)
  })

  it('both routes content-filter → surfaced error says 已自动换线仍失败', async () => {
    piAiMocks.complete
      .mockRejectedValueOnce(new Error('DataInspectionFailed: primary'))
      .mockRejectedValueOnce(new Error('DataInspectionFailed: alternate'))
    const { bus, events } = makeBus()
    await expect(
      makeRuntime(bus).execute(baseReq({ alternateRoutes: [altRoute] })),
    ).rejects.toThrow(/内容审查拒绝，已自动换线仍失败/)
    expect(events.filter((e) => e.type === 'llm.call')).toHaveLength(2)
  })

  it('no alternates → original error surfaces, zero reroute', async () => {
    piAiMocks.complete.mockRejectedValue(new Error('DataInspectionFailed: input moderated'))
    const { bus, events } = makeBus()
    await expect(makeRuntime(bus).execute(baseReq())).rejects.toThrow(/DataInspectionFailed/)
    expect(events.filter((e) => e.type === 'llm.call')).toHaveLength(1)
    expect(piAiMocks.complete).toHaveBeenCalledTimes(1)
  })

  it('alternate identical to the primary route → treated as no alternate', async () => {
    piAiMocks.complete.mockRejectedValue(new Error('DataInspectionFailed: input moderated'))
    const { bus } = makeBus()
    const req = baseReq()
    await expect(
      makeRuntime(bus).execute(baseReq({ alternateRoutes: [req.route] })),
    ).rejects.toThrow(/DataInspectionFailed/)
    expect(piAiMocks.complete).toHaveBeenCalledTimes(1)
  })

  it('non-content-filter failures never reroute (permanent 400 regression)', async () => {
    piAiMocks.complete.mockRejectedValue(new Error('HTTP 400 invalid params'))
    const { bus, events } = makeBus()
    await expect(
      makeRuntime(bus).execute(baseReq({ alternateRoutes: [altRoute] })),
    ).rejects.toThrow(/400/)
    expect(piAiMocks.complete).toHaveBeenCalledTimes(1)
    expect(
      events.filter((e) => e.type === 'degradation' && e.source === 'content-filter-reroute'),
    ).toHaveLength(0)
  })

  it('streaming path reroutes too', async () => {
    const failing = async function* () {
      throw new Error('DataInspectionFailed: stream moderated')
      yield { type: 'text_delta', delta: '' } as const // unreachable — generator typing
    }
    const succeeding = async function* () {
      yield { type: 'text_delta', delta: 'rerouted stream' } as const
      yield {
        type: 'done',
        reason: 'stop',
        message: responseWithText('rerouted stream'),
      } as const
    }
    piAiMocks.stream
      .mockImplementationOnce(() => failing())
      .mockImplementationOnce(() => succeeding())
    const { bus } = makeBus()
    const result = await makeRuntime(bus).stream(
      baseReq({ alternateRoutes: [altRoute] }),
      {},
    )
    expect(result.content).toBe('rerouted stream')
    expect(result.status).toBe('degraded')
    expect(result.stopReason).toBe('content-filter-rerouted')
  })
})
