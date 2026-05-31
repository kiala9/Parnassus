import type { RunView } from './run-view.js'

function scrollToAnchor(anchorId: string): void {
  document.getElementById(anchorId)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

export function RunStageNav({ view }: { view: RunView }) {
  const { totals } = view
  return (
    <div className="tx-stage-nav" aria-label="运行阶段">
      <div className="tx-stage-nav-row">
        {view.stages.map((stage) => (
          <button
            key={stage.anchorId}
            type="button"
            className={`tx-stage-nav-btn${stage.running ? ' tx-stage-nav-running' : ' tx-stage-nav-done'}`}
            onClick={() => scrollToAnchor(stage.anchorId)}
          >
            <span className="tx-stage-nav-dot" />
            <span className="tx-stage-nav-name">{stage.agent} {stage.stage}</span>
          </button>
        ))}
      </div>
      <div className="tx-run-summary">
        {totals.model && (
          <div className="tx-meta-row">
            <span>model</span>
            <b>{totals.model}</b>
          </div>
        )}
        {totals.tokens && (
          <div className="tx-meta-row">
            <span>tokens</span>
            <b>{totals.tokens.prompt + totals.tokens.completion}</b>
          </div>
        )}
        {totals.cost !== undefined && (
          <div className="tx-meta-row">
            <span>cost</span>
            <b>${totals.cost.toFixed(2)}</b>
          </div>
        )}
        <div className="tx-meta-row">
          <span>issues</span>
          <b>
            {totals.issues.block}B · {totals.issues.warn}W
          </b>
        </div>
      </div>
    </div>
  )
}
