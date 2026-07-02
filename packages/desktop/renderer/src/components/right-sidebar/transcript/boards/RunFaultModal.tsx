import { useEffect } from 'react'
import { IconCopy, IconX } from '../../../icons'
import type { RunFault } from './boards-view'
import type { FaultAction } from './FaultTicker'
import { faultKindLabel, faultReasonLabel } from './fault-labels'

function pad4(value: number): string {
  return String(value).padStart(4, '0')
}

function hhmm(epochMs: number): string {
  const date = new Date(epochMs)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * Incident reel modal (vune v4.1 D1/D7): the run's full fault history,
 * newest first, each message in selectable mono with a copy affordance. The
 * foot keeps the complete action set so the hover-only ticker overlay is
 * never the sole path to 重试/清除 (discoverability closes here).
 */
export function RunFaultModal({
  chapter,
  runId,
  faults,
  actions,
  onClose,
}: {
  chapter: number
  runId: string
  faults: RunFault[]
  actions: FaultAction[]
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const newestFirst = [...faults].reverse()

  return (
    <div
      className="run-fault-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="run-fault-modal" role="dialog" aria-label={`放映事故 · 第 ${pad4(chapter)} 章`}>
        <div className="run-fault-head">
          <span className="run-fault-beacon" />
          <span className="run-fault-title">放映事故 · 第 {pad4(chapter)} 章</span>
          <span className="run-fault-sub">
            INCIDENT REEL
            <br />
            {runId.slice(0, 8)}
          </span>
          <button type="button" className="run-fault-x" aria-label="关闭事故面板" onClick={onClose}>
            <IconX size={11} />
          </button>
        </div>
        <div className="run-fault-list">
          {newestFirst.length === 0 && (
            <div className="run-fault-empty">本次运行没有事故记录</div>
          )}
          {newestFirst.map((fault, i) => (
            <div key={fault.seq} className={`run-fault-item is-${fault.kind}`}>
              <div className="run-fault-perf" aria-hidden>
                <i /><i /><i /><i />
              </div>
              <div className="run-fault-rail" />
              <div className="run-fault-body">
                <div className="run-fault-meta">
                  <span className="run-fault-seq">#{newestFirst.length - i}</span>
                  <span className={`run-fault-badge is-${fault.kind}`}>
                    {faultKindLabel(fault.kind)} · {faultReasonLabel(fault.reason)}
                  </span>
                  <span className="run-fault-phase">{fault.phase}</span>
                  {fault.at !== undefined && (
                    <span className="run-fault-time">{hhmm(fault.at)}</span>
                  )}
                </div>
                <div className="run-fault-msg">
                  {fault.message ?? faultReasonLabel(fault.reason)}
                  {fault.message !== undefined && (
                    <button
                      type="button"
                      className="run-fault-copy"
                      aria-label="复制错误全文"
                      onClick={() => {
                        void navigator.clipboard?.writeText(fault.message!)
                      }}
                    >
                      <IconCopy size={11} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="run-fault-foot">
          {actions.map((action) => (
            <button
              key={action.key}
              type="button"
              className="run-fault-act"
              disabled={action.busy}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
          <span className="spacer" />
          <button type="button" className="run-fault-close" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
