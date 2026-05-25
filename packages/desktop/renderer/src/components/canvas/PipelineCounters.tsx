export interface PipelineCountersProps {
  llmCallCount: number
  costUsd: number
}

export function PipelineCounters({ llmCallCount, costUsd }: PipelineCountersProps) {
  return (
    <dl className="pcnt">
      <div>
        <dt>LLM calls</dt>
        <dd>{llmCallCount}</dd>
      </div>
      <div>
        <dt>Cost</dt>
        <dd>${costUsd.toFixed(4)}</dd>
      </div>
    </dl>
  )
}
