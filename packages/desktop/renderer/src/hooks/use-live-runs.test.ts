// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useLiveRuns } from './use-live-runs'
import type { LiveRun, LiveRunCommand, LiveRunCommandResult } from '../../../shared/ipc-contract'

let liveRunsChangedCb: ((payload: any) => void) | null = null
let runEndedCb: (() => void) | null = null
let outlinerFailedCb: (() => void) | null = null

function installMocks(initialRuns: LiveRun[], initialVersion = 1) {
  const list = vi.fn().mockResolvedValue({ snapshotVersion: initialVersion, runs: initialRuns })
  const command = vi.fn().mockResolvedValue({ kind: 'done' } as LiveRunCommandResult)
  const onChanged = vi.fn().mockImplementation((cb: (payload: any) => void) => {
    liveRunsChangedCb = cb
    return () => { liveRunsChangedCb = null }
  })
  const onRunEnded = vi.fn().mockImplementation((cb: () => void) => {
    runEndedCb = cb
    return () => { runEndedCb = null }
  })
  const onOutlinerFailed = vi.fn().mockImplementation((cb: () => void) => {
    outlinerFailedCb = cb
    return () => { outlinerFailedCb = null }
  })

  ;(window as unknown as { muses: unknown }).muses = {
    liveRuns: {
      list,
      command,
      onChanged,
    },
    events: {
      onRunEnded,
    },
    outline: {
      onOutlinerFailed,
    },
  } as never

  return { list, command, onChanged, onRunEnded, onOutlinerFailed }
}

afterEach(() => {
  delete (window as unknown as { muses?: unknown }).muses
  liveRunsChangedCb = null
  runEndedCb = null
  outlinerFailedCb = null
})

const mockRun = (id: string, status: 'running' | 'blocked' | 'done' | 'failed' = 'running'): LiveRun => ({
  type: 'chapter-write',
  bookId: 'book-1',
  chapter: 1,
  id,
  status,
  startedAt: 1000,
})

describe('useLiveRuns', () => {
  it('loads runs and snapshotVersion on mount', async () => {
    const runs = [mockRun('run-1')]
    const mocks = installMocks(runs, 42)
    const { result, unmount } = renderHook(() => useLiveRuns())

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.runs).toEqual(runs)
    expect(result.current.snapshotVersion).toBe(42)
    expect(mocks.list).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('updates state incrementally on upsert with sequential version', async () => {
    const runs = [mockRun('run-1')]
    const mocks = installMocks(runs, 42)
    const { result, unmount } = renderHook(() => useLiveRuns())

    await waitFor(() => expect(result.current.loading).toBe(false))

    const newRun = mockRun('run-2')
    act(() => {
      liveRunsChangedCb?.({
        version: 43,
        kind: 'upsert',
        run: newRun,
      })
    })

    expect(result.current.runs).toEqual([runs[0], newRun])
    expect(result.current.snapshotVersion).toBe(43)
    expect(mocks.list).toHaveBeenCalledTimes(1) // No full refresh
    unmount()
  })

  it('updates state incrementally on remove with sequential version', async () => {
    const runs = [mockRun('run-1'), mockRun('run-2')]
    const mocks = installMocks(runs, 42)
    const { result, unmount } = renderHook(() => useLiveRuns())

    await waitFor(() => expect(result.current.loading).toBe(false))

    act(() => {
      liveRunsChangedCb?.({
        version: 43,
        kind: 'remove',
        id: 'run-1',
      })
    })

    expect(result.current.runs).toEqual([runs[1]])
    expect(result.current.snapshotVersion).toBe(43)
    expect(mocks.list).toHaveBeenCalledTimes(1) // No full refresh
    unmount()
  })

  it('triggers a full refresh on version gap', async () => {
    const runs = [mockRun('run-1')]
    const mocks = installMocks(runs, 42)
    const { result, unmount } = renderHook(() => useLiveRuns())

    await waitFor(() => expect(result.current.loading).toBe(false))

    // Set next mock value for refresh
    const refreshedRuns = [mockRun('run-1'), mockRun('run-2'), mockRun('run-3')]
    mocks.list.mockResolvedValue({ snapshotVersion: 45, runs: refreshedRuns })

    act(() => {
      // Received version 44 (which is sequential 42 + 2 or whatever, gap is when version is not currentVersion + 1)
      liveRunsChangedCb?.({
        version: 44,
        kind: 'upsert',
        run: mockRun('run-2'),
      })
    })

    await waitFor(() => expect(result.current.runs).toEqual(refreshedRuns))
    expect(result.current.snapshotVersion).toBe(45)
    expect(mocks.list).toHaveBeenCalledTimes(2) // 1 initial + 1 refresh
    unmount()
  })

  it('triggers a full refresh on window focus', async () => {
    const runs = [mockRun('run-1')]
    const mocks = installMocks(runs, 42)
    const { result, unmount } = renderHook(() => useLiveRuns())

    await waitFor(() => expect(result.current.loading).toBe(false))
    mocks.list.mockClear()

    const refreshedRuns = [mockRun('run-1', 'done')]
    mocks.list.mockResolvedValue({ snapshotVersion: 43, runs: refreshedRuns })

    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => expect(result.current.runs).toEqual(refreshedRuns))
    expect(mocks.list).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('triggers a full refresh on terminal events (run-ended, outliner-failed)', async () => {
    const runs = [mockRun('run-1')]
    const mocks = installMocks(runs, 42)
    const { result, unmount } = renderHook(() => useLiveRuns())

    await waitFor(() => expect(result.current.loading).toBe(false))
    mocks.list.mockClear()

    // Test onRunEnded
    mocks.list.mockResolvedValue({ snapshotVersion: 43, runs: [] })
    act(() => {
      runEndedCb?.()
    })
    await waitFor(() => expect(result.current.runs).toEqual([]))
    expect(mocks.list).toHaveBeenCalledTimes(1)

    mocks.list.mockClear()

    // Test onOutlinerFailed
    mocks.list.mockResolvedValue({ snapshotVersion: 44, runs: [mockRun('run-2')] })
    act(() => {
      outlinerFailedCb?.()
    })
    await waitFor(() => expect(result.current.runs).toEqual([mockRun('run-2')]))
    expect(mocks.list).toHaveBeenCalledTimes(1)
    unmount()
  })
})
