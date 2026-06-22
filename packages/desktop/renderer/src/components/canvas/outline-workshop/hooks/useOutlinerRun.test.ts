// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useOutlinerRun } from './useOutlinerRun.js'
import type { ProposalMode } from '@muses/writing-contracts'

type CompleteCb = (e: { runId: string; bookId: string; proposalId: string }) => void
type FailedCb = (e: { runId: string; bookId: string; reason: string }) => void

const mockRunOutliner = vi.fn()
const mockCancelOutliner = vi.fn()
const mockOnOutlinerComplete = vi.fn()
const mockOnOutlinerFailed = vi.fn()

interface Api {
  readonly fireComplete: (e: { runId: string; bookId: string; proposalId: string }) => void
  readonly fireFailed: (e: { runId: string; bookId: string; reason: string }) => void
  readonly completeUnsub: () => void
  readonly failedUnsub: () => void
}

function setup(): Api {
  let completeCb: CompleteCb | null = null
  let failedCb: FailedCb | null = null
  const completeUnsub = vi.fn()
  const failedUnsub = vi.fn()

  mockOnOutlinerComplete.mockImplementation((cb: CompleteCb) => {
    completeCb = cb
    return completeUnsub
  })
  mockOnOutlinerFailed.mockImplementation((cb: FailedCb) => {
    failedCb = cb
    return failedUnsub
  })

  Object.defineProperty(window, 'muses', {
    value: {
      outline: {
        runOutliner: mockRunOutliner,
        cancelOutliner: mockCancelOutliner,
        onOutlinerComplete: mockOnOutlinerComplete,
        onOutlinerFailed: mockOnOutlinerFailed,
      },
    },
    writable: true,
    configurable: true,
  })

  return {
    fireComplete: (e) => completeCb?.(e),
    fireFailed: (e) => failedCb?.(e),
    completeUnsub,
    failedUnsub,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockRunOutliner.mockResolvedValue({ runId: 'run-1' })
  mockCancelOutliner.mockResolvedValue(undefined)
})

afterEach(() => {
  delete (window as unknown as { muses?: unknown }).muses
})

