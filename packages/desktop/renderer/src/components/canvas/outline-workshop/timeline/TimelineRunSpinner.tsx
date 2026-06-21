interface TimelineRunSpinnerProps {
  readonly x: number
  readonly y: number
  readonly label: string
  /**
   * Hover-revealed 「中止」 popup → outlinerRun.cancelRun. Always in the DOM
   * while present (CSS reveals on hover) so it stays unit-testable.
   */
  readonly onAbort?: () => void
}

/**
 * The single on-timeline run indicator (volume-expand + chapter-create).
 * A node-core spinner that sits ON the spine at (x, y) with a floating
 * label pill and a hover-revealed abort. Visual = mockup `.runcore`.
 */
export function TimelineRunSpinner({ x, y, label, onAbort }: TimelineRunSpinnerProps) {
  return (
    <div className="ow-run-spinner" style={{ position: 'absolute', left: x - 17, top: y - 17 }}>
      <div className="ow-run-spinner-core" aria-hidden="true">
        <span className="ow-ai-spinner-dot" />
      </div>
      <span className="ow-run-spinner-label" role="status" aria-live="polite">
        {label}
      </span>
      {onAbort && (
        <button type="button" className="ow-run-abort" onClick={onAbort} title="中止生成">
          中止
        </button>
      )}
    </div>
  )
}
