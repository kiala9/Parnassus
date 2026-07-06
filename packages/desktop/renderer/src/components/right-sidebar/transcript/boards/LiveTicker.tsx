import type { ReactNode } from 'react'
import type { ActivityState } from './activity-state'
import { HeartbeatChip } from './HeartbeatChip'

/** Live-state ticker in the BoardStrip trailing slot — the same LED
 *  departure-board shell the fault ticker uses (boss 2026-07-06: the loose
 *  heartbeat capsule + back-to-live pill + status pill read as clutter; the
 *  emergency banner form is the settled look). Cell = run status with a
 *  beacon; window = the B5 heartbeat (self-hiding); hover floats 回到直播
 *  exactly like fault actions. Zero layout shift against the fault ticker —
 *  same host, same shell classes. */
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
  showBackToLive: boolean
  onBackToLive: () => void
}) {
  return (
    <div
      className={`tkr-inline is-live${running ? ' is-running' : ''}`}
      // Clicking anywhere on the strip returns to live, but the a11y name
      // belongs to the real 回到直播 button in the hover overlay — a named
      // wrapper would duplicate it (and broke the role queries).
      {...(showBackToLive ? { onClick: onBackToLive } : {})}
    >
      <span className="tkr-cell">
        <span className="beacon" />
        {label}
      </span>
      <div className="tkr-window">
        <span className="tkr-static tkr-live-body" title={chapterLabel}>
          <HeartbeatChip activity={activity} />
          {extra}
        </span>
      </div>
      {showBackToLive && (
        <div className="tkr-ov">
          <button
            type="button"
            className="tkr-act"
            onClick={(e) => {
              e.stopPropagation()
              onBackToLive()
            }}
          >
            回到直播
          </button>
        </div>
      )}
    </div>
  )
}
