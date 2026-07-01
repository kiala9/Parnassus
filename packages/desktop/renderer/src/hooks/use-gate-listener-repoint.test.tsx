// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { useGateListenerRepoint } from './use-gate-listener-repoint'
import type { LiveRun } from '../../../shared/ipc-contract'
import type { RunIndexEntry } from '@muses/writing-contracts'

// Ship 3 §3c: the Agents-Kanban unblock/retry path dispatches
// parnassus:open-revise-gate / open-continuity-gate with detail:{runId} ONLY
// (no chapter). The retired drawer listener is repointed to resolve the run's
// chapter (runs canonical → liveRuns fallback) and dispatch parnassus:open-run
// so the gate opens in ReviewBoard; when no chapter resolves, it must NOT
// dispatch a partial open-run (use-run-tabs hard-bails on missing chapter) —
// it falls back to the console status view instead.

function Host(props: {
  runs: readonly RunIndexEntry[]
  liveRuns: readonly LiveRun[]
  onReveal: () => void
  onFallback: () => void
}) {
  useGateListenerRepoint(props.runs, props.liveRuns, {
    onReveal: props.onReveal,
    onFallback: props.onFallback,
  })
  return null
}

afterEach(() => cleanup())

describe('useGateListenerRepoint', () => {
  it('repoints open-revise-gate → open-run when the run resolves (blocked→staged)', () => {
    const spy = vi.fn()
    window.addEventListener('parnassus:open-run', spy)
    const onReveal = vi.fn()
    const live = [
      { id: 'r1', type: 'revise', bookId: 'b1', chapter: 3, startedAt: 10, status: 'blocked' },
    ] as LiveRun[]

    render(<Host runs={[]} liveRuns={live} onReveal={onReveal} onFallback={vi.fn()} />)
    window.dispatchEvent(new CustomEvent('parnassus:open-revise-gate', { detail: { runId: 'r1' } }))

    expect(spy).toHaveBeenCalledTimes(1)
    expect((spy.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({
      runId: 'r1',
      chapter: 3,
      status: 'staged',
    })
    expect(onReveal).toHaveBeenCalledTimes(1)
    window.removeEventListener('parnassus:open-run', spy)
  })

  it('falls back to console (no open-run) for a continuity-audit with no chapter', () => {
    const spy = vi.fn()
    window.addEventListener('parnassus:open-run', spy)
    const onFallback = vi.fn()
    const live = [
      { id: 'r2', type: 'continuity-audit', bookId: 'b1', startedAt: 11, status: 'blocked' },
    ] as LiveRun[]

    render(<Host runs={[]} liveRuns={live} onReveal={vi.fn()} onFallback={onFallback} />)
    window.dispatchEvent(new CustomEvent('parnassus:open-continuity-gate', { detail: { runId: 'r2' } }))

    expect(spy).not.toHaveBeenCalled()
    expect(onFallback).toHaveBeenCalledTimes(1)
    window.removeEventListener('parnassus:open-run', spy)
  })

  it('reads the latest runs/liveRuns without re-subscribing (ref-backed)', () => {
    const spy = vi.fn()
    window.addEventListener('parnassus:open-run', spy)
    const idx = [
      { runId: 'r9', bookId: 'b1', chapter: 12, startedAt: 5, status: 'completed' },
    ] as RunIndexEntry[]

    const { rerender } = render(<Host runs={[]} liveRuns={[]} onReveal={vi.fn()} onFallback={vi.fn()} />)
    // runs arrive AFTER mount — a stale closure would miss them.
    rerender(<Host runs={idx} liveRuns={[]} onReveal={vi.fn()} onFallback={vi.fn()} />)
    window.dispatchEvent(new CustomEvent('parnassus:open-revise-gate', { detail: { runId: 'r9' } }))

    expect(spy).toHaveBeenCalledTimes(1)
    expect((spy.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ runId: 'r9', chapter: 12 })
    window.removeEventListener('parnassus:open-run', spy)
  })

  it('repoints open-continuity-gate → open-run for a continuity-audit run WITH a chapter (Kanban retry)', () => {
    const spy = vi.fn()
    window.addEventListener('parnassus:open-run', spy)
    const live = [
      { id: 'r3', type: 'continuity-audit', bookId: 'b1', chapter: 8, startedAt: 12, status: 'blocked' },
    ] as LiveRun[]

    render(<Host runs={[]} liveRuns={live} onReveal={vi.fn()} onFallback={vi.fn()} />)
    window.dispatchEvent(new CustomEvent('parnassus:open-continuity-gate', { detail: { runId: 'r3' } }))

    expect(spy).toHaveBeenCalledTimes(1)
    expect((spy.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ runId: 'r3', chapter: 8, status: 'staged' })
    window.removeEventListener('parnassus:open-run', spy)
  })
})
