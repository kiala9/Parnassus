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
 * Compact inline run control for the Architect Workshop header. The live
 * spinner and elapsed seconds deliberately form one activity capsule; its
 * abort affordance progressively appears at the capsule's trailing edge.
 * The Architect-only quiet countdown purely consumes state.quietRemainingMs
 * — the hook already resets it on text/thinking deltas, so no timer logic
 * lives here.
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
    <div className="aw-run-control" aria-label="生成运行控制">
      <span
        className="aw-run-live"
        role="group"
        aria-label={`任务运行中，已运行 ${elapsedSec} 秒`}
        data-aborting={aborting ? 'true' : 'false'}
      >
        <span className="aw-spinner aw-spinner-chip aw-run-spinner" aria-hidden />
        <span
          className="aw-run-elapsed"
          title="已运行"
          aria-label={`已运行 ${elapsedSec} 秒`}
        >
          {elapsedSec}s
        </span>
        <button
          type="button"
          className="aw-run-abort"
          disabled={aborting}
          title={aborting ? '正在取消生成' : '取消生成'}
          aria-label={aborting ? '正在取消生成' : '取消生成'}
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
      {showQuiet ? (
        <span
          className="aw-run-quiet"
          role="timer"
          title={`距静默超时还剩 ${quietSec} 秒，收到输出后会重置`}
          aria-label={`静默超时剩余 ${quietSec} 秒，收到输出后重置`}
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
