// @vitest-environment jsdom
// use-runs.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useRuns } from './use-runs.js'
import type { RunIndexEntry } from '@muses/writing-contracts'

const runs: RunIndexEntry[] = [
  { runId: 'rA', bookId: 'book-1', chapter: 11, startedAt: 1000, status: 'completed' },
  { runId: 'rB', bookId: 'book-1', chapter: 12, startedAt: 2000, status: 'completed' },
]
let endedCb: ((p: { runId: string; kind: string; terminated: string }) => void) | null = null
let purgedCb: ((p: { runId: string; chapter: number; purgedRefs: number }) => void) | null = null

beforeEach(() => {
  endedCb = null
  purgedCb = null
  ;(window as unknown as { muses: unknown }).muses = {
    runs: { list: vi.fn().mockResolvedValue(runs) },
    events: {
      onRunEnded: (cb: typeof endedCb) => { endedCb = cb; return () => {} },
      onRunPurged: (cb: typeof purgedCb) => { purgedCb = cb; return () => {} },
    },
  } as never
})

describe('useRuns', () => {
  it('loads runs on mount, newest-first', async () => {
    const { result } = renderHook(() => useRuns())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.runs.map((r) => r.runId)).toEqual(['rB', 'rA'])
  })

  it('refreshes when onRunEnded fires', async () => {
    const { result } = renderHook(() => useRuns())
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { endedCb?.({ runId: 'rC', kind: 'chapter', terminated: 'completed' }) })
    await waitFor(() => expect(
      (window.muses!.runs.list as unknown as { mock: { calls: unknown[] } }).mock.calls.length,
    ).toBeGreaterThanOrEqual(2))
  })

  it('refreshes when onRunPurged fires', async () => {
    const { result } = renderHook(() => useRuns())
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { purgedCb?.({ runId: 'rB', chapter: 12, purgedRefs: 1 }) })
    await waitFor(() => expect(
      (window.muses!.runs.list as unknown as { mock: { calls: unknown[] } }).mock.calls.length,
    ).toBeGreaterThanOrEqual(2))
  })
})
