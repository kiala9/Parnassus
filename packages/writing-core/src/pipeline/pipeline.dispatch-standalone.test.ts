import { describe, it, expect } from 'vitest'
import type { RouterConfig } from '@muses/writing-contracts'
import { EventBus } from '../events/event-bus.js'
import { Router } from '../routing/router.js'
import { InMemorySnapshotStore } from '../snapshot/snapshot-store.js'
import { MockAgentRuntime } from '../llm/pi-mock.js'
import { AgentRegistry } from './agent-registry.js'
import { Pipeline } from './pipeline.js'

const ROUTER_CONFIG: RouterConfig = {
  defaults: { provider: 'mock', model: 'mock-model', temperature: 0.7 },
  routes: [],
}

function buildPipeline(): Pipeline {
  const registry = new AgentRegistry()
  registry.register({ name: 'planner', invoke: async () => ({ body: 'OUTLINE' }) })
  return new Pipeline({
    bus: new EventBus(),
    router: new Router(ROUTER_CONFIG),
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: new MockAgentRuntime().setDefault((req) => ({
      content: 'ok',
      sessionId: req.sessionId ?? 'session-mock',
      tokens: { prompt: 1, completion: 1 },
    })),
    bookId: 'book-1',
  })
}

describe('Pipeline.dispatchStandalone', () => {
  it('runs an agent and returns its output', async () => {
    const pipe = buildPipeline()
    const result = await pipe.dispatchStandalone({
      agent: 'planner',
      stage: 'planning',
      input: { chapterNumber: 3 },
    })
    expect(result).toEqual({ body: 'OUTLINE' })
  })

  it('does NOT mutate the pipeline phase (no state machine touch)', async () => {
    const pipe = buildPipeline()
    const before = pipe.phase()
    await pipe.dispatchStandalone({
      agent: 'planner',
      stage: 'planning',
      input: { chapterNumber: 3 },
    })
    expect(pipe.phase()).toBe(before)
  })
})
