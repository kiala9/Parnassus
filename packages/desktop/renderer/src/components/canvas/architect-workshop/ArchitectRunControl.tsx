import { useState } from 'react'
import {
  ARCHITECT_OUTPUT_IDLE_MS,
  type BookBibleRunState,
} from '../../../hooks/use-bookbible-run'
import { IconX } from '../../icons'

const RING_RADIUS = 8
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

export interface ArchitectRunControlProps {
  readonly state: BookBibleRunState
}

/**
 * Compact inline run control for the Architect Workshop header —
 * live spinner, elapsed seconds pill, Architect-only quiet countdown ring,
 * and a progressive-disclosure abort (hover the spinner group to reveal the
 * X; hover the X to spell 取消). The countdown purely consumes
 * state.quietRemainingMs — the hook already resets it on text/thinking
 * deltas, so no timer logic lives here.
 */
export function ArchitectRunControl({ state }: ArchitectRunControlProps) {
  const [aborting, setAborting] = useState(false)

  if (state.status !== 'running') return null

  const showQuiet = state.stage === 'architect'
  const elapsedSec = Math.max(0, Math.floor(state.durationMs / 1000))
  const quietSec = Math.max(0, Math.ceil(state.quietRemainingMs / 1000))
  const quietFraction = Math.min(
    1,
    Math.max(0, state.quietRemainingMs / ARCHITECT_OUTPUT_IDLE_MS),
  )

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
      <span className="aw-run-live">
        <span className="aw-spinner aw-spinner-sm aw-run-spinner" aria-hidden />
        <button
          type="button"
          className="util-btn aw-run-abort"
          disabled={aborting}
          title={aborting ? '取消中' : '取消'}
          aria-label={aborting ? '取消中' : '取消'}
          onClick={() => {
            void onAbort()
          }}
        >
          {aborting ? (
            <span className="aw-run-abort-text">取消中…</span>
          ) : (
            <>
              <IconX size={11} className="aw-run-abort-x" />
              <span className="aw-run-abort-text">取消</span>
            </>
          )}
        </button>
      </span>
      <span
        className="aw-run-elapsed"
        title="已运行"
        aria-label={`已运行 ${elapsedSec} 秒`}
      >
        {elapsedSec}s
      </span>
      {showQuiet ? (
        <span
          className="aw-run-quiet"
          role="timer"
          title="距 Architect 静默超时"
          aria-label={`静默超时剩余 ${quietSec} 秒`}
        >
          <svg className="aw-run-quiet-ring" viewBox="0 0 20 20" aria-hidden="true">
            <circle
              className="aw-run-quiet-track"
              cx="10"
              cy="10"
              r={RING_RADIUS}
            />
            <circle
              className="aw-run-quiet-progress"
              cx="10"
              cy="10"
              r={RING_RADIUS}
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={RING_CIRCUMFERENCE * (1 - quietFraction)}
              transform="rotate(-90 10 10)"
            />
          </svg>
          <span className="aw-run-quiet-num" aria-hidden="true">
            {quietSec}
          </span>
        </span>
      ) : null}
    </div>
  )
}
