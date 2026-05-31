// @vitest-environment jsdom
// use-run-tabs.test.tsx
import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useRunTabs } from './use-run-tabs.js'
import type { RunIndexEntry } from '@muses/writing-contracts'

const rA: RunIndexEntry = { runId: 'rA', chapter: 11, startedAt: 1000, status: 'completed' }
const rB: RunIndexEntry = { runId: 'rB', chapter: 12, startedAt: 2000, status: 'running' }

describe('useRunTabs', () => {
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
})
