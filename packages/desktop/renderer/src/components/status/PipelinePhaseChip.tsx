import {
  pipelineStatusLabel,
  usePipelineStatus,
} from '../../hooks/use-pipeline-status'

export function PipelinePhaseChip() {
  const status = usePipelineStatus()
  const label = pipelineStatusLabel(status)
  const isRunning =
    status.phase !== 'idle' &&
    status.phase !== 'completed' &&
    status.phase !== 'failed'

  return (
    <span
      className={`pipeline-phase-chip${isRunning ? ' pipeline-phase-chip-running' : ''}`}
      title={`phase: ${status.phase}`}
    >
      {isRunning && <span className="pipeline-phase-chip-dot" />}
      <span className="pipeline-phase-chip-label">{label}</span>
    </span>
  )
}
