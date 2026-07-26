/**
 * Plan B Task 1: toolcall_start / toolcall_delta must reach onToolCallDelta,
 * refresh output-idle via watch.outputActivity, and never throw on malformed partials.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MusesEvent } from '@muses/writing-contracts'
import { EventBus } from '../events/event-bus.js'
import { executeStreamWithInstrumentation } from './pi-runner.js'
import type {
  AgentRuntimeRequest,
  AgentRuntimeResult,
  ToolCallDeltaEvent,
} from './agent-runtime.js'
import type {
  PresetConfig,
  ProviderConfig,
  ProviderStoreReadable,
} from './model-handle.js'
import type { RequestWatch, WatchConfig } from './request-watch.js'

const watchSpies = vi.hoisted(() => ({
  outputActivityCalls: 0,
}))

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

vi.mock('./request-watch.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./request-watch.js')>()
  return {
    ...actual,
    createRequestWatch: (cfg: WatchConfig, now: () => number): RequestWatch => {
      const watch = actual.createRequestWatch(cfg, now)
      const orig = watch.outputActivity.bind(watch)
      watch.outputActivity = () => {
        watchSpies.outputActivityCalls += 1
        orig()
      }
      return watch
    },
  }
})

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
    tools: [{ name: 'submit_volume_map', description: 'd', parameters: {} as never }],
    ...overrides,
  }
}

function emptyUsage() {
  return {
    input: 10,
    output: 5,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 15,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0.0001,
    },
  }
}

function toolCallBlock(
  name: string,
  args: Record<string, unknown>,
  id = 'call-1',
) {
  return {
    type: 'toolCall' as const,
    id,
    name,
    arguments: args,
  }
}

function partialMessage(blocks: readonly ReturnType<typeof toolCallBlock>[]) {
  return {
    role: 'assistant' as const,
    content: [...blocks],
    api: 'openai-completions' as const,
    provider: 'openai',
    model: 'gpt-5',
    usage: emptyUsage(),
    stopReason: 'toolUse' as const,
    timestamp: Date.now(),
  }
}

function finalMessage(name: string, args: Record<string, unknown>) {
  return {
    role: 'assistant' as const,
    content: [toolCallBlock(name, args)],
    api: 'openai-completions' as const,
    provider: 'openai',
    model: 'gpt-5',
    usage: emptyUsage(),
    stopReason: 'toolUse' as const,
    timestamp: Date.now(),
  }
}

/** Script matching the plan: pure tool-call stream, zero text_delta. */
function toolOnlyStreamEvents() {
  const name = 'submit_volume_map'
  const partial0 = partialMessage([toolCallBlock(name, {})])
  const partial1 = partialMessage([toolCallBlock(name, { volumes: [] })])
  const partial2 = partialMessage([
    toolCallBlock(name, { volumes: [{ id: 'V001' }] }),
  ])
  const toolCall = toolCallBlock(name, { volumes: [{ id: 'V001' }] })
  return [
    { type: 'toolcall_start' as const, contentIndex: 0, partial: partial0 },
    {
      type: 'toolcall_delta' as const,
      contentIndex: 0,
      delta: '{"volumes":[',
      partial: partial1,
    },
    {
      type: 'toolcall_delta' as const,
      contentIndex: 0,
      delta: '{"id":"V001"}',
      partial: partial2,
    },
    {
      type: 'toolcall_end' as const,
      contentIndex: 0,
      toolCall,
      partial: partial2,
    },
    {
      type: 'done' as const,
      reason: 'toolUse' as const,
      message: finalMessage(name, { volumes: [{ id: 'V001' }] }),
    },
  ]
}

beforeEach(() => {
  vi.useRealTimers()
  watchSpies.outputActivityCalls = 0
  piAiMocks.calculateCost.mockReset()
  piAiMocks.complete.mockReset()
  piAiMocks.getModel.mockReset()
  piAiMocks.getModel.mockReturnValue(undefined)
  piAiMocks.stream.mockReset()
})

