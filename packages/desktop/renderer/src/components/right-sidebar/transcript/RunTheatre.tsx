import { RunProseFlow } from './RunProseFlow.js'
import { RunStageNav } from './RunStageRail.js'
import type { RunView } from './run-view.js'

export function RunTheatre({ view, live }: { view: RunView; live: boolean }) {
  return (
    <div className="tx-theatre">
      <RunStageNav view={view} />
      <RunProseFlow view={view} live={live} />
    </div>
  )
}
