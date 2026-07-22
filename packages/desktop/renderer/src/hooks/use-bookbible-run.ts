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

    const refreshFromStatus = async () => {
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
      }
    }

    void refreshFromStatus()

    const offPhase = window.muses?.events.onPipelinePhase(() => {
      void refreshFromStatus()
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
        // Earliest BookBible-start signal: fresh cycles broadcast
        // draft-created at run start (placeholder write) with activeRun
        // already registered, so status() answers with full timestamps
        // immediately — no waiting for the first output delta. Resume and
        // reaudit emit no such event; the stream-delta acquisition below
        // remains the fallback there.
        void refreshFromStatus()
        return
      }
      setState((prev) => {
        if (prev === null || prev.bookId !== p.bookId) return prev
        return { ...prev, draftIndex: p.index, stage: 'reviewer' }
      })
    })
    const offAudited = window.muses?.events.onBookBibleDraftAudited(() => {
      // audit landed; stage stays 'reviewer' until run-ended fires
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
    const offStream = window.muses?.events.onPipelineStream((p) => {
      if (p.delta.length === 0) return
      if (p.kind !== 'text' && p.kind !== 'thinking') return
      if (stateRef.current === null) {
        // Late-starting run: bookbible runs never emit event:pipeline-phase,
        // so a run that begins after mount leaves no signal but its stream
        // deltas. Re-acquire once per runId through the canonical status()
        // contract — same timestamps source, no second timer.
        if (lastAcquireAttemptRunId !== p.runId) {
          lastAcquireAttemptRunId = p.runId
          void refreshFromStatus()
        }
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
      offEnded?.()
      offCreated?.()
      offAudited?.()
      offError?.()
      offStream?.()
      if (tickRef.current !== null) window.clearInterval(tickRef.current)
    }
  }, [])

  return state
}
