import type { OutlineDocument, PlanStatus } from '@muses/writing-contracts'

export function computePlanState(
  doc: OutlineDocument | null | undefined,
  nodeId: string | null | undefined,
): PlanStatus | 'none' {
  if (!doc || !nodeId) {
    return 'none'
  }
  const node = doc.nodes[nodeId]
  if (!node || !node.activePlanId) {
    return 'none'
  }
  const plan = doc.plans[node.activePlanId]
  if (!plan) {
    return 'none'
  }
  const isStale = plan.status === 'stale' || plan.derivedFromNodeVersion < node.version
  if (isStale) {
    return 'stale'
  }
  return plan.status
}
