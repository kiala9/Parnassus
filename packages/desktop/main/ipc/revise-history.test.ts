import { describe, it, expect } from 'vitest'
import type { AuditReport, ContinuityAuditReview } from '@muses/writing-contracts'
import { pickBestRoundIndex, reviseGateView, rehydrateRounds } from './revise-history'
import type { RoundSnapshot } from './revise-history'

// Minimal AuditReport factory — only the fields the history logic reads.
function audit(overallScore: number, blocks = 0): AuditReport {
  const issues = Array.from({ length: blocks }, () => ({
    severity: 'block' as const,
    module: 'structural' as const,
    dimension: 'x',
    description: 'd',
  }))
  return {
    passed: blocks === 0,
    overallScore,
    issues,
  } as unknown as AuditReport
}

function rounds(...specs: Array<[number, number?]>) {
  return specs.map(([score, blocks]) => ({ audit: audit(score, blocks ?? 0) }))
}

describe('pickBestRoundIndex', () => {
  it('returns -1 for an empty history', () => {
    expect(pickBestRoundIndex([])).toBe(-1)
  })

  it('picks the highest overallScore', () => {
    expect(pickBestRoundIndex(rounds([70], [85], [80]))).toBe(1)
  })

  it('breaks score ties by fewest block 硬伤', () => {
    // both score 80; round 2 has 0 blocks vs round 0 has 3
    expect(pickBestRoundIndex(rounds([80, 3], [60, 0], [80, 0]))).toBe(2)
  })

  it('breaks a full tie (same score, same blocks) by preferring the latest', () => {
    expect(pickBestRoundIndex(rounds([80, 1], [80, 1], [80, 1]))).toBe(2)
  })
})

describe('reviseGateView', () => {
  it('round 0 (currentIndex 0): no prev, no best (current IS best)', () => {
    const view = reviseGateView(rounds([80]), 0)
    expect(view.prev).toBeUndefined()
    expect(view.best).toBeUndefined()
  })

  it('after one revise (index 1): prev = round 0; best surfaces if round 0 was better', () => {
    const hist = rounds([85], [70]) // revised draft got worse
    const view = reviseGateView(hist, 1)
    expect(view.prev?.overallScore).toBe(85)
    expect(view.best?.overallScore).toBe(85) // round 0 is best, ≠ current
  })

  it('BUG FIX: after revert→revise (currentIndex back to >0), 回到上一稿 stays available', () => {
    // r0=85, r1=70 (worse) → revert to r0 → revise again → r2=78 appended.
    // currentIndex now 2; prev (round 1) must be present so 回到上一稿 shows.
    const hist = rounds([85], [70], [78])
    const view = reviseGateView(hist, 2)
    expect(view.prev?.overallScore).toBe(70)
    expect(view.best?.overallScore).toBe(85) // r0 still reachable via 回到最优稿
  })

  it('hides best when the current round already IS the best', () => {
    const hist = rounds([70], [90]) // current (index 1) is best
    const view = reviseGateView(hist, 1)
    expect(view.best).toBeUndefined()
    expect(view.prev?.overallScore).toBe(70)
  })
})

describe('RoundSnapshot continuity', () => {
  it('RoundSnapshot carries an optional continuity review', () => {
    const review = {
      reviewId: 'r1',
      issues: [],
      acceptances: [],
      chapterRange: { from: 1, to: 1 },
      status: 'passed',
      summary: 'ok',
      modelTrace: {
        provider: 'mock',
        model: 'mock',
        promptVersion: '0.1.0',
        generatedAt: '2026-06-09T00:00:00.000Z',
      },
    } satisfies ContinuityAuditReview
    const snap: RoundSnapshot = {
      chapterText: 'x',
      extractorCandidates: undefined,
      proposal: {},
      audit: { issues: [], overallScore: 90 } as unknown as AuditReport,
      continuity: review,
    }
    expect(snap.continuity?.reviewId).toBe('r1')
  })

  it('rehydrateRounds leaves continuity undefined when no continuity checkpoint precedes the audit', () => {
    const rs = rehydrateRounds(
      [
        cp('chapter-draft', 'd1'),
        cp('reconciler-proposal', 'p1'),
        cp('audit-report', 'a1'),
      ],
      (ref) => (ref === 'a1' ? audit(90) : ref === 'd1' ? { chapterText: 't' } : {}),
    )
    expect(rs[0]?.continuity).toBeUndefined()
  })
})