describe('useOutlinerRun', () => {
  it('startRun sets running, calls runOutliner IPC, and stores runId', async () => {
    setup()
    const { result } = renderHook(() => useOutlinerRun('b1', 3))
    const mode: ProposalMode = 'cold-start'
    const ctx = { premise: 'x', tone: '热血', genre: '玄幻', targetWords: 200000 }

    act(() => {
      result.current.startRun(mode, ctx)
    })
    // Optimistic running flips before the IPC resolves.
    expect(result.current.isRunning).toBe(true)
    expect(mockRunOutliner).toHaveBeenCalledWith({
      bookId: 'b1',
      mode,
      context: ctx,
      baseDocumentVersion: 3,
    })

    await waitFor(() => {
      expect(result.current.runId).toBe('run-1')
    })
    expect(result.current.isRunning).toBe(true)
    expect(result.current.error).toBeNull()
  })

  it('cancelRun calls cancelOutliner with current runId and bookId', async () => {
    setup()
    const { result } = renderHook(() => useOutlinerRun('b1', 0))
    act(() => {
      result.current.startRun('volume-expand', { volumeId: 'v1' })
    })
    await waitFor(() => expect(result.current.runId).toBe('run-1'))

    act(() => {
      result.current.cancelRun()
    })
    expect(mockCancelOutliner).toHaveBeenCalledWith({ runId: 'run-1', bookId: 'b1' })
    // Running stays true until the failed/cancelled event arrives —
    // cancelRun does not optimistically clear (see hook comment).
    expect(result.current.isRunning).toBe(true)
  })

  it('onOutlinerComplete clears running and error', async () => {
    const api = setup()
    const { result } = renderHook(() => useOutlinerRun('b1', 0))
    act(() => {
      result.current.startRun('single-chapter', { nodeId: 'n1' })
    })
    await waitFor(() => expect(result.current.runId).toBe('run-1'))

    act(() => {
      api.fireComplete({ runId: 'run-1', bookId: 'b1', proposalId: 'p1' })
    })
    expect(result.current.isRunning).toBe(false)
    expect(result.current.runId).toBeNull()
    expect(result.current.error).toBeNull()
  })

  it('onOutlinerFailed sets error for a real failure reason', async () => {
    const api = setup()
    const { result } = renderHook(() => useOutlinerRun('b1', 0))
    act(() => {
      result.current.startRun('restructure', { selectedNodeIds: [] })
    })
    await waitFor(() => expect(result.current.runId).toBe('run-1'))

    act(() => {
      api.fireFailed({ runId: 'run-1', bookId: 'b1', reason: 'model timeout' })
    })
    expect(result.current.isRunning).toBe(false)
    expect(result.current.runId).toBeNull()
    expect(result.current.error).toBe('model timeout')
  })

  it('onOutlinerFailed with reason="cancelled" clears running without setting error', async () => {
    const api = setup()
    const { result } = renderHook(() => useOutlinerRun('b1', 0))
    act(() => {
      result.current.startRun('cold-start', { premise: 'x' })
    })
    await waitFor(() => expect(result.current.runId).toBe('run-1'))

    act(() => {
      result.current.cancelRun()
    })
    act(() => {
      api.fireFailed({ runId: 'run-1', bookId: 'b1', reason: 'cancelled' })
    })
    expect(result.current.isRunning).toBe(false)
    expect(result.current.runId).toBeNull()
    // Cancel is an expected termination — no error toast.
    expect(result.current.error).toBeNull()
  })

  it('ignores complete/failed events for a different runId', async () => {
    const api = setup()
    const { result } = renderHook(() => useOutlinerRun('b1', 0))
    act(() => {
      result.current.startRun('cold-start', { premise: 'x' })
    })
    await waitFor(() => expect(result.current.runId).toBe('run-1'))

    act(() => {
      api.fireComplete({ runId: 'other-run', bookId: 'b1', proposalId: 'pOther' })
    })
    expect(result.current.isRunning).toBe(true)
    expect(result.current.runId).toBe('run-1')
  })

  it('startRun is a no-op while a run is already in flight (guardrail #14)', async () => {
    setup()
    const { result } = renderHook(() => useOutlinerRun('b1', 0))
    act(() => {
      result.current.startRun('cold-start', { premise: 'x' })
    })
    await waitFor(() => expect(result.current.runId).toBe('run-1'))
    const callsBefore = mockRunOutliner.mock.calls.length

    act(() => {
      result.current.startRun('volume-expand', { volumeId: 'v1' })
    })
    expect(mockRunOutliner.mock.calls.length).toBe(callsBefore)
  })

  it('synchronous double startRun (pre-resolve race) fires IPC only once (tuna R-race)', async () => {
    setup()
    const { result } = renderHook(() => useOutlinerRun('b1', 0))
    // Two startRun calls in the same synchronous tick — the IPC
    // (mockResolvedValue) hasn't resolved yet, so runIdRef is still
    // PENDING_SENTINEL when the second call hits the guard. Without the
    // sentinel fix, both would pass the null check and fire twice.
    act(() => {
      result.current.startRun('cold-start', { premise: 'x' })
      result.current.startRun('volume-expand', { volumeId: 'v1' })
    })
    expect(mockRunOutliner).toHaveBeenCalledTimes(1)
    // First call wins; second was blocked by the pending sentinel.
    expect(mockRunOutliner.mock.calls[0]?.[0]).toMatchObject({ mode: 'cold-start' })

    // After resolve, runId is set and a third startRun is still blocked.
    await waitFor(() => expect(result.current.runId).toBe('run-1'))
    act(() => {
      result.current.startRun('restructure', { selectedNodeIds: [] })
    })
    expect(mockRunOutliner).toHaveBeenCalledTimes(1)
  })

  it('unsubscribes complete/failed listeners on unmount', async () => {
    const api = setup()
    const { unmount } = renderHook(() => useOutlinerRun('b1', 0))
    // Flush the subscription effect so the mocks have recorded the
    // unsub return values we passed in setup().
    await waitFor(() => expect(mockOnOutlinerComplete).toHaveBeenCalled())
    unmount()
    expect(api.completeUnsub).toHaveBeenCalled()
    expect(api.failedUnsub).toHaveBeenCalled()
  })

  // H2: when the hook is used inside a provider that doesn't remount on
  // bookId change (no key={bookId}), a stale runId from book A would match
  // book A's completion event even after bookId flipped to B. Clear run state
  // synchronously on bookId change so the hook is idle for the new book.
  describe('bookId switch reset', () => {
    it('switching bookId clears isRunning/runId (no key remount in provider)', async () => {
      setup()
      const { result, rerender } = renderHook(
        ({ bookId }: { bookId: string }) => useOutlinerRun(bookId, 0),
        { initialProps: { bookId: 'b1' } },
      )
      act(() => {
        result.current.startRun('cold-start', { premise: 'x' })
      })
      // Wait for the IPC to resolve so runId is set
      await waitFor(() => expect(result.current.isRunning).toBe(true))
      // Rerender with bookId='b2' (simulate provider bookId switch without
      // remount)
      rerender({ bookId: 'b2' })
      expect(result.current.isRunning).toBe(false)
      expect(result.current.runId).toBe(null)
    })
  })
})
