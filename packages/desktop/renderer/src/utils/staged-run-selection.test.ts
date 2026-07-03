import { describe, expect, it } from 'vitest'
import { selectResumableStagedRuns } from './staged-run-selection'
import type { RunIndexEntry } from '@muses/writing-contracts'

function run(over: Partial<RunIndexEntry>): RunIndexEntry {
  return {
    runId: 'r',
    bookId: 'b1',
    chapter: 1,
    startedAt: 100,
    status: 'completed',
    ...over,
  } as RunIndexEntry
}

describe('selectResumableStagedRuns (SP-K field bug: 第29章的书弹「继续第17章」)', () => {
  it('drops a staged run whose chapter has a LATER completed run (superseded)', () => {
    const runs = [
      run({ runId: 's17', chapter: 17, status: 'staged', startedAt: 100 }),
      run({ runId: 'c17', chapter: 17, status: 'completed', startedAt: 200 }),
      run({ runId: 'c29', chapter: 29, status: 'completed', startedAt: 900 }),
    ]
    expect(selectResumableStagedRuns(runs, 'b1')).toEqual([])
  })

  it('keeps a staged run with no later completed run of the same chapter', () => {
    const runs = [
      run({ runId: 'c29', chapter: 29, status: 'completed', startedAt: 900 }),
      run({ runId: 's30', chapter: 30, status: 'staged', startedAt: 1000 }),
    ]
    expect(selectResumableStagedRuns(runs, 'b1')).toEqual([
      { runId: 's30', bookId: 'b1', chapter: 30, recoverable: false },
    ])
  })

  it('an EARLIER completed run does not supersede a later staged retry of the same chapter', () => {
    const runs = [
      run({ runId: 'c17', chapter: 17, status: 'completed', startedAt: 100 }),
      run({ runId: 's17', chapter: 17, status: 'staged', startedAt: 200 }),
    ]
    expect(selectResumableStagedRuns(runs, 'b1').map((r) => r.runId)).toEqual(['s17'])
  })

  it('filters by book and carries recoverable', () => {
    const runs = [
      run({ runId: 'sB', bookId: 'b2', chapter: 3, status: 'staged' }),
      run({
        runId: 'sA',
        chapter: 4,
        status: 'staged',
        staged: { recoverable: true } as never,
      }),
    ]
    expect(selectResumableStagedRuns(runs, 'b1')).toEqual([
      { runId: 'sA', bookId: 'b1', chapter: 4, recoverable: true },
    ])
  })
})
