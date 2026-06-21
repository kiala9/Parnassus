interface AiSpinnerProps {
  readonly label: string
  readonly onCancel?: () => void
}

export function AiSpinner({ label, onCancel }: AiSpinnerProps) {
  // The dot still spins (and the label still shows) even without an
  // onCancel handler so the spinner stays useful as a pure "AI thinking"
  // indicator. When a cancel callback is wired, the whole row becomes
  // clickable with a "单击取消" tooltip.
  if (onCancel) {
    return (
      <button
        type="button"
        className="ow-ai-spinner"
        onClick={onCancel}
        title="单击取消"
      >
        <span className="ow-ai-spinner-dot" aria-hidden="true" />
        <span>{label}</span>
      </button>
    )
  }
  return (
    <span className="ow-ai-spinner" role="status" aria-live="polite">
      <span className="ow-ai-spinner-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
}
