const TONE_CLASS: Record<string, string> = {
  planner: 'tx-tone-planner',
  writer: 'tx-tone-writer',
  reviser: 'tx-tone-reviser',
  auditor: 'tx-tone-auditor',
}

export function StageMark({ stage, agent, anchorId }: { stage: string; agent: string; anchorId: string }) {
  return (
    <div className="tx-stage-mark" id={anchorId}>
      <span className={`tx-tone-dot ${TONE_CLASS[agent] ?? 'tx-tone-other'}`} />
      <span className="tx-stage-label">
        {agent} · {stage}
      </span>
    </div>
  )
}
