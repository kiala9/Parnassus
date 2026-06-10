/**
 * Stable identity for a continuity-gate surface. The gate draft store keys
 * the skip-reason / per-issue notes by this signature (mirroring ReviseGate's
 * issueSig), so a NEW surface within the same run — a retry failure, a
 * re-audit — discards the previous surface's stale draft instead of showing it.
 *
 * `pending` is the gate's loosely-typed payload: a ContinuityAuditReview
 * (has reviewId / issues), a failure record (has failureClass), or null.
 */
export function continuitySurfaceSig(pending: unknown): string {
  if (pending == null || typeof pending !== 'object') return 'none'
  const p = pending as Record<string, unknown>
  if (typeof p.failureClass === 'string') {
    const range = p.chapterRange as { from?: number; to?: number } | undefined
    return `fail:${p.failureClass}:${range?.from ?? 0}-${range?.to ?? 0}`
  }
  if (typeof p.reviewId === 'string') return `review:${p.reviewId}`
  const issues = Array.isArray(p.issues) ? (p.issues as Array<{ id?: unknown }>) : []
  return `issues:${issues.map((i) => String(i.id ?? '')).join(',')}`
}
