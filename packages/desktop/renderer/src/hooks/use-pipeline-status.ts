import { useEffect, useState } from 'react'
import type { PipelineStatus } from '../../../shared/ipc-contract'

const INITIAL: PipelineStatus = {
  bookId: null,
  phase: 'idle',
  chapter: null,
  chapterTag: null,
  hasPipeline: false,
}

export function usePipelineStatus() {
  const [status, setStatus] = useState<PipelineStatus>(INITIAL)

  useEffect(() => {
    let cancelled = false

    const refresh = async () => {
      try {
        const s = await window.muses?.pipeline.status()
        if (!cancelled && s) setStatus(s)
      } catch {
        // ignore — keeps INITIAL
      }
    }

    void refresh()

    const offPhase = window.muses?.events.onPipelinePhase(() => {
      void refresh()
    })
    const offCompleted = window.muses?.events.onRunCompleted(() => {
      void refresh()
    })
    // P3-2-1 Bug 2 fix: also refresh on universal run-ended event
    // (covers aborted / errored / completed for both chapter and bookbible kinds)
    const offEnded = window.muses?.events.onRunEnded(() => {
      void refresh()
    })

    return () => {
      cancelled = true
      offPhase?.()
      offCompleted?.()
      offEnded?.()
    }
  }, [])

  return status
}

export function pipelineStatusLabel(s: PipelineStatus): string {
  if (!s.hasPipeline) return '未打开书'
  if (s.phase === 'idle') return '就绪'
  if (s.kind === 'bookbible-bootstrap') return '起草设定稿'
  if (s.kind === 'bookbible-retry') return '重起草设定稿'
  if (s.kind === 'bookbible-reaudit') return '重审设定稿'
  if (s.chapter !== null) {
    const ch = String(s.chapter).padStart(2, '0')
    return `CH·${ch} · ${s.phase}`
  }
  return s.phase
}
