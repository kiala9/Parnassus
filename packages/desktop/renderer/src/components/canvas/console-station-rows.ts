import type { ProgressStation } from './ProgressSection'

// SP-C Ship 5 Task 1 — pure, stateless station-row derivation for the
// cinematic console ticket. Mirrors ProgressSection's route-prediction math
// (currentIndex / isPast / isCurrent, stationCost, 后处理 divider) without
// any of ProgressSection's component state (collapse, prevIndexRef 打回
// detection) — the console only needs the data-known `station.returned`
// flag that buildStations already computes, not runtime backward-jump
// detection. buildStations remains the single source of truth for the
// 7-station list; this module only reshapes it into render-ready rows.
export interface ConsoleStationRow {
  id: string
  label: string
  role: string
  state: 'done' | 'current' | 'pending'
  cost: string
  postDivider: boolean
}

const STATION_ROLE: Record<string, string> = {
  plan: 'PLANNER',
  write: 'WRITER',
  audit: 'AUDITOR',
  verdict: 'VERDICT',
  extract: 'EXTRACTOR',
  reconcile: 'RECONCILER',
  done: 'FINALIZE',
}

function stationCost(
  station: ProgressStation,
  costByPhase: Partial<Record<string, number>> | undefined,
): string {
  if (!costByPhase) return '—'
  let sum: number | undefined
  for (const phase of station.phases) {
    const c = costByPhase[phase]
    if (c !== undefined) sum = (sum ?? 0) + c
  }
  return sum === undefined ? '—' : '$' + sum.toFixed(4)
}

export function deriveConsoleStationRows(
  stations: readonly ProgressStation[],
  currentPhase: string,
  active: boolean,
  costByPhase?: Partial<Record<string, number>>,
): ConsoleStationRow[] {
  const currentIndex = stations.findIndex((s) => s.phases.includes(currentPhase))
  const firstPostProcessIndex = stations.findIndex((s) => s.postProcess === true)

  return stations.map((station, i) => {
    const isPast = active ? i < currentIndex : i <= currentIndex
    const isCurrent = active && i === currentIndex
    const state: ConsoleStationRow['state'] = isPast ? 'done' : isCurrent ? 'current' : 'pending'
    const label =
      station.returned === true && station.returnLabel ? station.returnLabel : station.label

    return {
      id: station.id,
      label,
      role: STATION_ROLE[station.id] ?? '',
      state,
      cost: stationCost(station, costByPhase),
      postDivider: station.postProcess === true && i === firstPostProcessIndex,
    }
  })
}
