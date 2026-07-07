import type { ReactNode } from 'react'
import { activityHoverLabel, type ActivityState } from './activity-state'
import { HeartbeatChip } from './HeartbeatChip'

/** Live-state ticker in the BoardStrip trailing slot — bare mode on the LCD
 *  bar (LCD A4): the shell (dark glass + pixel grid) is painted once by
 *  .tx-lcd-bar, so this renders only in-screen content. An LED screen has no
 *  floating overlays — it swaps messages:
 *  - follow broken → the status cell ITSELF becomes the 回到直播 button
 *    (lit + fast beacon); the old hover overlay + whole-strip click are
 *    retired, clicks converge on the cell.
 *  - hovering the window flips the heartbeat face to the current phase's
 *    char tally (activityHoverLabel); null tally ⇒ no flip structure at all
 *    (dead-control), and live hover never dims the window (dimming is the
 *    fault ticker's yield-to-overlay move). */
export function LiveTicker({
  label,
  running,
  chapterLabel,
  activity,
  extra,
  showBackToLive,
  onBackToLive,
}: {
  /** Run status copy (运行中 / 已完成 / …). */
  label: string
  running: boolean
  chapterLabel: string
  activity: ActivityState | null
  /** Extra chip host (LlmHealthChip) — rides inside the window. */
  extra?: ReactNode
  /** true ⇒ the status cell swaps into the 回到直播 button. */
  showBackToLive: boolean
  onBackToLive: () => void
}) {
  const hoverFace = activity !== null ? activityHoverLabel(activity) : null
  const faceA = (
    <span className="tkr-static tkr-live-body" title={chapterLabel}>
      <HeartbeatChip activity={activity} />
      {extra}
    </span>
  )
  return (
    <div className={`tkr-inline is-bare is-live${running ? ' is-running' : ''}`}>
      {showBackToLive ? (
        <button type="button" className="tkr-cell tx-lcd-cellbtn" onClick={onBackToLive}>
          <span className="beacon" />
          回到直播
        </button>
      ) : (
        <span className="tkr-cell">
          <span className="beacon" />
          {label}
        </span>
      )}
      <div className="tkr-window">
        {hoverFace !== null ? (
          <span className="tx-lcd-flip">
            <span className="tx-lcd-face-a">{faceA}</span>
            <span className="tx-lcd-face-b" aria-hidden>
              <span className="tkr-static tkr-live-body">{hoverFace}</span>
            </span>
          </span>
        ) : (
          faceA
        )}
      </div>
    </div>
  )
}
