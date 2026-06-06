import {
  pipelineStatusLabel,
  usePipelineStatus,
} from '../../hooks/use-pipeline-status'
import { useContinuityNotifications } from '../../hooks/use-continuity-notifications'

export function PipelinePhaseChip() {
  const status = usePipelineStatus()
  const { pendingCount } = useContinuityNotifications()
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
