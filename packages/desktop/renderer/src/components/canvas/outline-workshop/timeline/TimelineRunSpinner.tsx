interface TimelineRunSpinnerProps {
  readonly x: number
  readonly y: number
  readonly label: string
  /**
   * Abort the in-flight run → outlinerRun.cancelRun. Rendered as a small
   * square stop-icon button sitting inline to the RIGHT of the label, revealed
   * on hover (slides in). Always in the DOM while present so it stays
   * unit-testable; CSS gates visibility on hover only.
   */
  readonly onAbort?: () => void
}

/**
 * The single on-timeline run indicator (volume-expand + chapter-create).
 * A node-core spinner that sits ON the spine at (x, y) with a label pill and,
 * inline to its right, a hover-revealed square abort. Visual = mockup `.runcore`.
 */
export function TimelineRunSpinner({ x, y, label, onAbort }: TimelineRunSpinnerProps) {
  return (
    <div className="ow-run-spinner" style={{ position: 'absolute', left: x - 17, top: y - 17 }}>
      <div className="ow-run-spinner-core" aria-hidden="true">
        <span className="ow-ai-spinner-dot" />
      </div>
      <div className="ow-run-spinner-row">
        <span className="ow-run-spinner-label" role="status" aria-live="polite">
          {label}
        </span>
        {onAbort && (
          <button
            type="button"
            className="ow-run-spinner-abort"
            onClick={onAbort}
            aria-label="中止"
            title="中止生成"
          >
            <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
              <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}
