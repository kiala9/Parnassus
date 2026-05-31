import { describe, it, expect } from 'vitest'
import { reduceRunEvents, type RunView } from './run-view.js'
import type { RunMeta } from '@muses/writing-contracts'

const meta: RunMeta = {
  runId: 'r1', chapter: 12, bookId: 'b1', startedAt: 1000,
  status: 'completed', recordingComplete: true,
}

describe('reduceRunEvents — skeleton', () => {
  it('returns a RunView with runId/chapter/status from meta on empty events', () => {
    const v: RunView = reduceRunEvents([], meta)
    expect(v.runId).toBe('r1')
    expect(v.chapter).toBe(12)
    expect(v.status).toBe('completed')
    expect(v.recordingComplete).toBe(true)
    expect(v.stages).toEqual([])
    expect(v.unplacedIssues).toEqual([])
    expect(v.totals.issues).toEqual({ block: 0, warn: 0, info: 0 })
  })
})
