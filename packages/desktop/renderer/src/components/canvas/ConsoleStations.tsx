import { Fragment } from 'react'
import type { ProgressStation } from './ProgressSection'
import { IconCheck } from '../icons'
import { deriveConsoleStationRows } from './console-station-rows'

// SP-C Ship 5 Task 2 — cinematic 票根行. Replaces the reused <ProgressSection>
// *inside the console ticket only* — ProgressSection and the (Ship-3-retiring)
// drawer stay untouched. Rows come from the pure deriveConsoleStationRows
// (Task 1); this component is purely presentational, no station math here.
export interface ConsoleStationsProps {
  stations: readonly ProgressStation[]
  currentPhase: string
  costByPhase?: Partial<Record<string, number>>
  active: boolean
  /**
   * Current-stage live timer text = (liveMs/1000).toFixed(1)+'s'. Only the
   * total run elapsed is available in state — intentional stand-in, no
   * per-stage timing exists.
   */
  liveMs: number
}

export function ConsoleStations({
  stations,
  currentPhase,
  costByPhase,
  active,
  liveMs,
}: ConsoleStationsProps) {
  const rows = deriveConsoleStationRows(stations, currentPhase, active, costByPhase)
  const liveText = (liveMs / 1000).toFixed(1) + 's'

  return (
    <div className="cc-prog">
      {rows.map((row, i) => (
        <Fragment key={row.id}>
          {row.postDivider && (
            <>
              {/* perforation before the 后处理 section (mockup: .perf before .stublabel).
                  Negative margin spans the ticket edges past the .cc-prog padding. */}
              <div className="cc-perf" aria-hidden style={{ margin: '4px -14px 2px' }} />
              <div className="cc-stub">后处理 · 存根</div>
            </>
          )}
          <div className={`cc-prow is-${row.state}`}>
            <span className="cc-num">
              {row.state === 'done' ? (
                <IconCheck size={9} />
              ) : row.state === 'current' ? (
                <span className="cc-spin" />
              ) : (
                i + 1
              )}
            </span>
            <span className="cc-pname">{row.label}</span>
            <span className="cc-role">{row.role}</span>
            <span className="cc-lead" />
            {row.state === 'current' ? (
              <>
                <span className="cc-stamp">放映中</span>
                <span className="cc-live">{liveText}</span>
              </>
            ) : (
              <span className="cc-pval">{row.cost}</span>
            )}
          </div>
        </Fragment>
      ))}
    </div>
  )
}
