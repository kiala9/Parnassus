import type { ProposalMode } from '@muses/writing-contracts'

export type ProposalBannerState = 'review' | 'settled'

export interface ProposalBannerProps {
  readonly state: ProposalBannerState
  readonly mode: ProposalMode
  readonly message: string
  readonly context?: string
  readonly onReview?: () => void
  readonly onDismiss?: () => void
  readonly onUndo?: () => void
  readonly countdown?: number | null
  readonly undoing?: boolean
}

// Unified proposal notification banner — one capsule, two skins.
//
// review  = 朱红 ✦ + message + 「审查 →」(onReview) + ×(onDismiss).
//           Stays until the author acts; × hides it (caller-driven dismiss).
// settled = 绿 ✓ + message(+context) + SVG depleting circle + 「撤销」(onUndo).
//           Auto-dismisses when countdown reaches 0 (caller unmounts).
//
// The countdown value is owned by the parent so the banner stays a pure
// display component; the SVG ring depletes proportionally to the
// remaining seconds out of the full window (5s).
const FULL_WINDOW = 5
const RADIUS = 8
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export function ProposalBanner({
  state,
  message,
  context,
  onReview,
  onDismiss,
  onUndo,
  countdown,
  undoing,
}: ProposalBannerProps) {
  if (state === 'review') {
    return (
      <div className="ow-proposal-banner review" role="status">
        <span className="ow-pb-badge" aria-hidden="true">✦</span>
        <span className="ow-pb-msg">
          {message}
          {context ? <span className="ow-pb-ctx"> · {context}</span> : null}
        </span>
        <span className="ow-pb-act">
          {onReview && (
            <button
              type="button"
              className="ow-pb-review-go"
              onClick={onReview}
            >
              审查 →
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              className="ow-pb-dismiss"
              onClick={onDismiss}
              aria-label="收起"
            >
              ×
            </button>
          )}
        </span>
      </div>
    )
  }

  // settled
  const secs = countdown ?? 0
  const offset = CIRCUMFERENCE * (1 - secs / FULL_WINDOW)
  return (
    <div className="ow-proposal-banner settled" role="status">
      <span className="ow-pb-badge done" aria-hidden="true">✓</span>
      <span className="ow-pb-msg">
        {message}
        {context ? <span className="ow-pb-ctx"> · {context}</span> : null}
      </span>
      <span className="ow-pb-act">
        {onUndo && (
          <button
            type="button"
            className="ow-pb-undo"
            onClick={onUndo}
            disabled={undoing}
          >
            <span className="ow-pb-cd">
              <svg width="18" height="18" viewBox="0 0 18 18">
                <circle
                  className="ow-pb-cd-track"
                  cx="9" cy="9" r={RADIUS}
                  fill="none" strokeWidth="2"
                />
                <circle
                  className="ow-pb-cd-fill"
                  cx="9" cy="9" r={RADIUS}
                  fill="none" strokeWidth="2"
                  strokeDasharray={CIRCUMFERENCE}
                  strokeDashoffset={offset}
                />
              </svg>
              <span className="ow-pb-secs">{secs}</span>
            </span>
            {undoing ? '撤销中...' : '撤销'}
          </button>
        )}
      </span>
    </div>
  )
}
