// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import {
  ARCHITECT_OUTPUT_IDLE_MS,
  useBookBibleRun,
} from './use-bookbible-run'

interface Handlers {
  status?: (() => void) | undefined
  phase?: ((p: any) => void) | undefined
  ended?: ((p: any) => void) | undefined
  created?: ((p: any) => void) | undefined
  audited?: ((p: any) => void) | undefined
  error?: ((p: any) => void) | undefined
  stream?: ((p: any) => void) | undefined
}

function installMocks(statusSequence: any[]): {
  handlers: Handlers
  statusMock: ReturnType<typeof vi.fn>
  abortMock: ReturnType<typeof vi.fn>
} {
  let idx = 0
  const handlers: Handlers = {}
  const statusMock = vi.fn(() =>
    Promise.resolve(statusSequence[Math.min(idx++, statusSequence.length - 1)]),
  )
  const abortMock = vi.fn(() => Promise.resolve())
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    pipeline: { status: statusMock, abort: abortMock },
    events: {
      onPipelinePhase: (cb: any) => {
        handlers.phase = cb
        return () => {
          handlers.phase = undefined
        }
      },
      onRunEnded: (cb: any) => {
        handlers.ended = cb
        return () => {
          handlers.ended = undefined
        }
      },
      onBookBibleDraftCreated: (cb: any) => {
        handlers.created = cb
        return () => {
          handlers.created = undefined
        }
      },
      onBookBibleDraftAudited: (cb: any) => {
        handlers.audited = cb
        return () => {
          handlers.audited = undefined
        }
      },
      onRunError: (cb: any) => {
        handlers.error = cb
        return () => {
          handlers.error = undefined
        }
      },
      onPipelineStream: (cb: any) => {
        handlers.stream = cb
        return () => {
          handlers.stream = undefined
        }
      },
    },
  } as any
  return { handlers, statusMock, abortMock }
}

const RUNNING_STATUS = {
  bookId: 'bk1',
  phase: 'bookbible:drafting',
  chapter: null,
  chapterTag: null,
  hasPipeline: true,
  kind: 'bookbible-bootstrap',
  runId: 'run-bb-1',
  startedAt: 1_000_000,
  lastOutputAt: 1_000_000,
}

describe('useBookBibleRun', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
    vi.useRealTimers()
  })

  it('returns null when no active run', async () => {
    installMocks([{ bookId: 'bk1', phase: 'idle', chapter: null, chapterTag: null, hasPipeline: true }])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).toBeNull())
  })

  it('returns running state from status timestamps (does not invent startedAt)', async () => {
    installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).not.toBeNull())
    expect(result.current?.kind).toBe('bookbible-bootstrap')
    expect(result.current?.status).toBe('running')
    expect(result.current?.bookId).toBe('bk1')
    expect(result.current?.runId).toBe('run-bb-1')
    expect(result.current?.startedAt).toBe(1_000_000)
    expect(result.current?.lastOutputAt).toBe(1_000_000)
    expect(result.current?.quietRemainingMs).toBeLessThanOrEqual(ARCHITECT_OUTPUT_IDLE_MS)
  })

  it('thinking delta resets quietRemainingMs toward a fresh 5min window', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current?.runId).toBe('run-bb-1')

    act(() => {
      vi.setSystemTime(1_000_000 + 120_000)
      handlers.stream?.({
        runId: 'run-bb-1',
        stage: 'architecting',
        agent: 'architect',
        kind: 'thinking',
        delta: '仍在推演',
        seq: 1,
      })
    })

    expect(result.current?.lastOutputAt).toBe(1_120_000)
    expect(result.current?.quietRemainingMs).toBe(ARCHITECT_OUTPUT_IDLE_MS)

    act(() => {
      handlers.stream?.({
        runId: 'other-run',
        stage: 'architecting',
        agent: 'architect',
        kind: 'thinking',
        delta: 'ignored',
        seq: 2,
      })
    })
    expect(result.current?.lastOutputAt).toBe(1_120_000)
  })

  it('F3 — transitions stage from architect to reviewer on event:bookbible-draft-created', async () => {
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.stage).toBe('architect'))

    act(() => {
      handlers.created?.({ bookId: 'bk1', index: 1 })
    })
    await waitFor(() => expect(result.current?.stage).toBe('reviewer'))
  })

  it('F4 — returns null after matching event:run-ended', async () => {
    const { handlers } = installMocks([
      RUNNING_STATUS,
      { bookId: 'bk1', phase: 'idle', chapter: null, chapterTag: null, hasPipeline: true },
    ])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).not.toBeNull())

    act(() => {
      handlers.ended?.({ runId: 'run-bb-1', kind: 'bookbible-bootstrap', terminated: 'completed' })
    })
    await waitFor(() => expect(result.current).toBeNull())
  })

  it('ignores stale event:run-error for a different runId', async () => {
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.status).toBe('running'))

    act(() => {
      handlers.error?.({
        runId: 'stale-other-run',
        phase: 'architecting',
        message: 'not ours',
        retriable: false,
      })
    })
    expect(result.current?.status).toBe('running')
    expect(result.current?.error).toBeNull()

    act(() => {
      handlers.error?.({
        runId: 'run-bb-1',
        phase: 'architecting',
        message: 'ours',
        retriable: false,
      })
    })
    await waitFor(() => expect(result.current?.status).toBe('errored'))
    expect(result.current?.error).toEqual({ message: 'ours', phase: 'architecting' })
  })
})

