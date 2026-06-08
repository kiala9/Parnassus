import { describe, expect, it } from 'vitest'
import { buildAuditCardQueue, nextAuditCardTarget } from './audit-card-nav'

describe('audit-card-nav', () => {
  it('orders anchored issues before unplaced and advances through the queue', () => {
    const queue = buildAuditCardQueue({
      anchored: [{ line: 2, issues: [{ id: 'a' } as never, { id: 'b' } as never] }],
      unplaced: [{ id: 'c' } as never],
    })
    expect(queue).toEqual([
      { kind: 'anchored', line: 2, issueIndex: 0 },
      { kind: 'anchored', line: 2, issueIndex: 1 },
      { kind: 'unplaced', issueIndex: 0 },
    ])
    expect(nextAuditCardTarget(queue, queue[0]!)).toEqual(queue[1])
    expect(nextAuditCardTarget(queue, queue[2]!)).toBeNull()
  })
})
