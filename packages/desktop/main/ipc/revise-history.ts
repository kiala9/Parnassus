/**
 * revise-history — pure draft-history logic for the chapter revise loop.
 *
 * The loop keeps an append-only list of every round it produces this run
 * (round 0 + each revised round). These helpers derive the gate's revert
 * affordances from that list. Kept electron-free so it is unit-testable
 * without the giant pipeline-handlers module.
 *
 * Replaces the old single-slot `prevSnapshot` (which held one prior round and
 * was wiped the instant you reverted — so "回到上一稿" vanished after use).
 */

import type { AuditReport, AuditIssue } from '@muses/writing-contracts'

export interface RoundAuditLike {
  readonly audit: AuditReport
}

function blockCount(report: AuditReport): number {
  return report.issues.filter((i: AuditIssue) => i.severity === 'block').length
}

/**
 * Index of the best round: highest overallScore, ties broken by fewest block
 * 硬伤, full ties broken by preferring the latest round. Returns -1 for empty.
 */
export function pickBestRoundIndex(rounds: readonly RoundAuditLike[]): number {
  if (rounds.length === 0) return -1
  let best = 0
  for (let i = 1; i < rounds.length; i += 1) {
    const cur = rounds[i]!.audit
    const bst = rounds[best]!.audit
    const cs = cur.overallScore ?? 0
    const bs = bst.overallScore ?? 0
    if (cs > bs) {
      best = i
      continue
    }
    if (cs < bs) continue
    const cb = blockCount(cur)
    const bb = blockCount(bst)
    if (cb < bb) {
      best = i
      continue
    }
    if (cb > bb) continue
    best = i // full tie → prefer the latest round
  }
  return best
}

/**
 * Audits the gate should reference for the revert affordances:
 *  - `prev`: the chronologically previous round (currentIndex - 1) — drives
 *    "回到上一稿". Present whenever an earlier round exists, so it survives a
 *    revert+revise (the bug fix).
 *  - `best`: the highest-scoring round — drives "回到最优稿". Omitted when the
 *    current round already is the best (nothing better to jump to).
 */
export function reviseGateView(
  rounds: readonly RoundAuditLike[],
  currentIndex: number,
): { prev?: AuditReport; best?: AuditReport } {
  const prev = currentIndex > 0 ? rounds[currentIndex - 1]?.audit : undefined
  const bestIdx = pickBestRoundIndex(rounds)
  const best =
    bestIdx >= 0 && bestIdx !== currentIndex ? rounds[bestIdx]?.audit : undefined
  return {
    ...(prev ? { prev } : {}),
    ...(best ? { best } : {}),
  }
}
