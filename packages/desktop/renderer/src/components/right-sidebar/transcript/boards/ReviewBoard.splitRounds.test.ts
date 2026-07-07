import { describe, expect, it } from 'vitest'
import { splitRounds, type TimelineItem } from './ReviewBoard'
import type { ReviewAuditCard, StageBlock } from './boards-view'

/** TBO Ship5 T3: current round(s) stay expanded, older rounds fold into the
 *  审核历史 collapse. kole Y1: a live in-flight auditor round (block running,
 *  report not landed) must be current even when currentAuditSeq misses. */

function block(t: number, agent: string, running = false): TimelineItem {
  return {
    kind: 'block',
    t,
    block: {
      stage: agent,
      agent,
      anchorId: `b${t}`,
      t,
      textLines: [],
      hasThinking: false,
      thinkingTokens: 0,
      running,
    } satisfies StageBlock,
  }
}

function audit(seq: number, stale = false): TimelineItem {
  return {
    kind: 'audit',
    t: seq,
    card: { seq, report: { issues: [] }, againstAttemptId: null, stale } as unknown as ReviewAuditCard,
  }
}

describe('splitRounds', () => {
  it('groups up to the current audit fold into history; current and later stay', () => {
    const groups: TimelineItem[][] = [
      [block(1, 'auditor'), audit(2, true)],
      [block(3, 'auditor'), audit(4, true)],
      [block(5, 'auditor'), audit(6)],
    ]
    const { history, current } = splitRounds(groups, 6, false)
    expect(history).toHaveLength(2)
    expect(current).toHaveLength(1)
    expect(current[0]!.some((i) => i.kind === 'audit' && i.card.seq === 6)).toBe(true)
  })

  it('keeps rounds after the current one out of history', () => {
    const groups: TimelineItem[][] = [
      [audit(1, true)],
      [audit(2)],
      [block(3, 'auditor', true)],
    ]
    const { history, current } = splitRounds(groups, 2, true)
    expect(history).toHaveLength(1)
    expect(current).toHaveLength(2)
  })

  it('kole Y1: live in-flight auditor round with no report is current even when seq misses', () => {
    const groups: TimelineItem[][] = [
      [block(1, 'auditor'), audit(2, true)],
      [block(3, 'auditor', true)],
    ]
    const { history, current } = splitRounds(groups, null, true)
    expect(history).toHaveLength(1)
    expect(current).toHaveLength(1)
    expect(current[0]!.some((i) => i.kind === 'block' && i.block.running)).toBe(true)
  })

  it('dead run with no current seq: everything is history', () => {
    const groups: TimelineItem[][] = [
      [block(1, 'auditor'), audit(2, true)],
      [block(3, 'auditor'), audit(4)],
    ]
    const { history, current } = splitRounds(groups, null, false)
    expect(history).toHaveLength(2)
    expect(current).toHaveLength(0)
  })

  it('live running reviser block after a resolved gate stays current', () => {
    // gate resolved (currentAuditSeq null) but the revise pass is running —
    // folding it into history would hide live activity
    const groups: TimelineItem[][] = [
      [audit(1, true)],
      [audit(2)],
      [block(3, 'reviser', true)],
    ]
    const { history, current } = splitRounds(groups, null, true)
    expect(history).toHaveLength(2)
    expect(current).toHaveLength(1)
  })

  it('non-live run with a running block never resurrects via Y1', () => {
    const groups: TimelineItem[][] = [[block(1, 'auditor', true)]]
    const { history, current } = splitRounds(groups, null, false)
    expect(history).toHaveLength(1)
    expect(current).toHaveLength(0)
  })
})
