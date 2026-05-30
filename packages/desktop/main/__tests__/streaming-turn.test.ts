import { describe, it, expect, vi } from 'vitest'
import { runStreamingTurn, isAbortError } from '../ipc/streaming-turn'
import type { AgentRuntime } from '@muses/writing-core'

function fakeRuntime(
  impl: AgentRuntime['stream'],
): AgentRuntime {
  return { run: vi.fn(), stream: impl } as unknown as AgentRuntime
}

const req = {
  agent: 'editor',
  stage: 'rewrite',
  bookId: 'b',
  messages: [],
  route: { matched: false, provider: 'p', model: 'm', temperature: 0.7 },
} as unknown as Parameters<typeof runStreamingTurn>[0]['request']

describe('runStreamingTurn', () => {
  it('forwards deltas and returns ok with the result on success', async () => {
    const seen: string[] = []
    const runtime = fakeRuntime(async (_r, cb) => {
      cb?.onTextDelta?.('你')
      cb?.onTextDelta?.('好')
      return {
        content: '你好',
        sessionId: 's',
        tokens: { prompt: 1, completion: 2 },
      } as Awaited<ReturnType<AgentRuntime['stream']>>
    })
    const out = await runStreamingTurn({
      runtime,
      request: req,
      onTextDelta: (d) => seen.push(d),
    })
    expect(seen).toEqual(['你', '好'])
    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(out.result.content).toBe('你好')
      expect(out.latencyMs).toBeGreaterThanOrEqual(0)
    }
  })

  it('normalizes an AbortError to ok:false, aborted:true', async () => {
    const runtime = fakeRuntime(async () => {
      const e = new Error('aborted')
      e.name = 'AbortError'
      throw e
    })
    const out = await runStreamingTurn({ runtime, request: req })
    expect(out.ok).toBe(false)
    if (!out.ok) {
      expect(out.aborted).toBe(true)
      expect(out.error).toBe('aborted')
    }
  })

  it('normalizes a regular error to ok:false, aborted:false', async () => {
    const runtime = fakeRuntime(async () => {
      throw new Error('boom')
    })
    const out = await runStreamingTurn({ runtime, request: req })
    expect(out.ok).toBe(false)
    if (!out.ok) {
      expect(out.aborted).toBe(false)
      expect(out.error).toBe('boom')
    }
  })

  it('passes the request (incl. signal) straight through to runtime.stream', async () => {
    const ac = new AbortController()
    const reqWithSignal = { ...req, signal: ac.signal }
    let received: unknown = null
    const runtime = fakeRuntime(async (r) => {
      received = r
      return { content: '', sessionId: 's' } as Awaited<
        ReturnType<AgentRuntime['stream']>
      >
    })
    await runStreamingTurn({ runtime, request: reqWithSignal })
    expect(received).toBe(reqWithSignal)
  })
})

describe('isAbortError', () => {
  it('detects AbortError by name', () => {
    const e = new Error('x')
    e.name = 'AbortError'
    expect(isAbortError(e)).toBe(true)
    expect(isAbortError(new Error('x'))).toBe(false)
    expect(isAbortError('nope')).toBe(false)
  })
})
