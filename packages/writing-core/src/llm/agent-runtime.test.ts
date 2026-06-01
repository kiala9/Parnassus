import { describe, it, expect, vi } from 'vitest'
import { PiAiAgentRuntime } from './agent-runtime.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'
import type { ProviderStoreReadable } from './model-handle.js'
import { EventBus } from '../events/event-bus.js'

const completeMock = vi.fn()
const getModelMock = vi.fn((slug: string) => ({
  __mockHandle: true,
  id: slug,
  name: slug,
  api: 'openai-completions' as const,
  provider: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  reasoning: false,
  input: ['text' as const],
  cost: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  },
  contextWindow: 128000,
  maxTokens: 4096,
}))

vi.mock('@earendil-works/pi-ai', () => ({
  getModel: (provider: string, modelId: string) => getModelMock(modelId),
  complete: (model: unknown, ctx: unknown, opts: unknown) => completeMock(model, ctx, opts),
  calculateCost: vi.fn(),
  // resolveEffectiveReasoning (via buildLlmCallOptions) calls this; mirror
  // pi-ai's real behaviour so the mock model (reasoning:false) yields ['off'].
  getSupportedThinkingLevels: (model: { reasoning?: boolean; thinkingLevelMap?: Record<string, unknown> }) => {
    if (!model?.reasoning) return ['off']
    const order = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh']
    return order.filter((level) => {
      const mapped = model.thinkingLevelMap?.[level]
      if (mapped === null) return false
      if (level === 'xhigh') return mapped !== undefined
      return true
    })
  },
}))

describe('PiAiAgentRuntime', () => {
  it('execute delegates to executeWithInstrumentation with correct args', async () => {
    completeMock.mockResolvedValue({
      role: 'assistant',
      content: [{ type: 'text', text: 'r' }],
      api: 'openai-completions',
      provider: 'openai',
      model: 'gpt-5',
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: { input: 1, output: 1, cost: { total: 0.0001 } },
    })

    const profile = {
      id: 'p1',
      kind: 'preset' as const,
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk',
    }
    const store: ProviderStoreReadable = {
      get: () => profile,
      getActive: () => profile,
      getPreset: () => ({ id: 'openai' }),
    }
    const bus = new EventBus()
    const emitSpy = vi.spyOn(bus, 'emit')

    const runtime = new PiAiAgentRuntime(store, bus)
    const req: AgentRuntimeRequest = {
      agent: 'writer',
      stage: 'writing',
      bookId: 'b1',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'u' },
      ],
      route: { matched: true, provider: 'p1', model: 'gpt-5', temperature: 0.7 },
    }
    const result = await runtime.execute(req)
    expect(result.content).toBe('r')
    expect(emitSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'llm.call' }))
  })

  it('verboseHandler option threads through to executeWithInstrumentation', async () => {
    completeMock.mockResolvedValue({
      role: 'assistant',
      content: [{ type: 'text', text: 'r' }],
      api: 'openai-completions',
      provider: 'openai',
      model: 'gpt-5',
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: { input: 1, output: 1, cost: { total: 0 } },
    })
    const verboseHandler = vi.fn()
    const profile = {
      id: 'p1',
      kind: 'preset' as const,
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual' as const,
      apiKey: 'sk',
    }
    const store: ProviderStoreReadable = {
      get: () => profile,
      getActive: () => profile,
      getPreset: () => ({ id: 'openai' }),
    }
    const bus = new EventBus()
    const runtime = new PiAiAgentRuntime(store, bus, { verboseHandler })
    await runtime.execute({
      agent: 'writer',
      stage: 'writing',
      bookId: 'b1',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'u' },
      ],
      route: { matched: true, provider: 'p1', model: 'gpt-5', temperature: 0.7 },
    })
    expect(verboseHandler).toHaveBeenCalled()
  })
})
