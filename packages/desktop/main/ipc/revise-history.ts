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

import type { AuditReport, AuditIssue, ContinuityAuditReview } from '@muses/writing-contracts'
import type { ExtractionSnapshot } from '@muses/writing-core'

export interface RoundAuditLike {
  readonly audit: AuditReport
}

/** Structural view of the run-archive events rehydrateRounds reads (the
 * 'checkpoint-written' entries carry productKind + productRef). */
export interface CheckpointEventLike {
  readonly type: string
  readonly productKind?: string
  readonly productRef?: string
}

/** A revise round's full restorable tuple (matches pipeline.loadRevisionSnapshot). */
export interface RoundSnapshot {
  chapterText: string
  /** Audit Token Economy v1: rounds no longer carry extract/reconcile
   *  products (they run once in the approve path). Kept optional so
   *  archives recorded under the pre-reorder flow still rehydrate. */
  extractorCandidates?: unknown
  proposal?: unknown
  /** Component 5 v4 (watchdog flow): the extraction canon as of this round —
   *  回到上一稿 restores extraction state by snapshot swap. In-memory only;
   *  not rehydrated from archives (a resumed run re-derives via the chain
   *  or the repair lane). */
  extraction?: ExtractionSnapshot
  audit: AuditReport
  /** The continuity review (issues + acceptances) live when the author last
   *  left this round's decision point. Absent when no audit ran for the round. */
  continuity?: ContinuityAuditReview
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

function textOf(product: unknown): string | undefined {
  if (!product || typeof product !== 'object') return undefined
  const p = product as { chapterText?: unknown; revisedText?: unknown }
  if (typeof p.chapterText === 'string') return p.chapterText
  if (typeof p.revisedText === 'string') return p.revisedText
  return undefined
}

/**
 * Reconstruct the round history from the persisted run-archive event stream so
 * "回到上一稿" / "回到最优稿" survive a restart/resume — the in-memory rounds[]
 * is rebuilt empty on resume, which is why the affordance vanished.
 *
 * Each `audit-report` checkpoint closes a round, paired with the most recent
 * draft / extractor / reconciler checkpoint seen so far. Replaying in event
 * order is retry-proof: a re-run stage simply updates "latest" for its kind.
 * Rounds missing a proposal or text (incomplete) are skipped.
 */
export function rehydrateRounds(
  events: readonly CheckpointEventLike[],
  readProduct: (productRef: string) => unknown,
): RoundSnapshot[] {
  let latestTextRef: string | undefined
  let latestExtractorRef: string | undefined
  let latestProposalRef: string | undefined
  const rounds: RoundSnapshot[] = []

  for (const ev of events) {
    if (ev.type !== 'checkpoint-written' || !ev.productRef) continue
    switch (ev.productKind) {
      case 'chapter-draft':
      case 'revision-draft':
        latestTextRef = ev.productRef
        break
      case 'extractor-output':
        latestExtractorRef = ev.productRef
        break
      case 'reconciler-proposal':
        latestProposalRef = ev.productRef
        break
      case 'audit-report': {
        const audit = readProduct(ev.productRef) as AuditReport | undefined
        const chapterText = latestTextRef ? textOf(readProduct(latestTextRef)) : undefined
        // Audit Token Economy v1: new-flow rounds have no proposal/extractor
        // checkpoints before their audits — (text, audit) closes a round.
        // Pre-reorder archives still pair the latest refs when present.
        if (!audit || chapterText === undefined) break
        const proposal = latestProposalRef ? readProduct(latestProposalRef) : undefined
        rounds.push({
          chapterText,
          ...(latestExtractorRef
            ? { extractorCandidates: readProduct(latestExtractorRef) }
            : {}),
          ...(proposal !== undefined ? { proposal } : {}),
          audit,
        })
        break
      }
      case 'continuity-review': {
        const last = rounds[rounds.length - 1]
        if (last) {
          const review = readProduct(ev.productRef) as ContinuityAuditReview | undefined
          if (review !== undefined) last.continuity = review
          else delete last.continuity
        }
        break
      }
      default:
        break
    }
  }
  return rounds
}
