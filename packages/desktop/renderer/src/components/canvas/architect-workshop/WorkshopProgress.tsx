import { useState } from 'react'
import { useBookBibleRun } from '../../../hooks/use-bookbible-run'
import { IconCheck, IconX } from '../../icons'

export interface WorkshopProgressProps {
  fallbackLabel: string | null
  sectionProgress?: Record<string, 'empty' | 'partial' | 'complete'> | undefined
}

const SECTION_LABELS: Record<string, string> = {
  storyFrame: '世界设定',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '伏笔',
}
const SECTION_ORDER = ['storyFrame', 'volumeMap', 'roles', 'bookRules', 'pendingHooks'] as const

export function WorkshopProgress({ fallbackLabel, sectionProgress }: WorkshopProgressProps) {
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
            {sectionProgress && (
              <div className="aw-progress-sections">
                {SECTION_ORDER.map((field) => {
                  const status = sectionProgress[field] ?? 'empty'
                  return (
                    <span
                      key={field}
                      className={`aw-progress-section aw-progress-section-${status}`}
                      title={`${SECTION_LABELS[field]}: ${status === 'complete' ? '完成' : status === 'partial' ? '生成中' : '等待'}`}
                    >
                      {status === 'complete' && <IconCheck size={9} />}
                      {status === 'partial' && <span className="aw-spinner aw-spinner-xs" aria-hidden />}
                      <span className="aw-progress-section-label">{SECTION_LABELS[field]}</span>
                    </span>
                  )
                })}
              </div>
            )}
          </div>
        )}
        <div className={`aw-progress-step ${stage === 'reviewer' ? 'aw-progress-step-active' : ''} ${!isReaudit && stage === 'architect' ? 'aw-progress-step-waiting' : ''}`}>
          <span className="aw-progress-step-icon">
            {stage === 'reviewer' && !isReaudit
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
