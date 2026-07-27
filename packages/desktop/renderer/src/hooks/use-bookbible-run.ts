import { useEffect, useRef, useState } from 'react'
import { agentOutputContract } from '@muses/writing-contracts'
import type { ActiveRunKind, PipelineStatus } from '../../../shared/ipc-contract'

/** Matches Architect `outputIdleMs` in agent-output-contract (streaming quiet ceiling). */
export const ARCHITECT_OUTPUT_IDLE_MS =
  agentOutputContract('architect').outputIdleMs ?? 300_000

export interface BookBibleRunState {
  kind: 'bookbible-bootstrap' | 'bookbible-retry' | 'bookbible-reaudit'
  status: 'running' | 'completed' | 'aborted' | 'errored'
  runId: string
  startedAt: number
  lastOutputAt: number
  durationMs: number
  /** Quiet countdown remaining; relevant while stage === 'architect'. */
  quietRemainingMs: number
  bookId: string
  draftIndex: number | null
  stage: 'architect' | 'reviewer' | null
  logTail: string[]
  error: { message: string; phase: string } | null
}

const LOG_TAIL_LIMIT = 20

function isBookBibleKind(k: ActiveRunKind | undefined): k is BookBibleRunState['kind'] {
  return k === 'bookbible-bootstrap' || k === 'bookbible-retry' || k === 'bookbible-reaudit'
}

function quietRemainingMs(lastOutputAt: number, now: number): number {
  return Math.max(0, ARCHITECT_OUTPUT_IDLE_MS - (now - lastOutputAt))
}

function runningStateFromStatus(s: PipelineStatus): BookBibleRunState | null {
  if (!isBookBibleKind(s.kind) || !s.bookId || !s.runId || s.startedAt === undefined) {
    return null
  }
  const now = Date.now()
  const lastOutputAt = s.lastOutputAt ?? s.startedAt
  const initialStage = s.kind === 'bookbible-reaudit' ? 'reviewer' : 'architect'
  return {
    kind: s.kind,
    status: 'running',
    runId: s.runId,
    startedAt: s.startedAt,
    lastOutputAt,
    durationMs: Math.max(0, now - s.startedAt),
    quietRemainingMs: quietRemainingMs(lastOutputAt, now),
    bookId: s.bookId,
    draftIndex: null,
    stage: initialStage,
    logTail: [],
    error: null,
  }
}

