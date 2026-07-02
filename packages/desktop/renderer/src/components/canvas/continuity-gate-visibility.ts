/**
 * SP3 Phase C continuity-gate visibility.
 *
 * The continuity-audit gate is a review surface, not a live monitor. It shows
 * at the decision point and during the legacy continuity-sidecar park (both
 * carry status 'running' or 'awaiting-revise-decision'). But once the author
 * hands issues to the reviser and the run is actively revising, the gate must
 * disappear: the delegated context now belongs to the reviser pass, and a gate
 * you cannot action there reads as a ghost ("阴魂不散"). It reappears at the
 * next decision point. Mirrors the story-conflict-card hiding (9b27d29d).
 */
export function shouldRenderContinuityGate(args: {
  status: string
  phase: string
  pending: unknown
}): boolean {
  if (args.pending == null) return false
  if (args.phase === 'revising') return false
  // SP-D: 'staged' runs whose continuity gate was hydrated from gateSurface are
  // resolvable in place in ReviewBoard. The `pending == null` guard above keeps
  // the legacy drawer safe (its staged state clears the gate → pending null).
  return (
    args.status === 'running' ||
    args.status === 'awaiting-revise-decision' ||
    args.status === 'staged'
  )
}
