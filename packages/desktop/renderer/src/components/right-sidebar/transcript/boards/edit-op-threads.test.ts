import { describe, expect, it } from 'vitest'
import type { EditOpCard } from './boards-view'
import {
  buildIssueThreads,
  fixedIssueIds,
  occurrenceKey,
} from './edit-op-threads'

const card = (over: Partial<EditOpCard> & Pick<EditOpCard, 'opId' | 'seq'>): EditOpCard => ({
  attemptId: 'a1',
  state: 'applied',
  tool: 'replace_range',
  issueIds: [],
  summary: 's',
  ...over,
})

describe('buildIssueThreads', () => {
  it('empty input → [] (no empty null thread)', () => {
    expect(buildIssueThreads([])).toEqual([])
  })

  it('strips finish_revision', () => {
    const threads = buildIssueThreads([
      card({ opId: 'f', seq: 1, tool: 'finish_revision', issueIds: ['x'] }),
      card({ opId: 'o1', seq: 2, issueIds: ['ps-001'], summary: 'a' }),
    ])
    expect(threads).toHaveLength(1)
    expect(threads[0]!.issueId).toBe('ps-001')
    expect(threads[0]!.ops).toHaveLength(1)
  })

  it('merges retries with same key; retries count; keeps min seq as representative', () => {
    const ops = [
      card({
        opId: 'e1',
        seq: 10,
        state: 'failed',
        summary: '改老太太',
        issueIds: ['co-001'],
        error: { code: 'old_text_mismatch', message: 'm1' },
      }),
      card({
        opId: 'e2',
        seq: 5,
        state: 'failed',
        summary: '改老太太',
        issueIds: ['co-001'],
        error: { code: 'old_text_mismatch', message: 'm2' },
      }),
      card({
        opId: 'e3',
        seq: 12,
        state: 'failed',
        summary: '改老太太',
        issueIds: ['co-001'],
        error: { code: 'old_text_mismatch', message: 'm3' },
      }),
    ]
    const threads = buildIssueThreads(ops)
    expect(threads).toHaveLength(1)
    expect(threads[0]!.status).toBe('unlanded')
    expect(threads[0]!.ops).toHaveLength(1)
    expect(threads[0]!.ops[0]!.retries).toBe(3)
    expect(threads[0]!.ops[0]!.card.opId).toBe('e2') // min seq
    expect(threads[0]!.ops[0]!.card.error?.message).toBe('m2')
  })

  it('merges retries even when issueIds order differs', () => {
    const threads = buildIssueThreads([
      card({
        opId: 'e1',
        seq: 1,
        state: 'failed',
        summary: 'x',
        issueIds: ['a', 'b'],
        error: { code: 'old_text_mismatch', message: 'm' },
      }),
      card({
        opId: 'e2',
        seq: 2,
        state: 'failed',
        summary: 'x',
        issueIds: ['b', 'a'],
        error: { code: 'old_text_mismatch', message: 'm' },
      }),
    ])
    // one merged op expanded to 2 issues → 2 threads × 1 occ each, same opId
    const all = threads.flatMap((t) => t.ops)
    expect(all.every((o) => o.retries === 2)).toBe(true)
    expect(new Set(all.map((o) => o.card.opId)).size).toBe(1)
  })

  it('multi-issue op appears once per issue; occurrence 0 unique; keys unique', () => {
    const op = card({
      opId: 'op1',
      seq: 1,
      issueIds: ['ps-001', 'ps-002'],
      summary: '删除不是人声',
    })
    const threads = buildIssueThreads([op])
    expect(threads.map((t) => t.issueId).sort()).toEqual(['ps-001', 'ps-002'])
    const occs = threads.flatMap((t) => t.ops)
    expect(occs).toHaveLength(2)
    expect(occs.filter((o) => o.occurrence === 0)).toHaveLength(1)
    expect(occs.filter((o) => o.occurrence === 1)).toHaveLength(1)
    const keys = occs.map((o) =>
      occurrenceKey(o.card.opId, threads.find((t) => t.ops.includes(o))!.issueId),
    )
    expect(new Set(keys).size).toBe(2)
    for (const o of occs) {
      expect(o.issueIds).toEqual(['ps-001', 'ps-002'])
    }
  })

  it('invariant: occurrence count === max(1, issueIds.length) per merged op', () => {
    const threads = buildIssueThreads([
      card({ opId: 'a', seq: 1, issueIds: ['i1', 'i2', 'i3'] }),
      card({ opId: 'b', seq: 2, issueIds: [] }),
    ])
    const byOp = new Map<string, number>()
    for (const t of threads) {
      for (const o of t.ops) {
        byOp.set(o.card.opId, (byOp.get(o.card.opId) ?? 0) + 1)
      }
    }
    expect(byOp.get('a')).toBe(3)
    expect(byOp.get('b')).toBe(1)
  })

  it('empty issueIds → null tail thread only', () => {
    const threads = buildIssueThreads([
      card({ opId: 'o', seq: 1, issueIds: [], state: 'running' }),
    ])
    expect(threads).toHaveLength(1)
    expect(threads[0]!.issueId).toBeNull()
    expect(threads[0]!.ops[0]!.card.opId).toBe('o')
  })

  it('status fixed if ≥1 applied under thread (shared replace + skipped insert)', () => {
    const threads = buildIssueThreads([
      card({
        opId: 'shared',
        seq: 1,
        state: 'applied',
        issueIds: ['ps-001', 'ps-002'],
        summary: 'shared',
      }),
      card({
        opId: 'ins',
        seq: 2,
        tool: 'insert',
        state: 'skipped',
        issueIds: ['ps-002'],
        summary: 'ins',
        newSnippet: 'x',
      }),
    ])
    const ps2 = threads.find((t) => t.issueId === 'ps-002')!
    expect(ps2.status).toBe('fixed')
  })

  it('sorts fixed → unlanded → null; stable when seq ties', () => {
    const threads = buildIssueThreads([
      card({ opId: 'fail', seq: 3, state: 'failed', issueIds: ['co-001'], summary: 'f' }),
      card({ opId: 'shared', seq: 1, state: 'applied', issueIds: ['ps-001', 'ps-002'], summary: 's' }),
      card({ opId: 'orphan', seq: 4, state: 'running', issueIds: [] }),
    ])
    expect(threads.map((t) => t.issueId)).toEqual(['ps-001', 'ps-002', 'co-001', null])
    // run twice — stable
    const again = buildIssueThreads([
      card({ opId: 'fail', seq: 3, state: 'failed', issueIds: ['co-001'], summary: 'f' }),
      card({ opId: 'shared', seq: 1, state: 'applied', issueIds: ['ps-001', 'ps-002'], summary: 's' }),
      card({ opId: 'orphan', seq: 4, state: 'running', issueIds: [] }),
    ])
    expect(again.map((t) => t.issueId)).toEqual(threads.map((t) => t.issueId))
    // occurrence 0 is first thread that sees shared (ps-001 before ps-002 by first-encounter / sort)
    const shared0 = threads.flatMap((t) => t.ops).filter((o) => o.card.opId === 'shared')
    expect(shared0.find((o) => o.occurrence === 0)).toBeTruthy()
    const firstThread = threads.find((t) => t.ops.some((o) => o.card.opId === 'shared' && o.occurrence === 0))
    expect(firstThread!.issueId).toBe('ps-001')
  })
})