describe('useBookBibleRun late-start acquisition (live path)', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
    vi.useRealTimers()
  })

  it('acquires a run that started after mount from the first stream delta', async () => {
    const idle = {
      bookId: 'bk1',
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
    }
    const { handlers, statusMock } = installMocks([idle, RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).toBeNull())

    // Bookbible runs never emit event:pipeline-phase — the first observable
    // signal of a late-starting run is its stream delta.
    act(() => {
      handlers.stream?.({
        runId: 'run-bb-1',
        stage: 'architecting',
        agent: 'architect',
        kind: 'text',
        delta: '设定草稿正文',
        seq: 1,
      })
    })

    await waitFor(() => expect(result.current?.runId).toBe('run-bb-1'))
    expect(result.current?.status).toBe('running')
    expect(result.current?.bookId).toBe('bk1')
    expect(result.current?.startedAt).toBe(1_000_000)

    // Already acquired — steady-state deltas must not re-fetch status.
    const callsAfterAcquire = statusMock.mock.calls.length
    act(() => {
      handlers.stream?.({
        runId: 'run-bb-1',
        stage: 'architecting',
        agent: 'architect',
        kind: 'thinking',
        delta: '继续推演',
        seq: 2,
      })
    })
    expect(statusMock.mock.calls.length).toBe(callsAfterAcquire)
  })

  it('attempts acquisition at most once per runId (no status storm for chapter runs)', async () => {
    const idle = {
      bookId: 'bk1',
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
    }
    const chapterStatus = {
      bookId: 'bk1',
      phase: 'composing',
      chapter: 3,
      chapterTag: null,
      hasPipeline: true,
      kind: 'chapter',
      runId: 'run-ch-1',
      startedAt: 1_000_000,
      lastOutputAt: 1_000_000,
    }
    const { handlers, statusMock } = installMocks([idle, chapterStatus])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).toBeNull())
    expect(statusMock.mock.calls.length).toBe(1)

    act(() => {
      handlers.stream?.({
        runId: 'run-ch-1',
        stage: 'composing',
        agent: 'writer',
        kind: 'text',
        delta: '正文片段',
        seq: 1,
      })
    })
    await waitFor(() => expect(statusMock.mock.calls.length).toBe(2))
    expect(result.current).toBeNull() // chapter runs never produce bookbible state

    for (const seq of [2, 3, 4]) {
      act(() => {
        handlers.stream?.({
          runId: 'run-ch-1',
          stage: 'composing',
          agent: 'writer',
          kind: 'text',
          delta: `片段${seq}`,
          seq,
        })
      })
    }
    expect(statusMock.mock.calls.length).toBe(2)
  })
})

describe('useBookBibleRun draft-created acquisition (no output yet)', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
    vi.useRealTimers()
  })

  it('acquires state on bookbible-draft-created before any output delta', async () => {
    const idle = {
      bookId: 'bk1',
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
    }
    const { handlers } = installMocks([idle, RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).toBeNull())

    // Fresh cycles broadcast draft-created at run start (placeholder write)
    // with activeRun already registered — the UI must not wait for output.
    act(() => {
      handlers.created?.({ bookId: 'bk1', index: 1 })
    })

    await waitFor(() => expect(result.current?.runId).toBe('run-bb-1'))
    expect(result.current?.status).toBe('running')
    // Run start is the architect stage, not the reviewer transition that an
    // established state applies on draft-created.
    expect(result.current?.stage).toBe('architect')
    expect(result.current?.quietRemainingMs).toBeLessThanOrEqual(ARCHITECT_OUTPUT_IDLE_MS)
  })
})
