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
  runStage?: ((p: any) => void) | undefined
  liveRuns?: ((p: any) => void) | undefined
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
      onBookBibleRunStage: (cb: any) => {
        handlers.runStage = cb
        return () => {
          handlers.runStage = undefined
        }
      },
    },
    liveRuns: {
      onChanged: (cb: any) => {
        handlers.liveRuns = cb
        return () => {
          handlers.liveRuns = undefined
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

  it('flips stage to reviewer when foundation review starts', async () => {
    // Until this event existed, stage stayed 'architect' for the whole bootstrap
    // run, so the architect quiet ring kept counting down through review.
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.stage).toBe('architect'))

    act(() => {
      handlers.runStage?.({
        runId: 'run-bb-1',
        bookId: 'bk1',
        stage: 'reviewing',
      })
    })

    await waitFor(() => expect(result.current?.stage).toBe('reviewer'))
    expect(result.current?.status).toBe('running')
  })

  it('exposes the Synopsis stage without restoring the Architect quiet phase', async () => {
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.stage).toBe('architect'))

    act(() => {
      handlers.runStage?.({
        runId: 'run-bb-1',
        bookId: 'bk1',
        stage: 'synopsis',
      })
    })

    await waitFor(() => expect(result.current?.stage).toBe('synopsis'))
    expect(result.current?.quietRemainingMs).toBeGreaterThanOrEqual(0)
  })

  it('ignores a stage event from a different run', async () => {
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.stage).toBe('architect'))

    act(() => {
      handlers.runStage?.({
        runId: 'run-other',
        bookId: 'bk1',
        stage: 'reviewing',
      })
    })

    expect(result.current?.stage).toBe('architect')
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

  it('F3 — draft-created keeps architect stage and binds draftIndex only', async () => {
    // Fresh stream emits draft-created at placeholder write (before streamArchitect).
    // Must not hide the Architect quiet ring (showQuiet = stage === 'architect').
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.stage).toBe('architect'))

    act(() => {
      handlers.created?.({ bookId: 'bk1', index: 1 })
    })
    await waitFor(() => expect(result.current?.draftIndex).toBe(1))
    expect(result.current?.stage).toBe('architect')
    expect(result.current?.quietRemainingMs).toBeLessThanOrEqual(ARCHITECT_OUTPUT_IDLE_MS)
  })

  it('running state + draft-created keeps architect stage (quiet ring eligible)', async () => {
    // Race: live-runs already set stage=architect; draft-created at placeholder
    // write must not flip to reviewer (that hid the quiet ring).
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.stage).toBe('architect'))

    act(() => {
      handlers.created?.({ bookId: 'bk1', index: 7 })
    })
    await waitFor(() => expect(result.current?.draftIndex).toBe(7))
    expect(result.current?.stage).toBe('architect')
    expect(result.current!.stage).not.toBe('reviewer')
    expect(result.current!.quietRemainingMs).toBeLessThanOrEqual(ARCHITECT_OUTPUT_IDLE_MS)
  })

  it('draft-audited never flips stage or steals draftIndex on active bootstrap run', async () => {
    // audited has no runId and fires after await review — not a safe stage signal.
    const { handlers } = installMocks([RUNNING_STATUS])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.stage).toBe('architect'))
    expect(result.current?.draftIndex).toBeNull()

    // Unscoped audited (draftIndex still null) must not bind or change stage.
    act(() => {
      handlers.audited?.({
        bookId: 'bk1',
        index: 99,
        passed: true,
        totalScore: 90,
      })
    })
    expect(result.current?.stage).toBe('architect')
    expect(result.current?.draftIndex).toBeNull()

    act(() => {
      handlers.created?.({ bookId: 'bk1', index: 3 })
    })
    await waitFor(() => expect(result.current?.draftIndex).toBe(3))

    // Audited for a different draft must not rebind or flip stage.
    act(() => {
      handlers.audited?.({
        bookId: 'bk1',
        index: 99,
        passed: false,
        totalScore: 10,
      })
    })
    expect(result.current?.stage).toBe('architect')
    expect(result.current?.draftIndex).toBe(3)

    // Even matching index: still no stage mutation (contract lacks runId).
    act(() => {
      handlers.audited?.({
        bookId: 'bk1',
        index: 3,
        passed: true,
        totalScore: 88,
      })
    })
    expect(result.current?.stage).toBe('architect')
    expect(result.current?.draftIndex).toBe(3)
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

