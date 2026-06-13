import { Fragment, useRef, useState } from 'react'
import { IconCheck, IconChevron } from '../icons'

/**
 * Route-prediction model (UI batch 2026-06-12). The panel renders the
 * predicted station route — one row per station — instead of the raw phase
 * log. Transient awaiting_* phases light up the station that owns them, so
 * the route shown before a run matches the route actually travelled.
 */
export interface ProgressStation {
  id: string
  label: string
  /**
   * Sticky replacement label once the run re-enters this station (打回):
   * the revise loop replaces 写作 in place instead of appending a row.
   */
  returnLabel?: string
  /**
   * Caller-known returned state — set when the run data already proves a
   * re-entry (e.g. revise cost attributed), so a fresh mount mid-revise
   * still shows the returnLabel even though no backward transition was
   * observed at runtime.
   */
  returned?: boolean
  /** Pipeline phases this station owns (transients included). */
  phases: readonly string[]
  /**
   * Transcript jump target. Rows with a jump render as buttons when
   * onPhaseSelect is provided; rows without stay plain (gate stations have
   * no transcript anchor to scroll to).
   */
  jump?: string
  /** Rendered under the 后处理 divider (extraction is post-processing). */
  postProcess?: boolean
}

export interface ProgressSectionProps {
  stations: readonly ProgressStation[]
  currentPhase: string
  /**
   * P5-4: per-phase cost attribution, summed per station. Station with no
   * entry in any owned phase → em-dash; explicit 0 → $0.0000. Omit the
   * prop entirely → no cost column.
   */
  costByPhase?: Partial<Record<string, number>>
  onPhaseSelect?: (phase: string) => void
  active?: boolean
}

function stationCost(
  station: ProgressStation,
  costByPhase: Partial<Record<string, number>>,
): string {
  let sum: number | undefined
  for (const phase of station.phases) {
    const c = costByPhase[phase]
    if (c !== undefined) sum = (sum ?? 0) + c
  }
  if (sum === undefined) return '—'
  return '$' + sum.toFixed(4)
}

export function ProgressSection({
  stations,
  currentPhase,
  costByPhase,
  onPhaseSelect,
  active = true,
}: ProgressSectionProps) {
  const [collapsed, setCollapsed] = useState(false)
  // 打回 detection: a backward station jump means the verdict sent the run
  // back. The re-entered station relabels (写作 → 修订) for the rest of the
  // run; the one-shot return animation only plays while it is current.
  const [returnedIds, setReturnedIds] = useState<ReadonlySet<string>>(new Set())
  const prevIndexRef = useRef(-1)

  const currentIndex = stations.findIndex((s) => s.phases.includes(currentPhase))
  const prevIndex = prevIndexRef.current
  if (currentIndex !== -1 && prevIndex !== -1 && currentIndex < prevIndex) {
    const id = stations[currentIndex]!.id
    if (!returnedIds.has(id)) {
      setReturnedIds((ids) => new Set(ids).add(id))
    }
  }
  prevIndexRef.current = currentIndex

  const ratio = `${currentIndex + 1}/${stations.length}`
  const showCost = costByPhase !== undefined

  return (
    <section className={`prs-section${collapsed ? ' prs-collapsed' : ''}`}>
      <button
        type="button"
        className="prs-header"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
      >
        <span className={`prs-chevron${collapsed ? '' : ' prs-chevron-open'}`}>
          <IconChevron size={14} />
        </span>
        <span className="prs-title">进度</span>
        <span className="prs-ratio">{ratio}</span>
      </button>
      {!collapsed && (
        <ul className="prs-body">
          {stations.map((station, i) => {
            const isPast = active ? i < currentIndex : i <= currentIndex
            const isCurrent = active && i === currentIndex
            const returned = station.returned === true || returnedIds.has(station.id)
            const cls = [
              'prs-phase',
              isPast ? 'prs-phase-done' : isCurrent ? 'prs-phase-current' : 'prs-phase-pending',
              returned && isCurrent ? 'prs-station-returned' : '',
            ]
              .filter(Boolean)
              .join(' ')
            const label = returned && station.returnLabel ? station.returnLabel : station.label
            const row = (
              <>
                <span className="prs-phase-icon">
                  {isPast ? (
                    <IconCheck size={11} />
                  ) : isCurrent ? (
                    <span className="prs-phase-dot" />
                  ) : (
                    <span className="prs-phase-pending-dot" />
                  )}
                </span>
                <span className="prs-phase-label">{label}</span>
                {isCurrent && <span className="prs-phase-pill">进行中</span>}
                {showCost && (
                  <span className="prs-phase-cost">{stationCost(station, costByPhase!)}</span>
                )}
              </>
            )
            const jumpable = onPhaseSelect != null && station.jump != null
            const divider =
              station.postProcess && stations.findIndex((s) => s.postProcess) === i ? (
                <li key="post-process-divider" className="prs-divider" aria-hidden>
                  <span className="prs-divider-label">后处理</span>
                </li>
              ) : null
            return (
              <Fragment key={station.id}>
                {divider}
                <li className={cls}>
                  {jumpable ? (
                    <button
                      type="button"
                      className="prs-phase-jump"
                      aria-label={`跳转到 ${label}`}
                      onClick={() => onPhaseSelect!(station.jump!)}
                    >
                      {row}
                    </button>
                  ) : (
                    row
                  )}
                </li>
              </Fragment>
            )
          })}
        </ul>
      )}
    </section>
  )
}
