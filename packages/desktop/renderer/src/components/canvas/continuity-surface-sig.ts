/**
 * Stable identity for a continuity-gate surface. The gate draft store keys
 * the skip-reason / per-issue notes by this signature (mirroring ReviseGate's
 * issueSig), so a NEW surface within the same run — a retry failure, a
 * re-audit — discards the previous surface's stale draft instead of showing it.
 *
 * `pending` is the gate's loosely-typed payload: a ContinuityAuditReview
 * (has reviewId / issues), a failure record (has failureClass), or null.
 */
function hashStr(s: string): string {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

export function continuitySurfaceSig(pending: unknown): string {
  if (pending == null || typeof pending !== 'object') return 'none'
  const p = pending as Record<string, unknown>
  if (typeof p.failureClass === 'string') {
    const range = p.chapterRange as { from?: number; to?: number } | undefined
    const reason = typeof p.reason === 'string' ? p.reason : ''
    return `fail:${p.failureClass}:${range?.from ?? 0}-${range?.to ?? 0}:${hashStr(reason)}`
  }
  if (typeof p.reviewId === 'string') return `review:${p.reviewId}`
  const issues = Array.isArray(p.issues) ? (p.issues as Array<{ id?: unknown }>) : []
  return `issues:${issues.map((i) => String(i.id ?? '')).join(',')}`
}
