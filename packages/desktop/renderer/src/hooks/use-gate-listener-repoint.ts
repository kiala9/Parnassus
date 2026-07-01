import { useEffect, useRef } from 'react'
import type { RunIndexEntry } from '@muses/writing-contracts'
import type { LiveRun } from '../../../shared/ipc-contract'
import { resolveRunReviewEntry } from '../utils/resolve-run-review-entry'

export interface GateRepointCallbacks {
  /** Reveal the run-review surface (RightSidebar / ReviewBoard run-tab). */
  onReveal: () => void
  /** No chapter resolved → open the console status view so the user still lands somewhere. */
  onFallback: () => void
}

// Ship 3 §3c — the chapter-run drawer is retired, but the Agents-Kanban
// unblock/retry path (live-runs-handlers → RunsKanbanPage) still fires
// parnassus:open-revise-gate / open-continuity-gate with detail:{runId} ONLY
// (no chapter). Repoint those listeners: resolve the run's chapter+bookId
// (runs canonical → liveRuns fallback, via resolveRunReviewEntry) and dispatch
// parnassus:open-run so the gate opens in ReviewBoard. If no chapter resolves
// (e.g. a continuity-audit live run with chapter undefined, not yet indexed),
// do NOT dispatch a partial open-run — use-run-tabs hard-bails on a missing
// chapter and silently drops it (use-run-tabs.tsx:115). Fall back to the console
// status view instead. Removing these listeners would silently break Kanban
// unblock/retry (momo 致命), so we repoint rather than delete.
export function useGateListenerRepoint(
  runs: readonly RunIndexEntry[],
  liveRuns: readonly LiveRun[],
  callbacks: GateRepointCallbacks,
): void {
  // Ref-backed so the window listeners read the latest runs/liveRuns/callbacks
  // without re-subscribing on every runs change (a stale closure would miss
  // runs that arrive after mount).
  const runsRef = useRef(runs)
  const liveRunsRef = useRef(liveRuns)
  const cbRef = useRef(callbacks)
  runsRef.current = runs
  liveRunsRef.current = liveRuns
  cbRef.current = callbacks

  useEffect(() => {
    const onGate = (event: Event) => {
      const runId = (event as CustomEvent<{ runId?: unknown }>).detail?.runId
      if (typeof runId !== 'string') {
        cbRef.current.onFallback()
        return
      }
      const entry = resolveRunReviewEntry(runId, runsRef.current, liveRunsRef.current)
      if (entry) {
        window.dispatchEvent(new CustomEvent('parnassus:open-run', { detail: entry }))
        cbRef.current.onReveal()
      } else {
        console.warn(`[gate-repoint] no chapter resolved for run ${runId}; opening console status`)
        cbRef.current.onFallback()
      }
    }
    window.addEventListener('parnassus:open-revise-gate', onGate)
    window.addEventListener('parnassus:open-continuity-gate', onGate)
    return () => {
      window.removeEventListener('parnassus:open-revise-gate', onGate)
      window.removeEventListener('parnassus:open-continuity-gate', onGate)
    }
  }, [])
}
