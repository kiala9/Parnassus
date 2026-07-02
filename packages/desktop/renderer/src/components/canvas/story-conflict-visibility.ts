/**
 * P7-2 reconciliation (NAK ↔ continuity-audit overlap):
 *
 * The deterministic NAK StoryConflict cards and the LLM continuity-audit gate
 * are two stages of one pipeline, but they surface overlapping findings at the
 * same review point. When a continuity audit is DUE for this chapter, the audit
 * is the sole authority — hold the NAK cards. The one exception is a fail-closed
 * audit: when the LLM could not run, fall back to the cheap deterministic
 * detection so the author isn't left with no continuity signal.
 *
 * This is a UI-visibility decision only; the warnings still feed the audit as
 * preflight evidence regardless of whether the cards are shown.
 */
export function shouldShowStoryConflicts(args: {
  hasWarnings: boolean
  continuityAuditDue: boolean
  continuityAuditFailed: boolean
}): boolean {
  if (!args.hasWarnings) return false
  return !args.continuityAuditDue || args.continuityAuditFailed
}

/**
 * Story-conflict cards are a revise-gate decision surface (like ReviseGate).
 * Hide them once the author commits an action and the run leaves
 * awaiting-revise-decision — warnings may linger in state during revising.
 *
 * Exception: continuity-audit failure fallback may surface cards while the
 * run is still `running` (legacy park / fail-closed gate).
 */
export function shouldRenderStoryConflictCards(args: {
  status: string
  continuityGatePending: unknown
  hasWarnings: boolean
  continuityAuditDue: boolean
  continuityAuditFailed: boolean
}): boolean {
  // SP-D: 'staged' runs carry a hydrated conflict surface resolvable in place in
  // ReviewBoard. The `hasWarnings` guard keeps the legacy drawer safe (its staged
  // state has no warnings → no render).
  const atReviseDecision =
    args.status === 'awaiting-revise-decision' || args.status === 'staged'
  const continuityFailureFallback = isContinuityAuditFailurePending(
    args.continuityGatePending,
  )
  if (!atReviseDecision && !continuityFailureFallback) return false
  return shouldShowStoryConflicts({
    hasWarnings: args.hasWarnings,
    continuityAuditDue: args.continuityAuditDue,
    continuityAuditFailed: args.continuityAuditFailed,
  })
}

/**
 * A continuity gate's `pending` payload is a fail-closed failure (not a normal
 * review) when it carries a `failureClass` — mirrors ContinuityAuditGate's own
 * `isFailure` check.
 */
export function isContinuityAuditFailurePending(pending: unknown): boolean {
  return typeof pending === 'object' && pending !== null && 'failureClass' in pending
}
