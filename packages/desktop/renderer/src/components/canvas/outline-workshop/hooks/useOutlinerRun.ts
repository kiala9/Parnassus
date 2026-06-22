import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProposalMode } from '@muses/writing-contracts'

export interface UseOutlinerRunResult {
  readonly isRunning: boolean
  readonly runId: string | null
  readonly error: string | null
  readonly startRun: (mode: ProposalMode, context: unknown) => void
  readonly cancelRun: () => void
  readonly clearError: () => void
}

// Guardrail #14: one run per bookId. startRun refuses to fire while a
// run is already in flight for this hook instance so a double-click on
// an AI trigger can't spawn a second Outliner run against the same
// book. The IPC layer also enforces this, but the renderer-side guard
// gives immediate UI feedback. A synchronous in-flight sentinel
// (PENDING_SENTINEL) closes the pre-resolve race window where a double
// click would pass the guard because runIdRef hadn't been set yet.
const CANCEL_REASON = 'cancelled'
const PENDING_SENTINEL = '__pending__'

export function useOutlinerRun(bookId: string, docVersion: number): UseOutlinerRunResult {
  const [isRunning, setIsRunning] = useState(false)
  const [runId, setRunId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Refs hold the latest values for use inside stable event listeners
  // (which capture closures once on mount). Without these, the
  // onOutlinerComplete / onOutlinerFailed handlers would see a stale
  // runId and ignore the very run they're meant to terminate.
  // runIdRef holds either null, PENDING_SENTINEL (IPC in flight, runId
  // not yet known), or the real runId string.
  const runIdRef = useRef<string | null>(null)
  const bookIdRef = useRef(bookId)
  bookIdRef.current = bookId

  // H2: bookId switch reset. Without key={bookId} remount (provider doesn't
  // remount), a stale runId from book A would match book A's completion event
  // even after bookId flipped to B. Clear run state synchronously on bookId
  // change so the hook is idle for the new book. The in-flight run on book A
  // is orphaned (its completion/failure event will be filtered by the new
  // bookIdRef and dropped) — acceptable: the user left the book.
  const prevBookIdRef = useRef(bookId)
  useEffect(() => {
    if (prevBookIdRef.current !== bookId) {
      prevBookIdRef.current = bookId
      runIdRef.current = null
      setRunId(null)
      setIsRunning(false)
      setError(null)
    }
  }, [bookId])

  const startRun = useCallback(
    (mode: ProposalMode, context: unknown) => {
      // Guardrail #14 — refuse to start a second run while one is in
      // flight OR being started. PENDING_SENTINEL covers the window
      // between the IPC call and its resolve, so a synchronous double
      // click can't slip through (tuna R-race fix).
      if (runIdRef.current != null) return
      const currentBookId = bookIdRef.current
      // Set the sentinel synchronously BEFORE the IPC call so the
      // guard above blocks any re-entrant startRun in the same tick.
      runIdRef.current = PENDING_SENTINEL
      setIsRunning(true)
      setError(null)
      void window.muses?.outline
        .runOutliner({
          bookId: currentBookId,
          mode,
          context,
          baseDocumentVersion: docVersion,
        })
        .then(
          (res) => {
            runIdRef.current = res.runId
            setRunId(res.runId)
          },
          (err: unknown) => {
            // IPC rejection before we even got a runId — most likely a
            // capability/config error. Surface it and drop running so
            // the UI can retry. Clearing the sentinel unblocks startRun.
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
    // Can't cancel a run whose ID we don't know yet (pending) or that
    // isn't running. The IPC layer will still emit onOutlinerFailed
    // with reason='cancelled' once the run resolves and is cancelled.
    if (!id || id === PENDING_SENTINEL) return
    void window.muses?.outline.cancelOutliner({ runId: id, bookId: bookIdRef.current })
    // Don't clear running here: the onOutlinerFailed event with
    // reason='cancelled' is the canonical terminator. Clearing early
    // would let the UI flip back to "ready" while the run is still
    // tearing down on the main side. If the event never comes, the
    // runId orphan is harmless (next startRun is blocked only while
    // runIdRef is set; a failed run eventually fires onOutlinerFailed).
  }, [])

  const clearError = useCallback(() => setError(null), [])

  // Subscribe to completion / failure events for the lifetime of the
  // hook. Listeners filter by runId so a stale event from a previous
  // run (or a different book) can't flip this hook's state. During the
  // pending window (runIdRef === PENDING_SENTINEL) no event can match
  // — the main side doesn't know the runId until the IPC resolves, so
  // it can't emit yet — which is correct: there's nothing to match.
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

  return { isRunning, runId, error, startRun, cancelRun, clearError }
}
