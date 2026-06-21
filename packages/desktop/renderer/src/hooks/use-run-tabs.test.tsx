// @vitest-environment jsdom
// use-run-tabs.test.tsx
import type { ReactNode } from 'react'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { RunTabsProvider, useRunTabs, useRunTabsContext } from './use-run-tabs.js'
import type { RunIndexEntry } from '@muses/writing-contracts'

const rA: RunIndexEntry = { runId: 'rA', bookId: 'book-1', chapter: 11, startedAt: 1000, status: 'completed' }
const rB: RunIndexEntry = { runId: 'rB', bookId: 'book-1', chapter: 12, startedAt: 2000, status: 'running' }

describe('useRunTabs', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete (window as unknown as { muses?: unknown }).muses
  })

  it('opens a tab and makes it active; no duplicate by runId', () => {
    const { result } = renderHook(() => useRunTabs())
    act(() => { result.current.openRun(rA) })
    act(() => { result.current.openRun(rA) })
    expect(result.current.runTabs).toHaveLength(1)
    expect(result.current.activeRunId).toBe('rA')
  })

  it('close active reselects sibling; close last → null', () => {
    const { result } = renderHook(() => useRunTabs())
    act(() => { result.current.openRun(rA) })
    act(() => { result.current.openRun(rB) })       // active = rB
    act(() => { result.current.closeRun('rB') })    // → fall back to rA
    expect(result.current.activeRunId).toBe('rA')
    act(() => { result.current.closeRun('rA') })
    expect(result.current.runTabs).toHaveLength(0)
    expect(result.current.activeRunId).toBeNull()
  })

  it('marks an open staged tab running when stage retry starts', () => {
    let onRetry: ((event: { runId: string }) => void) | null = null
    ;(window as unknown as {
      muses: {
        events: {
          onStageRetryStarted: (cb: (event: { runId: string }) => void) => () => void
        }
      }
    }).muses = {
      events: {
        onStageRetryStarted: (cb) => {
          onRetry = cb
          return vi.fn()
        },
      },
    }
    const staged: RunIndexEntry = { runId: 'r-staged', bookId: 'book-1', chapter: 12, startedAt: 3000, status: 'staged' }
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RunTabsProvider>{children}</RunTabsProvider>
    )
    const { result } = renderHook(() => useRunTabsContext(), { wrapper })

    act(() => { result.current.openRun(staged) })
    expect(result.current.runTabs[0]?.status).toBe('staged')
    act(() => { onRetry?.({ runId: 'r-staged' }) })

    expect(result.current.runTabs[0]?.status).toBe('running')
  })

  it('parnassus:open-run window event opens a tab (chat card → transcript bridge)', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RunTabsProvider>{children}</RunTabsProvider>
    )
    const { result } = renderHook(() => useRunTabsContext(), { wrapper })
    act(() => {
      window.dispatchEvent(new CustomEvent('parnassus:open-run', { detail: { runId: 'planrun-2-x', chapter: 2 } }))
    })
    expect(result.current.runTabs).toHaveLength(1)
    expect(result.current.runTabs[0]).toMatchObject({ runId: 'planrun-2-x', bookId: 'scratch', chapter: 2, status: 'completed' })
    expect(result.current.activeRunId).toBe('planrun-2-x')
  })

  it('parnassus:open-run preserves staged status for recovered snapshots', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RunTabsProvider>{children}</RunTabsProvider>
    )
    const { result } = renderHook(() => useRunTabsContext(), { wrapper })
    act(() => {
      window.dispatchEvent(new CustomEvent('parnassus:open-run', {
        detail: {
          runId: 'staged-gate-22',
          bookId: 'book-1',
          chapter: 22,
          startedAt: 22000,
          status: 'staged',
        },
      }))
    })
    expect(result.current.runTabs).toHaveLength(1)
    expect(result.current.runTabs[0]).toMatchObject({
      runId: 'staged-gate-22',
      bookId: 'book-1',
      chapter: 22,
      startedAt: 22000,
      status: 'staged',
    })
    expect(result.current.activeRunId).toBe('staged-gate-22')
  })

  it('parnassus:open-run is ignored without runId or chapter', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RunTabsProvider>{children}</RunTabsProvider>
    )
    const { result } = renderHook(() => useRunTabsContext(), { wrapper })
    act(() => {
      window.dispatchEvent(new CustomEvent('parnassus:open-run', { detail: { runId: 'planrun-2-x' } }))
    })
    expect(result.current.runTabs).toHaveLength(0)
  })
})
