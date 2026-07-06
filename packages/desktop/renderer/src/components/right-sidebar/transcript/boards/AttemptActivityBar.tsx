import { activityBarLabel, type ActivityState } from './activity-state.js'
import { IconSpinner } from '../../../icons.js'

/**
 * TBO Ship 2 B5, board surface: the detailed waiting-period activity bar on
 * the live board (prose: under the draft head; review: below the timeline).
 * Detailed sibling of HeartbeatChip — same derived state, richer copy
 * (applied-edit count ticking, self-repair rewrite attempt, retry budget).
 *
 * Self-hides when there is nothing to report or while text is visibly
 * streaming (the prose cursor already signals life) — dead-control rule.
 */
export function AttemptActivityBar({ activity }: { readonly activity: ActivityState | null }) {
  if (activity === null) return null
  const label = activityBarLabel(activity)
  if (label === '') return null
  return (
    <div className="tx-activity-bar" role="status">
      <span className="tx-activity-spin" aria-hidden="true">
        <IconSpinner size={12} />
      </span>
      {label}
    </div>
  )
}
