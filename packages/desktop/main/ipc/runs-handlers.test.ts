import { describe, it, expect } from 'vitest'
import { InMemoryRunArchiveStore } from '@muses/writing-core'
import {
  handlePurgeStagedRun,
  handleRunsList,
  handleRunsRead,
} from './runs-handlers.js'

function seeded() {
  const store = new InMemoryRunArchiveStore()
  store.beginRun({
    runId: 'r1',
    chapter: 12,
    bookId: 'b1',
    startedAt: 1000,
    status: 'running',
    recordingComplete: true,
  })
  store.appendEvent('r1', { type: 'run-started', t: 0, runId: 'r1', chapter: 12, bookId: 'b1' })
  store.finalizeRun({
    runId: 'r1',
    chapter: 12,
    bookId: 'b1',
    startedAt: 1000,
    status: 'completed',
    recordingComplete: true,
  })
  return store
}

describe('runs handlers', () => {
  it('runs:list returns index entries', () => {
    expect(handleRunsList(seeded()).map((e) => e.runId)).toEqual(['r1'])
  })

  it('runs:read returns meta + events', () => {
    const out = handleRunsRead(seeded(), { runId: 'r1' })
    expect(out.meta.status).toBe('completed')
    expect(out.events).toHaveLength(1)
  })

  it('pipeline:purge-staged-run rejects non-staged runs', () => {
    const store = seeded()
    expect(() => handlePurgeStagedRun(store, { runId: 'r1' })).toThrow(/only staged/i)
  })

  it('pipeline:purge-staged-run purges staged runs', () => {
    const store = new InMemoryRunArchiveStore()
    store.beginRun({
      runId: 'r-stage',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      status: 'staged',
      staged: {
        reason: 'stage-error',
        phase: 'auditing',
        recoverable: true,
        availableActions: ['purge'],
      },
      recordingComplete: true,
    })

    expect(handlePurgeStagedRun(store, { runId: 'r-stage' })).toEqual({ purgedRefs: 0 })
    expect(store.readMeta('r-stage').status).toBe('purged')
  })
})
