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
 * A continuity gate's `pending` payload is a fail-closed failure (not a normal
 * review) when it carries a `failureClass` — mirrors ContinuityAuditGate's own
 * `isFailure` check.
 */
export function isContinuityAuditFailurePending(pending: unknown): boolean {
  return typeof pending === 'object' && pending !== null && 'failureClass' in pending
}
