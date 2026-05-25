import { useEffect, useRef, useState } from 'react'
import type { ActiveRunKind, PipelineStatus } from '../../../shared/ipc-contract'

export interface BookBibleRunState {
  kind: 'bookbible-bootstrap' | 'bookbible-retry' | 'bookbible-reaudit'
  status: 'running' | 'completed' | 'aborted' | 'errored'
  startedAt: number
  durationMs: number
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

export function useBookBibleRun(): BookBibleRunState | null {
  const [state, setState] = useState<BookBibleRunState | null>(null)
  const tickRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false

    const refreshFromStatus = async () => {
      try {
        const s: PipelineStatus | undefined = await window.muses?.pipeline.status()
        if (cancelled || !s) return
        if (isBookBibleKind(s.kind) && s.bookId) {
          const initialStage = s.kind === 'bookbible-reaudit' ? 'reviewer' : 'architect'
          setState((prev) => {
            if (prev !== null && prev.kind === s.kind && prev.bookId === s.bookId) {
              return prev  // already tracking this run, leave stage/log alone
            }
            return {
              kind: s.kind as BookBibleRunState['kind'],
              status: 'running',
              startedAt: Date.now(),
              durationMs: 0,
              bookId: s.bookId!,
              draftIndex: null,
              stage: initialStage,
              logTail: [],
              error: null,
            }
          })
        } else {
          setState(null)
        }
      } catch {
        // ignore
      }
    }

    void refreshFromStatus()

    const offPhase = window.muses?.events.onPipelinePhase(() => {
      void refreshFromStatus()
    })
    const offEnded = window.muses?.events.onRunEnded((p) => {
      if (isBookBibleKind(p.kind as ActiveRunKind)) {
        setState(null)
      }
    })
    const offCreated = window.muses?.events.onBookBibleDraftCreated((p) => {
      setState((prev) => prev ? { ...prev, draftIndex: p.index, stage: 'reviewer' } : prev)
    })
    const offAudited = window.muses?.events.onBookBibleDraftAudited(() => {
      // audit landed; stage stays 'reviewer' until run-ended fires
    })
    const offError = window.muses?.events.onRunError((p) => {
      setState((prev) => prev ? { ...prev, status: 'errored', error: { message: p.message, phase: p.phase } } : prev)
    })

    // tick duration once per second while state.status === 'running'
    tickRef.current = window.setInterval(() => {
      setState((prev) => {
        if (prev === null || prev.status !== 'running') return prev
        return { ...prev, durationMs: Date.now() - prev.startedAt }
      })
    }, 1000) as unknown as number

    return () => {
      cancelled = true
      offPhase?.()
      offEnded?.()
      offCreated?.()
      offAudited?.()
      offError?.()
      if (tickRef.current !== null) window.clearInterval(tickRef.current)
    }
  }, [])

  return state
}
