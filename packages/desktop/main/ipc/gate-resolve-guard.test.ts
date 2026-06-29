import { describe, it, expect } from 'vitest'
import { assertGateActionLive, GateActionNotLiveError } from './gate-resolve-guard'

const live = { runId: 'r1', bookId: 'bookA' }

describe('assertGateActionLive', () => {
  it('passes for the live in-flight run whose book is current', () => {
    expect(() => assertGateActionLive({
      runId: 'r1', activeRun: live, pendingRunIds: new Set(['r1']),
      currentBookId: 'bookA', metaBookId: 'bookA',
    })).not.toThrow()
  })

  it('throws when no activeRun and no pending resolver (static takeover gate)', () => {
    expect(() => assertGateActionLive({
      runId: 'r1', activeRun: null, pendingRunIds: new Set(),
      currentBookId: 'bookB', metaBookId: 'bookA',
    })).toThrow(GateActionNotLiveError)
  })

  it('throws when current book != the run’s book (cross-book defense)', () => {
    expect(() => assertGateActionLive({
      runId: 'r1', activeRun: live, pendingRunIds: new Set(['r1']),
      currentBookId: 'bookB', metaBookId: 'bookA',
    })).toThrow(GateActionNotLiveError)
  })
})
