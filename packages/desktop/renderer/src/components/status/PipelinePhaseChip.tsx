import {
  pipelineStatusLabel,
  usePipelineStatus,
} from '../../hooks/use-pipeline-status'
import { useContinuityNotifications } from '../../hooks/use-continuity-notifications'

/**
 * @param unreadCount — when provided (Pipeline button from shared feed), drives
 *   the nonintrusive badge. Otherwise falls back to continuity-only pendingCount.
 */
export function PipelinePhaseChip({ unreadCount }: { unreadCount?: number } = {}) {
  const status = usePipelineStatus()
  const { pendingCount: continuityPending } = useContinuityNotifications()
  const pendingCount = unreadCount ?? continuityPending
  const label = pipelineStatusLabel(status)
  const isRunning =
    status.phase !== 'idle' &&
    status.phase !== 'completed' &&
    status.phase !== 'failed'
  const showNotificationBadge =
    status.hasPipeline &&
    status.phase === 'idle' &&
    pendingCount > 0

  return (
    <span
      className={`pipeline-phase-chip${isRunning ? ' pipeline-phase-chip-running' : ''}`}
      title={`phase: ${status.phase}`}
    >
      {isRunning && <span className="pipeline-phase-chip-dot" />}
      {showNotificationBadge && (
        <span
          className="pipeline-phase-chip-badge"
          aria-label={`${pendingCount} 条待处理通知`}
        />
      )}
      <span className="pipeline-phase-chip-label">{label}</span>
    </span>
  )
}
