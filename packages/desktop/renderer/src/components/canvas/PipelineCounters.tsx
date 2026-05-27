export interface PipelineCountersProps {
  llmCallCount: number
  /** P5-4: prop renamed from costUsd. Cumulative USD, 4-decimal display. */
  cost: number
}

export function PipelineCounters({ llmCallCount, cost }: PipelineCountersProps) {
  return (
    <dl className="pcnt">
      <div>
        <dt>LLM calls</dt>
        <dd>{llmCallCount}</dd>
      </div>
      <div>
        <dt>Cost</dt>
        <dd>${cost.toFixed(4)}</dd>
      </div>
    </dl>
  )
}
