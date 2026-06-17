import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProposalMode } from '@muses/writing-contracts'

export interface UseOutlinerRunResult {
  readonly isRunning: boolean
  readonly runId: string | null
  readonly error: string | null
  readonly startRun: (mode: ProposalMode, context: unknown) => void
  readonly cancelRun: () => void
}

// Guardrail #14: one run per bookId. startRun refuses to fire while a
// run is already in flight for this hook instance so a double-click on
// an AI trigger can't spawn a second Outliner run against the same
// book. The IPC layer also enforces this, but the renderer-side guard
// gives immediate UI feedback (no race window).
const CANCEL_REASON = 'cancelled'

export function useOutlinerRun(bookId: string, docVersion: number): UseOutlinerRunResult {
  const [isRunning, setIsRunning] = useState(false)
  const [runId, setRunId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Refs hold the latest values for use inside stable event listeners
  // (which capture closures once on mount). Without these, the
  // onOutlinerComplete / onOutlinerFailed handlers would see a stale
  // runId and ignore the very run they're meant to terminate.
  const runIdRef = useRef<string | null>(null)
  const bookIdRef = useRef(bookId)
  bookIdRef.current = bookId

  const startRun = useCallback(
    (mode: ProposalMode, context: unknown) => {
      // Guardrail #14 — refuse to start a second run while one is in
      // flight. The IPC layer enforces this too, but checking here
      // avoids a pointless round-trip and keeps isRunning truthful.
      if (runIdRef.current != null) return
      const currentBookId = bookIdRef.current
      // Optimistic: flip running immediately so AI buttons disable
      // before the IPC resolves with the runId. The runId itself is
      // filled in on resolve; events use the ref, not state, so the
      // gap between "running" and "runId known" is safe.
      setIsRunning(true)
      setError(null)
      void window.muses?.outline
        .runOutliner({
          bookId: currentBookId,
          mode,
          context,
          expectedVersion: docVersion,
        })
        .then(
          (res) => {
            runIdRef.current = res.runId
            setRunId(res.runId)
          },
          (err: unknown) => {
            // IPC rejection before we even got a runId — most likely a
            // capability/config error. Surface it and drop running so
            // the UI can retry.
            runIdRef.current = null
            setRunId(null)
            setIsRunning(false)
            setError(err instanceof Error ? err.message : String(err))
          },
        )
    },
    [docVersion],
  )

  const cancelRun = useCallback(() => {
    const id = runIdRef.current
    if (!id) return
    void window.muses?.outline.cancelOutliner({ runId: id, bookId: bookIdRef.current })
    // Don't clear running here: the onOutlinerFailed event with
    // reason='cancelled' is the canonical terminator. Clearing early
    // would let the UI flip back to "ready" while the run is still
    // tearing down on the main side. If the event never comes, the
    // runId orphan is harmless (next startRun is blocked only while
    // runIdRef is set; a failed run eventually fires onOutlinerFailed).
  }, [])

  // Subscribe to completion / failure events for the lifetime of the
  // hook. Listeners filter by runId so a stale event from a previous
  // run (or a different book) can't flip this hook's state.
  useEffect(() => {
    const outline = window.muses?.outline
    if (!outline?.onOutlinerComplete || !outline?.onOutlinerFailed) return

    const offComplete = outline.onOutlinerComplete((e) => {
      if (e.runId !== runIdRef.current) return
      if (e.bookId !== bookIdRef.current) return
      runIdRef.current = null
      setRunId(null)
      setIsRunning(false)
      setError(null)
    })

    const offFailed = outline.onOutlinerFailed((e) => {
      if (e.runId !== runIdRef.current) return
      if (e.bookId !== bookIdRef.current) return
      runIdRef.current = null
      setRunId(null)
      setIsRunning(false)
      // A cancelled run is an expected termination, not an error —
      // the user asked for it. Surfacing "cancelled" as a toast would
      // be noise (Tuna review N-adjacent: dead/noisy control). Every
      // other reason is a real failure worth showing.
      if (e.reason !== CANCEL_REASON) {
        setError(e.reason)
      } else {
        setError(null)
      }
    })

    return () => {
      offComplete?.()
      offFailed?.()
    }
  }, [])

  return { isRunning, runId, error, startRun, cancelRun }
}