describe('toolcall_delta forwarding', () => {
  it('forwards toolcall_delta with tool name and parsed partial args', async () => {
    const { bus } = makeBus()
    const events = toolOnlyStreamEvents()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        for (const event of events) {
          yield event as never
        }
      })(),
    )
    const seen: ToolCallDeltaEvent[] = []

    await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq(),
      { onToolCallDelta: (event) => seen.push(event) },
    )

    // toolcall_start + two deltas → three forwards; plan asserts the two
    // deltas' tool names (start also carries the name once block is known).
    const deltas = seen.filter((e) => e.rawDelta.length > 0)
    expect(deltas.map((e) => e.toolName)).toEqual([
      'submit_volume_map',
      'submit_volume_map',
    ])
    expect(deltas.at(-1)!.partialArgs).toEqual({ volumes: [{ id: 'V001' }] })
    // Join of the raw delta fragments we scripted (not necessarily valid JSON).
    expect(deltas.map((e) => e.rawDelta).join('')).toBe(
      '{"volumes":[{"id":"V001"}',
    )
  })

  it('does not change behaviour when onToolCallDelta is absent', async () => {
    const { bus: busA } = makeBus()
    const { bus: busB } = makeBus()
    const events = toolOnlyStreamEvents()

    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        for (const event of events) {
          yield event as never
        }
      })(),
    )
    const withCb = await executeStreamWithInstrumentation(
      providerStore,
      busA,
      undefined,
      baseReq(),
      { onToolCallDelta: () => {} },
    )

    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        for (const event of events) {
          yield event as never
        }
      })(),
    )
    const withoutCb = await executeStreamWithInstrumentation(
      providerStore,
      busB,
      undefined,
      baseReq(),
      {},
    )

    expect(withoutCb.content).toBe(withCb.content)
    expect(withoutCb.toolCalls).toEqual(withCb.toolCalls)
    expect(withoutCb.stopReason).toBe(withCb.stopReason)
    expect(withoutCb.status).toBe(withCb.status)
  })

  it('marks output activity on a tool-only stream (no text_delta at all)', async () => {
    const { bus } = makeBus()
    const events = toolOnlyStreamEvents()
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        for (const event of events) {
          yield event as never
        }
      })(),
    )

    await executeStreamWithInstrumentation(
      providerStore,
      bus,
      undefined,
      baseReq({ agent: 'architect' }),
      { onToolCallDelta: () => {} },
    )

    // Hard gate: pure tool streams must refresh output-idle or the watchdog
    // kills long tool-arg generation while result assertions stay green.
    expect(watchSpies.outputActivityCalls).toBeGreaterThan(0)
  })

  it('survives a malformed partial without throwing', async () => {
    const { bus } = makeBus()
    const toolCall = toolCallBlock('submit_volume_map', { volumes: [] })
    piAiMocks.stream.mockImplementation(() =>
      (async function* () {
        // missing content entirely
        yield {
          type: 'toolcall_start',
          contentIndex: 0,
          partial: { role: 'assistant' },
        } as never
        // content present but index OOB
        yield {
          type: 'toolcall_delta',
          contentIndex: 3,
          delta: '{"x":',
          partial: partialMessage([toolCallBlock('submit_volume_map', {})]),
        } as never
        // block without name/arguments (text block at index)
        yield {
          type: 'toolcall_delta',
          contentIndex: 0,
          delta: '1}',
          partial: {
            role: 'assistant',
            content: [{ type: 'text', text: 'not a tool' }],
            api: 'openai-completions',
            provider: 'openai',
            model: 'gpt-5',
            usage: emptyUsage(),
            stopReason: 'toolUse',
            timestamp: Date.now(),
          },
        } as never
        // partial undefined
        yield {
          type: 'toolcall_delta',
          contentIndex: 0,
          delta: 'ignored',
          partial: undefined,
        } as never
        yield {
          type: 'toolcall_end',
          contentIndex: 0,
          toolCall,
          partial: partialMessage([toolCall]),
        } as never
        yield {
          type: 'done',
          reason: 'toolUse',
          message: finalMessage('submit_volume_map', { volumes: [] }),
        } as never
      })(),
    )

    const seen: ToolCallDeltaEvent[] = []
    let result: AgentRuntimeResult | undefined
    await expect(
      (async () => {
        result = await executeStreamWithInstrumentation(
          providerStore,
          bus,
          undefined,
          baseReq(),
          { onToolCallDelta: (event) => seen.push(event) },
        )
        return result
      })(),
    ).resolves.toBeTruthy()

    // Must not throw; toolName may be undefined for malformed blocks.
    expect(seen.some((e) => e.toolName === undefined)).toBe(true)
    expect(result!.toolCalls?.[0]?.name).toBe('submit_volume_map')
  })
})
