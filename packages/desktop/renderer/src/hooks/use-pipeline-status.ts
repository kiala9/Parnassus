import { useEffect, useState } from 'react'
import type { PipelineStatus } from '../../../shared/ipc-contract'
import { onRendererRunPurged } from '../utils/run-purge-notification'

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
    let latestRequestId = 0  // monotonic counter; only the latest refresh applies its result

    const refresh = async () => {
      const myId = ++latestRequestId
      try {
        const s = await window.muses?.pipeline.status()
        // P3-2-1.5 BC4: ignore stale responses. A slower in-flight refresh
        // (e.g. triggered by event:pipeline-phase 200ms ago) must not
        // overwrite a newer one (e.g. event:run-ended 10ms ago whose
        // pipeline.status() returned faster).
        if (cancelled) return
        if (myId !== latestRequestId) return
        if (s) setStatus(s)
      } catch {
        // ignore — keeps current state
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
    const offPurged = window.muses?.events.onRunPurged?.(() => {
      void refresh()
    })
    const offLocalPurged = onRendererRunPurged(() => {
      void refresh()
    })

    return () => {
      cancelled = true
      offPhase?.()
      offCompleted?.()
      offEnded?.()
      offPurged?.()
      offLocalPurged()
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
