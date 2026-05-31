import type { RunView } from './run-view.js'

function scrollToAnchor(anchorId: string): void {
  document.getElementById(anchorId)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

export function RunStageRail({ view }: { view: RunView }) {
  const { totals } = view
  return (
    <aside className="tx-rail" aria-label="运行阶段">
      <div className="tx-rail-head">阶段 · 点击跳转</div>
      <div className="tx-rail-nodes">
        {view.stages.map((stage) => (
          <button
            key={stage.anchorId}
            type="button"
            className={`tx-rail-node${stage.running ? ' tx-rail-running' : ' tx-rail-done'}`}
            onClick={() => scrollToAnchor(stage.anchorId)}
          >
            <span className="tx-rail-dot" />
            <span className="tx-rail-name">{stage.agent}</span>
            <span className="tx-rail-state">{stage.running ? 'running' : 'done'}</span>
          </button>
        ))}
      </div>
      <div className="tx-rail-meta">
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
    </aside>
  )
}
