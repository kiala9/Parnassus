import { describe, it, expect } from 'vitest'
import { MockAgentRuntime } from './pi-mock.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'

function makeReq(agent: 'writer' | 'planner' | 'chat'): AgentRuntimeRequest {
  return {
    agent,
    stage: agent === 'chat' ? 'chat' : 'writing',
    bookId: 'b1',
    messages: [{ role: 'user', content: 'hi' }],
    route: { matched: true, provider: 'p1', model: 'm', temperature: 0 },
  }
}

describe('MockAgentRuntime', () => {
  it('onAgent registers per-agent responder', async () => {
    const m = new MockAgentRuntime()
    m.onAgent('writer', () => ({ content: 'prose', sessionId: 'session-x' }))
    const result = await m.execute(makeReq('writer'))
    expect(result.content).toBe('prose')
  })

  it('setDefault fallback when no per-agent match', async () => {
    const m = new MockAgentRuntime()
    m.onAgent('writer', () => ({ content: 'prose', sessionId: 'session-x' }))
    m.setDefault(() => ({ content: 'default', sessionId: 'session-d' }))
    const result = await m.execute(makeReq('planner'))
    expect(result.content).toBe('default')
  })

  it('unregistered agent + no default → throws clear error', async () => {
    const m = new MockAgentRuntime()
    await expect(m.execute(makeReq('writer'))).rejects.toThrow(
      /MockAgentRuntime: no responder registered for agent='writer' and no default set/,
    )
  })

  it('chat agent name routes through same map', async () => {
    const m = new MockAgentRuntime()
    m.onAgent('chat', () => ({ content: 'chat-reply', sessionId: 'session-c' }))
    const result = await m.execute(makeReq('chat'))
    expect(result.content).toBe('chat-reply')
  })
})
