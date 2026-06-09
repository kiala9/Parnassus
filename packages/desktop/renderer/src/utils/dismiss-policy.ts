import type { RunStatus } from '../hooks/use-begin-chapter'

/**
 * Whether dismissing the pipeline drawer should clear the run state.
 *
 * A run that is still parked at a gate (or running) must be PRESERVED so the
 * user can close the panel and reopen it without losing the gate — `reset()`
 * is exactly what used to wipe it. Terminal/idle runs are cleared, matching the
 * prior behavior where dismissing a finished run returns to notifications
 * (which require `status === 'idle'`).
 */
export function shouldResetOnDismiss(status: RunStatus): boolean {
  return status !== 'running' && status !== 'awaiting-revise-decision' && status !== 'aborting'
}
