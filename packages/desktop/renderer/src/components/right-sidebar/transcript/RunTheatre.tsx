import { RunProseFlow } from './RunProseFlow.js'
import { RunStageRail } from './RunStageRail.js'
import type { RunView } from './run-view.js'

export function RunTheatre({ view, live }: { view: RunView; live: boolean }) {
  return (
    <div className="tx-theatre">
      <RunProseFlow view={view} live={live} />
      <RunStageRail view={view} />
    </div>
  )
}