describe('useBookBibleRun live-runs acquisition (earliest universal signal)', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
    vi.useRealTimers()
  })

  function bookbibleUpsert(runId: string, version: number, overrides: Record<string, unknown> = {}) {
    return {
      version,
      kind: 'upsert',
      run: {
        type: 'bookbible',
        id: runId,
        bookId: 'bk1',
        kind: 'bookbible-bootstrap',
        status: 'running',
        startedAt: 1_000_000,
        ...overrides,
      },
    }
  }

  it('fresh cycle: acquires on a bookbible running upsert with zero output and no draft-created', async () => {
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

    act(() => {
      handlers.liveRuns?.(bookbibleUpsert('run-bb-1', 1))
    })

    await waitFor(() => expect(result.current?.runId).toBe('run-bb-1'))
    expect(result.current?.status).toBe('running')
    expect(result.current?.stage).toBe('architect')
    expect(statusMock).toHaveBeenCalledTimes(2) // mount + one keyed acquisition
  })

  it('resume path: re-acquires for a new runId after the previous run ended', async () => {
    const resumedStatus = { ...RUNNING_STATUS, runId: 'run-bb-2' }
    const { handlers } = installMocks([RUNNING_STATUS, resumedStatus])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.runId).toBe('run-bb-1'))

    act(() => {
      handlers.ended?.({ runId: 'run-bb-1', kind: 'bookbible-bootstrap', terminated: 'errored' })
    })
    await waitFor(() => expect(result.current).toBeNull())

    // Resume start: main upserts the new live-run card immediately — no
    // draft-created on this path, and no output has streamed yet.
    act(() => {
      handlers.liveRuns?.(bookbibleUpsert('run-bb-2', 7))
    })

    await waitFor(() => expect(result.current?.runId).toBe('run-bb-2'))
    expect(result.current?.status).toBe('running')
  })

  it('does not storm status(): repeated upserts are one attempt per runId, non-bookbible/non-running ignored', async () => {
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
    expect(statusMock).toHaveBeenCalledTimes(1)

    // Non-bookbible upsert: never an acquisition trigger.
    act(() => {
      handlers.liveRuns?.({
        version: 1,
        kind: 'upsert',
        run: {
          type: 'chapter-write',
          id: 'run-ch-1',
          bookId: 'bk1',
          chapter: 3,
          status: 'running',
          startedAt: 1_000_000,
        },
      })
    })
    // Bookbible but not running (blocked/done/failed): no trigger.
    act(() => {
      handlers.liveRuns?.(bookbibleUpsert('run-bb-x', 2, { status: 'blocked' }))
    })
    // remove-kind payload: no trigger.
    act(() => {
      handlers.liveRuns?.({ version: 3, kind: 'remove', id: 'run-ch-1' })
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(statusMock).toHaveBeenCalledTimes(1)

    // First bookbible running upsert acquires once; repeats do not re-fetch.
    act(() => {
      handlers.liveRuns?.(bookbibleUpsert('run-bb-1', 4))
    })
    await waitFor(() => expect(result.current?.runId).toBe('run-bb-1'))
    expect(statusMock).toHaveBeenCalledTimes(2)

    for (const version of [5, 6, 7]) {
      act(() => {
        handlers.liveRuns?.(bookbibleUpsert('run-bb-1', version))
      })
    }
    await act(async () => {
      await Promise.resolve()
    })
    expect(statusMock).toHaveBeenCalledTimes(2)
  })
})

describe('useBookBibleRun mount-fetch race', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
    vi.useRealTimers()
  })

  it('queues one follow-up fetch when a live-runs upsert races the pending mount fetch', async () => {
    const idle = {
      bookId: 'bk1',
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
    }
    const { handlers, statusMock } = installMocks([idle])
    statusMock.mockReset()
    let resolveMount!: (value: unknown) => void
    statusMock
      .mockImplementationOnce(
        () => new Promise((resolve) => { resolveMount = resolve }),
      )
      .mockResolvedValue(RUNNING_STATUS)

    const { result } = renderHook(() => useBookBibleRun())
    // Mount fetch is still pending when the run starts.
    act(() => {
      handlers.liveRuns?.({
        version: 1,
        kind: 'upsert',
        run: {
          type: 'bookbible',
          id: 'run-bb-1',
          bookId: 'bk1',
          kind: 'bookbible-bootstrap',
          status: 'running',
          startedAt: 1_000_000,
        },
      })
    })
    // Acquisition is queued, not fired alongside the in-flight mount fetch.
    expect(statusMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveMount(idle)
    })

    // Exactly one follow-up fetch hydrates the live run — the acquisition is
    // not dropped with its dedup key.
    await waitFor(() => expect(result.current?.runId).toBe('run-bb-1'))
    expect(result.current?.status).toBe('running')
    expect(statusMock).toHaveBeenCalledTimes(2)

    // Same-runId repeats stay deduped afterwards.
    act(() => {
      handlers.liveRuns?.({
        version: 2,
        kind: 'upsert',
        run: {
          type: 'bookbible',
          id: 'run-bb-1',
          bookId: 'bk1',
          kind: 'bookbible-bootstrap',
          status: 'running',
          startedAt: 1_000_000,
        },
      })
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(statusMock).toHaveBeenCalledTimes(2)
  })
})
