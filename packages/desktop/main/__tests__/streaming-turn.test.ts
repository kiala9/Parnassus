import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  runStreamingTurn,
  isAbortError,
  streamWithStallGuard,
  StreamStallError,
  STREAM_STALL_TIMEOUT_MS,
} from '../ipc/streaming-turn'
import type { AgentRuntime } from '@muses/writing-core'

afterEach(() => vi.useRealTimers())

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

  it('forwards request fields + honors the caller signal via the composed signal', async () => {
    // The stall guard now clones the request and replaces `signal` with a
    // composed AbortSignal (caller signal ∪ idle controller), so identity no
    // longer holds — but the request fields pass through and the caller signal
    // still controls abort.
    const ac = new AbortController()
    const reqWithSignal = { ...req, signal: ac.signal }
    let received: { agent?: string; stage?: string; bookId?: string; signal?: AbortSignal } | null = null
    const runtime = fakeRuntime(async (r) => {
      received = r as typeof received
      return { content: '', sessionId: 's' } as Awaited<ReturnType<AgentRuntime['stream']>>
    })
    await runStreamingTurn({ runtime, request: reqWithSignal })
    expect(received).toMatchObject({ agent: 'editor', stage: 'rewrite', bookId: 'b' })
    expect(received!.signal).toBeInstanceOf(AbortSignal)
    expect(received!.signal!.aborted).toBe(false)
    ac.abort()
    expect(received!.signal!.aborted).toBe(true) // composed signal tracks the caller signal
  })

  it('idle stall → ok:false, aborted:false, with the timeout message', async () => {
    vi.useFakeTimers()
    const runtime = fakeRuntime(() => new Promise(() => {})) // hangs, no delta
    const turnP = runStreamingTurn({ runtime, request: req, idleMs: 3000 })
    await vi.advanceTimersByTimeAsync(3000)
    const out = await turnP
    expect(out.ok).toBe(false)
    if (!out.ok) {
      expect(out.aborted).toBe(false) // a stall is an error, not a user abort
      expect(out.error).toMatch(/超时/)
    }
  })
})

describe('streamWithStallGuard', () => {
  it('passes a normal completion straight through', async () => {
    const runtime = fakeRuntime(async () => ({ content: 'hi', sessionId: 's' } as Awaited<ReturnType<AgentRuntime['stream']>>))
    const r = await streamWithStallGuard(runtime, req, {}, 1000)
    expect((r as { content: string }).content).toBe('hi')
  })

  it('does not advertise rollback support when the caller cannot roll back', async () => {
    let receivedCallbacks: Parameters<AgentRuntime['stream']>[1] | undefined
    const runtime = fakeRuntime(async (_request, callbacks) => {
      receivedCallbacks = callbacks
      return { content: 'hi', sessionId: 's' } as Awaited<ReturnType<AgentRuntime['stream']>>
    })
    await streamWithStallGuard(runtime, req, { onThinkingDelta: () => {} }, 1000)
    expect(receivedCallbacks?.onAttemptRollback).toBeUndefined()
  })

  it('exports a sane default timeout', () => {
    expect(STREAM_STALL_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000)
  })

  it('rejects with StreamStallError when no output arrives within idleMs', async () => {
    vi.useFakeTimers()
    const runtime = fakeRuntime(() => new Promise(() => {}))
    const p = streamWithStallGuard(runtime, req, {}, 5000)
    const assertion = expect(p).rejects.toBeInstanceOf(StreamStallError)
    await vi.advanceTimersByTimeAsync(5000)
    await assertion
  })

  it('resets the idle timer on a text delta (active stream not killed)', async () => {
    vi.useFakeTimers()
    let emit: ((d: string) => void) | undefined
    const runtime = fakeRuntime((_r, cb) => new Promise(() => { emit = cb?.onTextDelta }))
    const p = streamWithStallGuard(runtime, req, { onTextDelta: () => {} }, 5000)
    p.catch(() => {})
    await vi.advanceTimersByTimeAsync(4000) // 4s — still alive
    emit?.('token')                          // delta resets the timer
    let settled = false
    void p.then(() => { settled = true }, () => { settled = true })
    await vi.advanceTimersByTimeAsync(4000) // 8s total but only 4s since delta
    await Promise.resolve()
    expect(settled).toBe(false)
    const assertion = expect(p).rejects.toBeInstanceOf(StreamStallError)
    await vi.advanceTimersByTimeAsync(5000) // now 5s idle since last delta
    await assertion
  })

  it('resets the idle timer on a tool-call (CODEX-FIX #3: tool-only stream not false-stalled)', async () => {
    vi.useFakeTimers()
    let emitTool: ((c: unknown) => void) | undefined
    // a stream that emits ONLY tool calls, no text/thinking
    const runtime = fakeRuntime((_r, cb) => new Promise(() => { emitTool = cb?.onToolCall as never }))
    const p = streamWithStallGuard(runtime, req, {}, 5000) // caller subscribes to NOTHING
    p.catch(() => {})
    await vi.advanceTimersByTimeAsync(4000)
    emitTool?.({ id: 't1', name: 'plan', arguments: {} }) // tool-call must reset the timer
    let settled = false
    void p.then(() => { settled = true }, () => { settled = true })
    await vi.advanceTimersByTimeAsync(4000)
    await Promise.resolve()
    expect(settled).toBe(false) // not stalled — tool calls count as activity
    const assertion = expect(p).rejects.toBeInstanceOf(StreamStallError)
    await vi.advanceTimersByTimeAsync(5000)
    await assertion
  })

  it('rejects with AbortError when the caller signal aborts (manual stop ends the turn)', async () => {
    const ac = new AbortController()
    const runtime = fakeRuntime(() => new Promise(() => {})) // would hang forever
    const reqWithSignal = { ...req, signal: ac.signal }
    const p = streamWithStallGuard(runtime, reqWithSignal, {}, 60_000)
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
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
