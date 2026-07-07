// @vitest-environment jsdom
// use-activity-state.test.tsx — TBO Ship 2 B5: snapshot assembly + 1s tick.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type { LlmHealthEvent } from '@muses/writing-contracts'
import type { BoardsView } from './boards-view'
import { useActivityState } from './use-activity-state'

type StreamCb = (p: {
  runId: string
  stage: string
  agent: string
  kind: 'text' | 'thinking'
  delta: string
  seq: number
}) => void
type EditOpCb = (p: { runId: string }) => void
type MusesCb = (event: LlmHealthEvent) => void

let streamCb: StreamCb | null = null
let editOpCb: EditOpCb | null = null
let musesCb: MusesCb | null = null

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000_000)
  streamCb = null
  editOpCb = null
  musesCb = null
  ;(window as unknown as { muses: unknown }).muses = {
    events: {
      onPipelineStream: (cb: StreamCb) => {
        streamCb = cb
        return () => {}
      },
      onPipelineEditOp: (cb: EditOpCb) => {
        editOpCb = cb
        return () => {}
      },
      onMusesEvent: (cb: MusesCb) => {
        musesCb = cb
        return () => {}
      },
    },
  } as never
})

afterEach(() => {
  vi.useRealTimers()
})

function view(over: Partial<BoardsView> = {}): BoardsView {
  return {
    runId: 'r1',
    bookId: 'b1',
    chapter: 21,
    status: 'running',
    recordingComplete: true,
    livePhase: null,
    plan: { blocks: [] },
    prose: {
      legacy: false,
      attempts: [
        {
          attemptId: 'a1',
          seq: 1,
          agent: 'writer',
          stage: 'writing',
          status: 'working',
          label: '稿1',
          issueIds: [],
        },
      ],
      editOps: {},
      headAttemptId: null,
      attemptText: {},
      streamingAttemptId: 'a1',
    },
    review: { blocks: [], audits: [] },
    faults: [],
    camera: { liveBoard: 'prose' },
    ...over,
  }
}

function healthEvent(over: Partial<LlmHealthEvent> = {}): LlmHealthEvent {
  return {
    type: 'llm.health',
    eventId: `h-${Math.random()}`,
    timestamp: new Date().toISOString(),
    bookId: 'b1',
    agent: 'writer',
    stage: 'writing',
    provider: 'p',
    model: 'm',
    state: 'connecting',
    attempt: 1,
    maxAttempts: 4,
    ...over,
  } as LlmHealthEvent
}

const OPTS = { live: true, bookId: 'b1' }

describe('useActivityState', () => {
  it('61s of silence while running derives waiting with ticking elapsed', () => {
    const { result } = renderHook(() => useActivityState(view(), OPTS))
    act(() => {
      vi.advanceTimersByTime(61_000)
    })
    expect(result.current?.phase).toBe('waiting')
    expect(result.current?.elapsedSec).toBeGreaterThanOrEqual(61)
  })

  it('thinking deltas reset the silence clock and derive thinking', () => {
    const { result } = renderHook(() => useActivityState(view(), OPTS))
    act(() => {
      vi.advanceTimersByTime(55_000)
      streamCb?.({ runId: 'r1', stage: 'writing', agent: 'writer', kind: 'thinking', delta: 'x'.repeat(500), seq: 1 })
      vi.advanceTimersByTime(8_000)
    })
    expect(result.current?.phase).toBe('thinking')
    expect(result.current?.counters.thinkingChars).toBe(500)
  })

  it('deltas for another run are ignored', () => {
    const { result } = renderHook(() => useActivityState(view(), OPTS))
    act(() => {
      vi.advanceTimersByTime(55_000)
      streamCb?.({ runId: 'OTHER', stage: 'writing', agent: 'writer', kind: 'thinking', delta: 'xxx', seq: 1 })
      vi.advanceTimersByTime(6_000)
    })
    expect(result.current?.phase).toBe('waiting')
  })

  it('health connecting@attempt=1 after the stream goes quiet derives repairing', () => {
    const { result } = renderHook(() => useActivityState(view(), OPTS))
    act(() => {
      // Initial call opens...
      musesCb?.(healthEvent())
      // ...streams visible text...
      streamCb?.({ runId: 'r1', stage: 'writing', agent: 'writer', kind: 'text', delta: '正文', seq: 2 })
      vi.advanceTimersByTime(2_000)
    })
    expect(result.current?.phase).toBe('streaming')
    act(() => {
      // ...goes quiet past the fresh window, then a corrective call opens.
      vi.advanceTimersByTime(12_000)
      musesCb?.(healthEvent())
      vi.advanceTimersByTime(1_000)
    })
    expect(result.current?.phase).toBe('repairing')
    expect(result.current?.counters.rewriteAttempt).toBe(1)
  })

  it('health events for another book are ignored', () => {
    const { result } = renderHook(() => useActivityState(view(), OPTS))
    act(() => {
      streamCb?.({ runId: 'r1', stage: 'writing', agent: 'writer', kind: 'text', delta: '正文', seq: 1 })
      vi.advanceTimersByTime(12_000)
      musesCb?.(healthEvent({ bookId: 'OTHER' }))
      musesCb?.(healthEvent({ bookId: 'OTHER' }))
      vi.advanceTimersByTime(1_000)
    })
    expect(result.current?.phase).not.toBe('repairing')
  })

  it('applied edit-ops on the working attempt surface as editing', () => {
    const v = view({
      prose: {
        legacy: false,
        attempts: [
          {
            attemptId: 'a2',
            seq: 3,
            agent: 'reviser',
            stage: 'revising',
            status: 'working',
            label: '稿2',
            issueIds: [],
          },
        ],
        editOps: {
          a2: [
            { opId: 'op1', seq: 4, attemptId: 'a2', state: 'applied', tool: 'replace_range', issueIds: [], summary: 's' },
            { opId: 'op2', seq: 5, attemptId: 'a2', state: 'applied', tool: 'insert', issueIds: [], summary: 's' },
            { opId: 'op3', seq: 6, attemptId: 'a2', state: 'proposed', tool: 'delete', issueIds: [], summary: 's' },
          ],
        },
        headAttemptId: null,
        attemptText: {},
        streamingAttemptId: null,
      },
    })
    const { result, rerender } = renderHook(({ v: vv }) => useActivityState(vv, OPTS), {
      initialProps: { v },
    })
    act(() => {
      editOpCb?.({ runId: 'r1' })
      vi.advanceTimersByTime(1_000)
    })
    rerender({ v })
    expect(result.current?.phase).toBe('editing')
    expect(result.current?.counters.editsApplied).toBe(2)
  })

  it('not live ⇒ null and no interval left running', () => {
    const { result, unmount } = renderHook(() => useActivityState(view(), { live: false, bookId: 'b1' }))
    expect(result.current).toBeNull()
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('interval torn down on unmount while live', () => {
    const { unmount } = renderHook(() => useActivityState(view(), OPTS))
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('run change resets the signal accumulators', () => {
    const { result, rerender } = renderHook(({ v: vv }) => useActivityState(vv, OPTS), {
      initialProps: { v: view() },
    })
    act(() => {
      streamCb?.({ runId: 'r1', stage: 'writing', agent: 'writer', kind: 'thinking', delta: 'xxxx', seq: 1 })
      vi.advanceTimersByTime(1_000)
    })
    expect(result.current?.counters.thinkingChars).toBe(4)
    rerender({ v: view({ runId: 'r2' }) })
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(result.current?.counters.thinkingChars ?? 0).toBe(0)
  })
})