// ── rehydrateRounds: rebuild the draft history from the persisted event stream
// so revert survives a restart/resume (the reported bug). ────────────────────
function cp(productKind: string, productRef: string) {
  return { type: 'checkpoint-written', productKind, productRef } as any
}

describe('rehydrateRounds', () => {
  // products keyed by ref; chapter-draft has chapterText, revision-draft has revisedText
  const products: Record<string, unknown> = {
    'writing-1.json': { chapterTitle: 'T', chapterText: 'draft-0' },
    'extracting-1.json': { cand: 0 },
    'reconciling-1.json': { proposalId: 'p0' },
    'auditing-1.json': audit(85, 0),
    'revising-1.json': { revisedText: 'draft-1' },
    'extracting-2.json': { cand: 1 },
    'reconciling-2.json': { proposalId: 'p1' },
    'auditing-2.json': audit(70, 2),
    'revising-2.json': { revisedText: 'draft-2' },
    'extracting-3.json': { cand: 2 },
    'reconciling-3.json': { proposalId: 'p2' },
    'auditing-3.json': audit(78, 0),
  }
  const read = (ref: string) => products[ref]

  it('rebuilds one round per audit, pairing the latest text/extractor/proposal', () => {
    const events = [
      cp('chapter-draft', 'writing-1.json'),
      cp('extractor-output', 'extracting-1.json'),
      cp('reconciler-proposal', 'reconciling-1.json'),
      cp('audit-report', 'auditing-1.json'),
      cp('revision-draft', 'revising-1.json'),
      cp('extractor-output', 'extracting-2.json'),
      cp('reconciler-proposal', 'reconciling-2.json'),
      cp('audit-report', 'auditing-2.json'),
      cp('revision-draft', 'revising-2.json'),
      cp('extractor-output', 'extracting-3.json'),
      cp('reconciler-proposal', 'reconciling-3.json'),
      cp('audit-report', 'auditing-3.json'),
    ]
    const rs = rehydrateRounds(events, read)
    expect(rs.map((r) => r.chapterText)).toEqual(['draft-0', 'draft-1', 'draft-2'])
    expect(rs.map((r) => r.audit.overallScore)).toEqual([85, 70, 78])
    expect(rs[2]!.proposal).toEqual({ proposalId: 'p2' })
    // and the reconstructed history makes revert available + best reachable
    const view = reviseGateView(rs, rs.length - 1)
    expect(view.prev?.overallScore).toBe(70) // 回到上一稿
    expect(view.best?.overallScore).toBe(85) // 回到最优稿 (draft-0)
  })

  it('closes a round from (text, audit) alone — audit-first flow has no per-round proposal', () => {
    const events = [
      cp('chapter-draft', 'writing-1.json'),
      cp('audit-report', 'auditing-1.json'), // extract/reconcile run in the approve path now
    ]
    const rs = rehydrateRounds(events, read)
    expect(rs).toHaveLength(1)
    expect(rs[0]!.proposal).toBeUndefined()
    expect(rs[0]!.extractorCandidates).toBeUndefined()
  })

  it('attaches a continuity-review checkpoint to the just-closed round', () => {
    const review = {
      reviewId: 'cr-1',
      issues: [],
      acceptances: [],
      chapterRange: { from: 1, to: 1 },
      status: 'passed',
      summary: 'ok',
      modelTrace: {
        provider: 'mock',
        model: 'mock',
        promptVersion: '0.1.0',
        generatedAt: '2026-06-09T00:00:00.000Z',
      },
    } satisfies ContinuityAuditReview
    const rs = rehydrateRounds(
      [
        cp('chapter-draft', 'd1'),
        cp('reconciler-proposal', 'p1'),
        cp('audit-report', 'a1'),
        cp('continuity-review', 'c1'),
      ],
      (ref) => (ref === 'a1' ? audit(90) : ref === 'd1' ? { chapterText: 't' } : ref === 'c1' ? review : {}),
    )
    expect(rs[0]?.continuity).toEqual(review)
  })

  it('returns [] when there are no checkpoint events', () => {
    expect(rehydrateRounds([{ type: 'run-started' } as any], read)).toEqual([])
  })
})
