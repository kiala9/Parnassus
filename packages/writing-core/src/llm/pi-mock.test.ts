import { describe, it, expect } from 'vitest'
import { MockAgentRuntime } from './pi-mock.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'
import type { ToolCall } from '@earendil-works/pi-ai'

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

  it('streaming fallback surfaces toolCalls from a non-stream responder', async () => {
    const m = new MockAgentRuntime()
    const toolCall: ToolCall = { type: 'toolCall', id: 'c1', name: 'plan', arguments: {} }
    m.setDefault(() => ({ content: '', sessionId: 's', toolCalls: [toolCall] }))
    const seen: ToolCall[] = []

    const result = await m.stream(makeReq('chat'), {
      onToolCall: (c) => seen.push(c),
    })

    expect(seen).toEqual([toolCall])
    expect(result.toolCalls).toEqual([toolCall])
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

describe('MockAgentRuntime.stream', () => {
  it('uses stream responder to emit text deltas in order then resolves', async () => {
    const m = new MockAgentRuntime()
    m.setDefaultStream(async (_req, callbacks) => {
      callbacks.onTextDelta?.('Hello')
      callbacks.onTextDelta?.(' world')
      return { content: 'Hello world', sessionId: 'sess-x', tokens: { prompt: 5, completion: 2 } }
    })
    const seen: string[] = []
    const result = await m.stream(makeReq('chat'), {
      onTextDelta: (d) => seen.push(d),
    })
    expect(seen).toEqual(['Hello', ' world'])
    expect(result.content).toBe('Hello world')
    expect(result.tokens).toEqual({ prompt: 5, completion: 2 })
  })

  it('interleaves text and thinking deltas in responder-emitted order', async () => {
    const m = new MockAgentRuntime()
    m.setDefaultStream(async (_req, callbacks) => {
      callbacks.onThinkingDelta?.('analyzing')
      callbacks.onTextDelta?.('answer ')
      callbacks.onThinkingDelta?.(' more')
      callbacks.onTextDelta?.('42')
      return { content: 'answer 42', sessionId: 'sess-x' }
    })
    const calls: string[] = []
    await m.stream(makeReq('chat'), {
      onTextDelta: (d) => calls.push(`text:${d}`),
      onThinkingDelta: (d) => calls.push(`thinking:${d}`),
    })
    expect(calls).toEqual([
      'thinking:analyzing',
      'text:answer ',
      'thinking: more',
      'text:42',
    ])
  })

  it('falls back to non-stream responder, emitting whole content as one text delta', async () => {
    const m = new MockAgentRuntime()
    m.setDefault(() => ({ content: 'fallback-content', sessionId: 'sess-d' }))
    const seen: string[] = []
    const result = await m.stream(makeReq('chat'), {
      onTextDelta: (d) => seen.push(d),
    })
    expect(seen).toEqual(['fallback-content'])
    expect(result.content).toBe('fallback-content')
  })

  it('onAgentStream registers per-agent stream responder', async () => {
    const m = new MockAgentRuntime()
    m.onAgentStream('chat', async (_req, callbacks) => {
      callbacks.onTextDelta?.('chat-stream-reply')
      return { content: 'chat-stream-reply', sessionId: 'sess-c' }
    })
    const seen: string[] = []
    const result = await m.stream(makeReq('chat'), {
      onTextDelta: (d) => seen.push(d),
    })
    expect(seen).toEqual(['chat-stream-reply'])
    expect(result.content).toBe('chat-stream-reply')
  })

  it('unregistered agent + no default stream + no fallback responder → throws clear error', async () => {
    const m = new MockAgentRuntime()
    await expect(m.stream(makeReq('writer'), {})).rejects.toThrow(
      /MockAgentRuntime: no stream responder for agent='writer' and no fallback non-stream responder/,
    )
  })

  it('throws AbortError when signal is aborted before stream() is invoked', async () => {
    const m = new MockAgentRuntime()
    m.setDefaultStream(async () => ({ content: 'never', sessionId: 'sess-x' }))
    const controller = new AbortController()
    controller.abort()
    const req = { ...makeReq('chat'), signal: controller.signal }
    await expect(m.stream(req, {})).rejects.toMatchObject({ name: 'AbortError' })
  })
})
