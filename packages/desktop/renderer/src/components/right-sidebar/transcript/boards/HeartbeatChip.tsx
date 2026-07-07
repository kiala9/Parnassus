import { activityStripLabel, type ActivityState } from './activity-state.js'
import { IconActivity } from '../../../icons.js'

/**
 * TBO Ship 2 B5, console surface: short waiting-period heartbeat in the
 * BoardStrip trailing zone, e.g. `思考中 · 42s · 1.2k 字`.
 *
 * Renders in the non-fault trailing branch only — staged/errored keeps the
 * FaultTicker host (v4.1 D6 precedence, enforced by the parent). Self-hides
 * when:
 * - there is no activity to report (dead-control rule);
 * - llm.health is retrying — the LlmHealthChip owns that ratified copy, and
 *   the deriver marks those states with retry counters.
 * LCD A2: streaming no longer self-hides here — the strip label shows 输出中
 * (the LCD window sits far from the prose pane; the board bar keeps hiding).
 */
/** LCD A5: active-phase words (思考中/输出中, fixed 3 chars) get the LED
 *  char-wave — a lit dot sweeping across the word, discrete jumps only.
 *  Other phases render plain text. */
const WAVE_PHASES = new Set(['thinking', 'streaming'])

export function HeartbeatChip({ activity }: { readonly activity: ActivityState | null }) {
  if (activity === null) return null
  if (activity.counters.retryAttempt !== undefined) return null
  const label = activityStripLabel(activity)
  if (label === '') return null
  const wave = WAVE_PHASES.has(activity.phase)
  return (
    <span className="tx-heartbeat" role="status">
      <IconActivity size={11} />
      {wave ? (
        <>
          <span className="tx-lcd-wave">
            {[...label.slice(0, 3)].map((ch, i) => (
              <span key={i}>{ch}</span>
            ))}
          </span>
          {label.slice(3)}
        </>
      ) : (
        label
      )}
    </span>
  )
}
