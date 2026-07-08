/* TBO Ship5 — pure layout model for the prose draft picker (E「焦点选段」).
 * Kept UI-free so the capacity / window / indicator / best-draft rules are
 * unit-tested without a DOM. The component (ProseFilmHead) renders on top of
 * these; the six status→class mapping and LCD chrome stay in the component
 * (test-after + visual audit). Design source:
 * designs/picker-codesign/cards/maze-prose-picker-e.html + rationale. */

export interface PickerAttempt {
  attemptId: string
  status: 'working' | 'committed' | 'failed' | 'aborted'
  /** latestAuditFor(...).report.overallScore — absent when unscored. */
  score: number | undefined
  /** latestAuditFor(...).report.passed === true. */
  passed: boolean
}

/** 最优稿 = highest overallScore among audit-passed drafts; null when none
 *  passed (or none carry a score). Ties resolve to the earliest draft so the
 *  star never flickers between equal picks. Pure render-layer derivation — no
 *  new pipeline state. */
export function bestAttemptId(attempts: readonly PickerAttempt[]): string | null {
  let best: PickerAttempt | undefined
  for (const a of attempts) {
    if (!a.passed || a.score === undefined) continue
    if (best === undefined || a.score > best.score!) best = a
  }
  return best?.attemptId ?? null
}

export interface TrackLayout {
  /** total exceeds the full-visible cap → strip scrolls with edge indicators. */
  windowed: boolean
  /** draft slots on screen: total when it all fits, else the window width. */
  visibleSlots: number
  /** whether the two folding indicators are present (== windowed). */
  edges: boolean
}

/** Capacity of the 320px in-screen track. A distinct viewport draft spends a
 *  second digit cell (17px vs an 8px block), so the cap and window both shrink
 *  when `separated` (selected ≠ viewport). Numbers measured on the mock:
 *  full-visible 10 / 9, windowed 7 / 6 draft slots + two edges. */
export function trackLayout(total: number, separated: boolean): TrackLayout {
  const capacity = separated ? 9 : 10
  const windowSlots = separated ? 6 : 7
  const windowed = total > capacity
  return {
    windowed,
    visibleSlots: windowed ? windowSlots : total,
    edges: windowed,
  }
}

export type IndicatorForm = 'recenter' | 'viewport' | 'count'

export interface EdgeIndicator {
  /** primary shape, highest priority wins: current > viewport > plain count. */
  form: IndicatorForm
  /** how many drafts are folded off this side. */
  count: number
  /** a working draft is folded here → stack a live badge (red pip). */
  hasWorking: boolean
  /** the best draft is folded here → stack a gold-star badge. */
  hasBest: boolean
}

/** One edge's model given what scrolled off that side. Returns null when
 *  nothing is folded (no indicator). Form takes the highest-priority focus
 *  that is off-screen (current beats viewport beats a bare count); working /
 *  best ride as independent stackable badges regardless of form. */
export function edgeIndicator(folded: {
  count: number
  currentFolded: boolean
  viewportFolded: boolean
  workingFolded: boolean
  bestFolded: boolean
}): EdgeIndicator | null {
  if (folded.count <= 0) return null
  const form: IndicatorForm = folded.currentFolded
    ? 'recenter'
    : folded.viewportFolded
      ? 'viewport'
      : 'count'
  return {
    form,
    count: folded.count,
    hasWorking: folded.workingFolded,
    hasBest: folded.bestFolded,
  }
}
