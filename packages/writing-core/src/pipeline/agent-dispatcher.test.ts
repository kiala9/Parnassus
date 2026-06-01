import { describe, it, expect, vi } from 'vitest'
import type { RouterConfig } from '@muses/writing-contracts'
import { EventBus } from '../events/event-bus.js'
import { Router } from '../routing/router.js'
import { MockAgentRuntime } from '../llm/pi-mock.js'
import {
  AgentRegistry,
  type AgentContext,
  type AgentHandler,
} from './agent-registry.js'
import { dispatchAgent, type AgentDispatchDeps } from './agent-dispatcher.js'

const ROUTER_CONFIG: RouterConfig = {
  defaults: { provider: 'mock', model: 'mock-model', temperature: 0.7 },
  routes: [],
}

function buildDeps(): AgentDispatchDeps {
  return {
    registry: new AgentRegistry(),
    router: new Router(ROUTER_CONFIG),
    runtime: new MockAgentRuntime().setDefault((req) => ({
      content: 'ok',
      sessionId: req.sessionId ?? 'session-mock',
      tokens: { prompt: 1, completion: 1 },
    })),
    bus: new EventBus(),
    bookId: 'book-1',
  }
}

describe('dispatchAgent', () => {
  it('invokes the registered handler and returns its output', async () => {
    const deps = buildDeps()
    const spy = vi.spyOn(deps.router, 'resolve')
    let received: { input: unknown; ctx: AgentContext } | undefined
    const handler: AgentHandler = {
      name: 'planner',
      invoke: async (input, ctx) => {
        received = { input, ctx }
        return { body: 'OUTLINE' }
      },
    }
    deps.registry.register(handler)

    const result = await dispatchAgent(deps, {
      agent: 'planner',
      stage: 'planning',
      input: { chapterNumber: 5 },
    })

    expect(result).toEqual({ body: 'OUTLINE' })
    expect(received?.input).toEqual({ chapterNumber: 5 })
    expect(received?.ctx.bookId).toBe('book-1')
    expect(received?.ctx.stage).toBe('planning')
    expect(received?.ctx.chapter).toBe(0)
    expect(received?.ctx.route.provider).toBe('mock')
    expect(spy).toHaveBeenCalledWith({ agent: 'planner' })
  })

  it('builds the route query with chapter and chapterTag', async () => {
    const deps = buildDeps()
    const spy = vi.spyOn(deps.router, 'resolve')
    deps.registry.register({ name: 'auditor', invoke: async () => ({}) })

    await dispatchAgent(deps, {
      agent: 'auditor',
      stage: 'auditing',
      input: {},
      chapter: 7,
      chapterTag: 'climax',
    })

    expect(spy).toHaveBeenCalledWith({
      agent: 'auditor',
      chapterNumber: 7,
      chapterTag: 'climax',
    })
  })

  it('throws when the agent is not registered', async () => {
    const deps = buildDeps()
    await expect(
      dispatchAgent(deps, { agent: 'planner', stage: 'planning', input: {} }),
    ).rejects.toThrow(/not registered/)
  })
})
