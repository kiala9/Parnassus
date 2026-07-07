import { useLayoutEffect, useRef, useState } from 'react'
import { faultKindLabel, faultReasonLabel } from './fault-labels'

export interface FaultAction {
  key: string
  label: string
  busy?: boolean
  onClick: () => void
}

/**
 * LED departure-board ticker living in the BoardStrip trailing slot (vune
 * v4.1 D6): swaps in for the status pill while the run is staged/errored, so
 * row count and height never change. The full message loops through the
 * window; hover pauses it and floats the top actions; clicking the strip
 * opens the incident modal (full history + persistent actions).
 *
 * Degradations (S3-D3): message fits the window → static full text;
 * prefers-reduced-motion (or no message) → static short label, full text
 * modal-only.
 */
export function FaultTicker({
  kind,
  phase,
  reason,
  message,
  actions,
  onOpenDetail,
}: {
  kind: 'staged' | 'errored'
  phase: string
  reason: string
  message?: string | undefined
  /** Hover-overlay actions, pre-truncated to ≤2 by the caller (详情 is added here). */
  actions: FaultAction[]
  onOpenDetail: () => void
}) {
  const windowRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLSpanElement>(null)
  const [mode, setMode] = useState<'static-full' | 'scroll' | 'static-short'>('static-full')

  const shortText = `${phase.toUpperCase()} · ${faultReasonLabel(reason)}`
  const fullText = message !== undefined && message.length > 0 ? `${shortText} — ${message}` : shortText

  useLayoutEffect(() => {
    const win = windowRef.current
    const probe = measureRef.current
    if (!win || !probe) return
    const fits = probe.scrollWidth <= win.clientWidth
    if (fits) {
      setMode('static-full')
      return
    }
    const reducedMotion =
      typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setMode(reducedMotion ? 'static-short' : 'scroll')
  }, [fullText])

  // ~34ch/s reading pace; floor keeps short overflows from strobing.
  const durationS = Math.max(12, Math.round(fullText.length * 0.35))

  return (
    <div
      // LCD A5: bare — the .tx-lcd-bar shell paints the screen; the ticker
      // keeps only its in-screen content (cell + window + hover overlay).
      className={`tkr-inline is-bare is-${kind}`}
      role="button"
      tabIndex={0}
      aria-label={`${faultKindLabel(kind)} · 查看事故详情`}
      onClick={onOpenDetail}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpenDetail()
        }
      }}
    >
      <span className="tkr-cell">
        <span className="beacon" />
        {faultKindLabel(kind)}
      </span>
      <div ref={windowRef} className={`tkr-window${mode === 'scroll' ? ' is-scrolling' : ''}`}>
        {/* Hidden probe always carries the full text so overflow is re-measured on change. */}
        <span ref={measureRef} className="tkr-measure" aria-hidden>
          {fullText}
        </span>
        {mode === 'scroll' ? (
          <div
            className="tkr-track"
            style={{ ['--tkr-dur' as string]: `${durationS}s` }}
          >
            <span>{fullText}</span>
            <span aria-hidden>{fullText}</span>
          </div>
        ) : (
          <span className="tkr-static">{mode === 'static-short' ? shortText : fullText}</span>
        )}
      </div>
      <div className="tkr-ov">
        {actions.map((action) => (
          <button
            key={action.key}
            type="button"
            className="tkr-act"
            disabled={action.busy}
            onClick={(e) => {
              e.stopPropagation()
              action.onClick()
            }}
          >
            {action.label}
          </button>
        ))}
        <button
          type="button"
          className="tkr-act ghost"
          onClick={(e) => {
            e.stopPropagation()
            onOpenDetail()
          }}
        >
          详情
        </button>
      </div>
    </div>
  )
}
