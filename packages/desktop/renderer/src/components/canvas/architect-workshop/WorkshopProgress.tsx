import { useState } from 'react'
import { useBookBibleRun } from '../../../hooks/use-bookbible-run'
import { IconCheck, IconX } from '../../icons'

export interface WorkshopProgressProps {
  fallbackLabel: string | null
}

export function WorkshopProgress({ fallbackLabel }: WorkshopProgressProps) {
  const run = useBookBibleRun()

  const [aborting, setAborting] = useState(false)

  const handleAbort = () => {
    setAborting(true)
    void window.muses?.pipeline.abort()
  }

  if (!run) {
    return (
      <div className="aw-progress">
        <span className="aw-spinner" aria-hidden />
        <span>{fallbackLabel ?? '处理中...'}</span>
        <span className="aw-progress-spacer" />
        <button
          className="aw-progress-abort"
          onClick={handleAbort}
          disabled={aborting}
          title="中止当前操作"
          aria-label="中止"
        >
          <IconX size={12} />
          {aborting ? '中止中…' : '中止'}
        </button>
      </div>
    )
  }

  const isReaudit = run.kind === 'bookbible-reaudit'
  const stage = run.stage

  return (
    <div className="aw-progress">
      <div className="aw-progress-steps">
        {!isReaudit && (
          <div className={`aw-progress-step ${stage === 'architect' ? 'aw-progress-step-active' : ''} ${stage === 'reviewer' ? 'aw-progress-step-done' : ''}`}>
            <span className="aw-progress-step-icon">
              {stage === 'reviewer'
                ? <IconCheck size={12} />
                : <span className="aw-spinner aw-spinner-sm" aria-hidden />}
            </span>
            <span className="aw-progress-step-label">
              ① Architect 起草
            </span>
          </div>
        )}
        <div className={`aw-progress-step ${stage === 'reviewer' ? 'aw-progress-step-active' : ''} ${!isReaudit && stage === 'architect' ? 'aw-progress-step-waiting' : ''}`}>
          <span className="aw-progress-step-icon">
            {stage === 'reviewer'
              ? <span className="aw-spinner aw-spinner-sm" aria-hidden />
              : <span className="aw-progress-step-dot" />}
          </span>
          <span className="aw-progress-step-label">
            ② Reviewer 审核
          </span>
        </div>
      </div>
      <span className="aw-progress-spacer" />
      {run.durationMs > 0 && (
        <span className="aw-progress-time">
          {Math.floor(run.durationMs / 1000)}s
        </span>
      )}
      <button
        className="aw-progress-abort"
        onClick={handleAbort}
        disabled={aborting || run.status !== 'running'}
        title="中止当前操作"
        aria-label="中止"
      >
        <IconX size={12} />
        {aborting ? '中止中…' : '中止'}
      </button>
    </div>
  )
}
