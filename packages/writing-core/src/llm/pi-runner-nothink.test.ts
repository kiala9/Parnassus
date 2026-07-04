/**
 * Prompt-level thinking suppression (live-run-triage E20/E21): GLM/Qwen
 * sites default reasoning ON server-side, and route effort 'none' merely
 * omits the reasoningEffort param — the model still burns its whole output
 * cap on hidden thinking (run 29430a74: 4×4096 tokens, zero prose). For
 * those families, when the resolved effort is "off", append the family's
 * chat-template suppression directive to the last user message.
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

const profile: ProviderConfig = {
  id: 'p1',
  kind: 'preset',
  presetId: 'openai',
  baseURL: 'https://api.example.com/v1',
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

function mockModel(id: string): void {
  piAiMocks.getModel.mockReturnValue({
    id,
    name: id,
    api: 'openai-completions',
    provider: 'openai',
    baseUrl: 'https://api.example.com/v1',
    reasoning: true,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 4096,
  })
}

function req(model: string, reasoningEffort?: 'none' | 'high'): AgentRuntimeRequest {
  return {
    agent: 'writer',
    stage: 'writing',
    bookId: 'book-1',
    chapter: 3,
    messages: [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '请写一章。' },
      { role: 'assistant', content: '好的。' },
      { role: 'user', content: '继续。' },
    ],
    route: {
      matched: true,
      provider: 'p1',
      model,
      temperature: 0.7,
      ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    },
  } as AgentRuntimeRequest
}

function responseWithText(text: string) {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-completions',
    provider: 'openai',
    model: 'x',
    usage: {
      input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  }
}

function lastUserContent(): string {
  const context = piAiMocks.complete.mock.calls[0]![1] as {
    messages: Array<{ role: string; content: unknown }>
  }
  const users = context.messages.filter((m) => m.role === 'user')
  return String(users.at(-1)?.content)
}

beforeEach(() => {
  piAiMocks.complete.mockReset()
  piAiMocks.getModel.mockReset()
  piAiMocks.calculateCost.mockReset()
  piAiMocks.complete.mockResolvedValue(responseWithText('ok'))
  piAiMocks.getSupportedThinkingLevels.mockReturnValue(['off'])
})

describe('thinking suppression directive', () => {
  it('glm model with effort none → /nothink appended to the LAST user message', async () => {
    mockModel('glm-5-2-260617')
    await executeWithInstrumentation(providerStore, new EventBus(), undefined, req('glm-5-2-260617', 'none'))
    expect(lastUserContent()).toBe('继续。\n/nothink')
  })

  it('glm model with no supported levels and default effort → suppressed too', async () => {
    mockModel('glm-5-2-260617')
    await executeWithInstrumentation(providerStore, new EventBus(), undefined, req('glm-5-2-260617'))
    expect(lastUserContent()).toMatch(/\/nothink$/)
  })

  it('qwen model uses /no_think', async () => {
    mockModel('qwen3.7-max')
    await executeWithInstrumentation(providerStore, new EventBus(), undefined, req('qwen3.7-max', 'none'))
    expect(lastUserContent()).toMatch(/\/no_think$/)
  })

  it('glm model with an explicit effort level → NOT suppressed (user wants thinking)', async () => {
    mockModel('glm-5-2-260617')
    piAiMocks.getSupportedThinkingLevels.mockReturnValue(['off', 'high'])
    await executeWithInstrumentation(providerStore, new EventBus(), undefined, req('glm-5-2-260617', 'high'))
    expect(lastUserContent()).toBe('继续。')
  })

  it('non-glm/qwen model never gets a directive', async () => {
    mockModel('gpt-5.5')
    await executeWithInstrumentation(providerStore, new EventBus(), undefined, req('gpt-5.5', 'none'))
    expect(lastUserContent()).toBe('继续。')
  })
})
