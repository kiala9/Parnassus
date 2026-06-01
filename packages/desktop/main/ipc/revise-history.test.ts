import { describe, it, expect } from 'vitest'
import type { AuditReport } from '@muses/writing-contracts'
import { pickBestRoundIndex, reviseGateView } from './revise-history'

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