export function useBookBibleRun(): BookBibleRunState | null {
  const [state, setState] = useState<BookBibleRunState | null>(null)
  const tickRef = useRef<number | null>(null)
  const stateRef = useRef<BookBibleRunState | null>(null)

  useEffect(() => {
    stateRef.current = state
  }, [state])

  useEffect(() => {
    let cancelled = false
    /** One status() re-acquisition per runId — never a per-delta storm. */
    let lastAcquireAttemptRunId: string | null = null
    /** True while a status() fetch is in flight. */
    let refreshInFlight = false
    /** Acquire that arrived mid-fetch — drains to exactly one follow-up fetch. */
    let pendingAcquireRunId: string | null = null

    const refreshFromStatus = async () => {
      if (refreshInFlight) return
      refreshInFlight = true
      try {
        const s: PipelineStatus | undefined = await window.muses?.pipeline.status()
        if (cancelled || !s) return
        const next = runningStateFromStatus(s)
        if (next === null) {
          setState(null)
          return
        }
        setState((prev) => {
          if (
            prev !== null
            && prev.runId === next.runId
            && prev.kind === next.kind
            && prev.bookId === next.bookId
          ) {
            // Keep stage / log / local lastOutputAt; refresh timestamps from status.
            return {
              ...prev,
              startedAt: next.startedAt,
              lastOutputAt: Math.max(prev.lastOutputAt, next.lastOutputAt),
              durationMs: next.durationMs,
              quietRemainingMs: quietRemainingMs(
                Math.max(prev.lastOutputAt, next.lastOutputAt),
                Date.now(),
              ),
            }
          }
          return next
        })
      } catch {
        // ignore
      } finally {
        refreshInFlight = false
        // An acquire raced this fetch — its snapshot may predate the run
        // registration. Drain exactly one follow-up fetch for the queued
        // runId instead of dropping the acquisition (and the runId's dedup
        // key with it).
        if (pendingAcquireRunId !== null && !cancelled) {
          pendingAcquireRunId = null
          void refreshFromStatus()
        }
      }
    }

    /** One status() re-acquisition per runId — shared by every start signal. */
    const acquire = (runId: string) => {
      if (lastAcquireAttemptRunId === runId) return
      lastAcquireAttemptRunId = runId
      if (refreshInFlight) {
        pendingAcquireRunId = runId
        return
      }
      void refreshFromStatus()
    }

    void refreshFromStatus()

    const offPhase = window.muses?.events.onPipelinePhase(() => {
      void refreshFromStatus()
    })
    // Earliest universal BookBible-start signal: main upserts the live-run
    // card immediately after activeRun install — fresh cycles, resume, and
    // reaudit alike, before any output or draft lifecycle event.
    const offLiveRuns = window.muses?.liveRuns?.onChanged?.((payload) => {
      if (payload.kind !== 'upsert') return
      const run = payload.run
      if (run.type !== 'bookbible' || run.status !== 'running') return
      if (stateRef.current !== null) return
      acquire(run.id)
    })
    const offEnded = window.muses?.events.onRunEnded((p) => {
      setState((prev) => {
        if (prev === null) return null
        if (p.runId && p.runId !== prev.runId) return prev
        if (!isBookBibleKind(p.kind as ActiveRunKind)) return prev
        return null
      })
    })
    const offCreated = window.muses?.events.onBookBibleDraftCreated((p) => {
      if (stateRef.current === null) {
        // Optional secondary trigger: fresh cycles broadcast draft-created at
        // run start (placeholder write) with activeRun already registered.
        // The live-runs upsert above covers this path earlier and every
        // path universally; resume/reaudit rely on the stream fallback.
        void refreshFromStatus()
        return
      }
      // draft-created is emitted at Architect run start (generating placeholder)
      // and on stall refresh — NOT when foundation review begins. Only bind
      // draftIndex; keep stage from status/kind (architect for bootstrap/retry).
      // Do not invent a reviewer transition here: draft-audited has no runId and
      // fires after await invokeFoundationReviewer (not at reviewer start).
      setState((prev) => {
        if (prev === null || prev.bookId !== p.bookId) return prev
        if (prev.draftIndex === p.index) return prev
        return { ...prev, draftIndex: p.index }
      })
    })
    const offAudited = window.muses?.events.onBookBibleDraftAudited(() => {
      // No stage mutation: event has no runId and means audit finished, not
      // "reviewer phase started". Stage stays until event:run-ended clears state
      // (reaudit still starts as stage='reviewer' via runningStateFromStatus).
    })
    const offError = window.muses?.events.onRunError((p) => {
      setState((prev) => {
        if (prev === null) return prev
        if (p.runId !== prev.runId) return prev
        return {
          ...prev,
          status: 'errored',
          error: { message: p.message, phase: p.phase },
        }
      })
    })
    const offRunStage = window.muses?.events.onBookBibleRunStage((p) => {
      // The only signal that foundation review has begun: draft-created fires at
      // architect start and draft-audited only after review ends. Without it the
      // Architect quiet ring keeps showing (and draining) through the whole
      // review phase.
      setState((prev) => {
        if (prev === null || prev.status !== 'running') return prev
        if (p.runId !== prev.runId) return prev
        return { ...prev, stage: 'reviewer' }
      })
    })
    const offStream = window.muses?.events.onPipelineStream((p) => {
      if (p.delta.length === 0) return
      if (p.kind !== 'text' && p.kind !== 'thinking') return
      if (stateRef.current === null) {
        // Stream-delta fallback: resume/reaudit emit no draft-created, and
        // this also covers any live-runs event the bridge might miss.
        acquire(p.runId)
        return
      }
      const now = Date.now()
      setState((prev) => {
        if (prev === null || prev.status !== 'running') return prev
        if (p.runId !== prev.runId) return prev
        const lastOutputAt = now
        return {
          ...prev,
          lastOutputAt,
          quietRemainingMs: quietRemainingMs(lastOutputAt, now),
          logTail: [...prev.logTail, p.delta].slice(-LOG_TAIL_LIMIT),
        }
      })
    })

    tickRef.current = window.setInterval(() => {
      setState((prev) => {
        if (prev === null || prev.status !== 'running') return prev
        const now = Date.now()
        return {
          ...prev,
          durationMs: Math.max(0, now - prev.startedAt),
          quietRemainingMs: quietRemainingMs(prev.lastOutputAt, now),
        }
      })
    }, 1000) as unknown as number

    return () => {
      cancelled = true
      offPhase?.()
      offLiveRuns?.()
      offEnded?.()
      offCreated?.()
      offAudited?.()
      offError?.()
      offRunStage?.()
      offStream?.()
      if (tickRef.current !== null) window.clearInterval(tickRef.current)
    }
  }, [])

  return state
}
