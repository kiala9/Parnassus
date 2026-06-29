import type { ReviseIssueDigest } from '../../../shared/ipc-contract'

/**
 * Mirror the backend selectReviseIssues policy EXACTLY (D2): default-check
 * block+warn; if none are actionable (info-only audit), default-check ALL.
 */
export function getDefaultSelectedIds(pickable: ReviseIssueDigest[]): string[] {
  const actionable = pickable.filter((i) => i.severity === 'block' || i.severity === 'warn')
  const base = actionable.length > 0 ? actionable : pickable
  return base.map((i) => i.id)
}

/**
 * Include severity in the signature so the default resets if severity changes
 * under a stable id, not just when ids change.
 */
export function getIssueSignature(pickable: ReviseIssueDigest[]): string {
  return pickable.map((i) => `${i.id}:${i.severity}`).join('|')
}