describe('fixedIssueIds', () => {
  it('includes applied issues from all cards (inline-anchored too)', () => {
    // §4.5 counterexample: applied op not in unanchored still counts
    const cards = [
      card({
        opId: 'inline',
        seq: 1,
        state: 'applied',
        issueIds: ['ps-001', 'ps-002'],
      }),
      card({
        opId: 'fin',
        seq: 2,
        tool: 'finish_revision',
        issueIds: ['ps-001', 'ps-002', 'co-001'],
      }),
    ]
    const fixed = fixedIssueIds(cards)
    expect(fixed.has('ps-001')).toBe(true)
    expect(fixed.has('ps-002')).toBe(true)
    expect(fixed.has('co-001')).toBe(false)
  })

  it('ignores non-applied', () => {
    const fixed = fixedIssueIds([
      card({ opId: '1', seq: 1, state: 'failed', issueIds: ['x'] }),
      card({ opId: '2', seq: 2, state: 'skipped', issueIds: ['y'] }),
    ])
    expect(fixed.size).toBe(0)
  })
})

describe('occurrenceKey', () => {
  it('formats opId::issueId with null as ∅', () => {
    expect(occurrenceKey('op1', 'ps-001')).toBe('op1::ps-001')
    expect(occurrenceKey('op1', null)).toBe('op1::∅')
  })
})
