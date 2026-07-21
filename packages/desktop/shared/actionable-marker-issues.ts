/**
 * Actionable Marker rail policy for V1 structured sections (volumeMap / hooks).
 * Non-local audit feedback must stay in auditReport — never invent a target or
 * keep matchQuality:none cards that only quote feedback prose.
 */
import type { MarkerIssue, MarkerResult } from './ipc-contract'

const STRUCTURED_SEMANTIC_SECTIONS = new Set(['pendingHooks', 'volumeMap'])

/** Exact char span present in section text — required for local AI revise. */
export function hasExactUsableAnchor(issue: Pick<MarkerIssue, 'anchor'>): boolean {
  const { anchor } = issue
  return (
    anchor.matchQuality === 'exact'
    && typeof anchor.charStart === 'number'
    && typeof anchor.charEnd === 'number'
    && Number.isFinite(anchor.charStart)
    && Number.isFinite(anchor.charEnd)
    && anchor.charEnd >= anchor.charStart
  )
}

/**
 * Keep range-tool sections unchanged. For Hook/volume, keep only issues with an
 * exact usable anchor (and, when enrichment already ran, a unique semantic target).
 */
export function isActionableMarkerIssue(issue: MarkerIssue): boolean {
  if (!STRUCTURED_SEMANTIC_SECTIONS.has(issue.section)) return true
  if (!hasExactUsableAnchor(issue)) return false
  // Persisted enrichment already decided non-unique / unresolvable → drop.
  if (issue.semanticTargetAvailable === false) return false
  return true
}

export function filterActionableMarkerIssues(
  issues: readonly MarkerIssue[],
): MarkerIssue[] {
  return issues.filter(isActionableMarkerIssue)
}

export function filterActionableMarkerResult(
  markerResult: MarkerResult,
): MarkerResult {
  return {
    ...markerResult,
    issues: filterActionableMarkerIssues(markerResult.issues),
  }
}
