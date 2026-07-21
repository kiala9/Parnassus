import { useState } from 'react'
import type { BookBibleRunState } from '../../../hooks/use-bookbible-run'
import { IconX } from '../../icons'

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

export interface ArchitectRunControlProps {
  readonly state: BookBibleRunState
}

/**
 * Compact inline run control for the Architect Workshop header —
 * elapsed time, Architect-only quiet countdown, and targeted abort.
 */
export function ArchitectRunControl({ state }: ArchitectRunControlProps) {
  const [aborting, setAborting] = useState(false)

  if (state.status !== 'running') return null

  const showQuiet = state.stage === 'architect'

  const onAbort = async () => {
    if (aborting) return
    setAborting(true)
    try {
      await window.muses?.pipeline.abort({ runId: state.runId })
    } catch {
      // Targeted abort rejection must not surface as an unhandled promise.
    } finally {
      setAborting(false)
    }
  }

  return (
    <div className="aw-run-control">
      <span className="aw-run-elapsed" title="已运行">
        运行 {formatClock(state.durationMs)}
      </span>
      {showQuiet ? (
        <span className="aw-run-quiet" title="距 Architect 静默超时">
          静默 {formatClock(state.quietRemainingMs)}
        </span>
      ) : null}
      <button
        type="button"
        className="util-btn aw-run-abort"
        disabled={aborting}
        title="中止"
        aria-label={aborting ? '中止中' : '中止'}
        onClick={() => {
          void onAbort()
        }}
      >
        {aborting ? '中止中…' : <IconX size={12} />}
      </button>
    </div>
  )
}
