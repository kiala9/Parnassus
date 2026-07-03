import { describe, it, expect } from 'vitest'
import {
  InMemoryDraftStore,
  InMemoryRunArchiveStore,
  type RunArchiveStore,
  type RunCheckpointInput,
  type RunPurgeResult,
  type RunStageCheckpoint,
} from '@muses/writing-core'
import type { RunArchiveEvent, RunIndexEntry, RunMeta } from '@muses/writing-contracts'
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

class NonTombstoningStore implements RunArchiveStore {
  readonly meta: RunMeta = {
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
  }

  beginRun(_meta: RunMeta): void {}
  appendEvent(_runId: string, _event: RunArchiveEvent): void {}
  finalizeRun(_meta: RunMeta): void {}
  purgeRun(_runId: string): RunPurgeResult {
    return { purgedRefs: 0 }
  }
  writeCheckpoint(_runId: string, _input: RunCheckpointInput): void {}
  readCheckpoints(_runId: string): readonly RunStageCheckpoint[] {
    return []
  }
  readCheckpointProduct(_runId: string, _productRef: string): unknown {
    return undefined
  }
  list(): readonly RunIndexEntry[] {
    return []
  }
  readEvents(_runId: string): readonly RunArchiveEvent[] {
    return []
  }
  readMeta(_runId: string): RunMeta {
    return this.meta
  }
}

describe('runs handlers', () => {
  it('runs:list returns index entries', () => {
    expect(handleRunsList(seeded()).map((e) => e.runId)).toEqual(['r1'])
  })

  it('runs:list filters out synthetic planning runs (planrun- prefix) but they stay readable', () => {
    const store = seeded() // has normal run 'r1'
    store.beginRun({
      runId: 'planrun-2-abc', chapter: 2, bookId: 'b1', startedAt: 2000, status: 'running', recordingComplete: true,
    })
    store.appendEvent('planrun-2-abc', { type: 'run-started', t: 0, runId: 'planrun-2-abc', chapter: 2, bookId: 'b1' })
    store.finalizeRun({
      runId: 'planrun-2-abc', chapter: 2, bookId: 'b1', startedAt: 2000, status: 'completed', recordingComplete: true,
    })
    // history excludes the synthetic planning run (no chapter-write pollution)
    expect(handleRunsList(store).map((e) => e.runId)).toEqual(['r1'])
    // but the card can still open it by exact id via runs:read
    const read = handleRunsRead(store, { runId: 'planrun-2-abc' })
    expect(read.meta.status).toBe('completed')
    expect(read.events.length).toBeGreaterThan(0)
  })

  it('runs:read returns meta + events', () => {
    const out = handleRunsRead(seeded(), { runId: 'r1' })
    expect(out.meta.status).toBe('completed')
    expect(out.events).toHaveLength(1)
  })

  it('pipeline:purge-staged-run removes the materialized partial attempt (Ship 1 T1.3)', () => {
    const store = new InMemoryRunArchiveStore()
    const draftStore = new InMemoryDraftStore({ nextId: () => 'attempt-partial' })
    draftStore.createWriterAttempt({ runId: 'rS', chapter: 12, text: '中断稿', status: 'aborted' })
    store.beginRun({
      runId: 'rS', chapter: 12, bookId: 'b1', startedAt: 1000, status: 'running', recordingComplete: true,
    })
    store.finalizeRun({
      runId: 'rS', chapter: 12, bookId: 'b1', startedAt: 1000, status: 'staged', recordingComplete: true,
      staged: {
        reason: 'user-cancelled', phase: 'writing', recoverable: true,
        availableActions: ['resume', 'purge'],
        partialAttemptId: 'attempt-partial',
        partialHash: 'sha256:0000000000000000',
      },
    })

    handlePurgeStagedRun(store, { runId: 'rS' }, draftStore)

    expect(draftStore.listAttempts(12)).toHaveLength(0)
  })

  it('pipeline:purge-staged-run survives a missing partial attempt (already cleaned)', () => {
    const store = new InMemoryRunArchiveStore()
    const draftStore = new InMemoryDraftStore()
    store.beginRun({
      runId: 'rS', chapter: 12, bookId: 'b1', startedAt: 1000, status: 'running', recordingComplete: true,
    })
    store.finalizeRun({
      runId: 'rS', chapter: 12, bookId: 'b1', startedAt: 1000, status: 'staged', recordingComplete: true,
      staged: {
        reason: 'user-cancelled', phase: 'writing', recoverable: true,
        availableActions: ['purge'],
        partialAttemptId: 'attempt-gone',
        partialHash: 'sha256:0000000000000000',
      },
    })

    const result = handlePurgeStagedRun(store, { runId: 'rS' }, draftStore)
    expect(result.purgedRefs).toBeGreaterThanOrEqual(0)
  })

  it('pipeline:purge-staged-run rejects completed runs', () => {
    const store = seeded()
    expect(() => handlePurgeStagedRun(store, { runId: 'r1' })).toThrow(/only staged/i)
  })

  it('pipeline:purge-staged-run purges a stranded aborted run (止血: free the slot)', () => {
    // A run that WAS staged at a gate but got flipped to `aborted` by a broken
    // takeover is terminal/stranded — it must be purgeable so the user can free
    // the chapter slot (the good 稿1 is otherwise locked behind it).
    const store = new InMemoryRunArchiveStore()
    store.beginRun({
      runId: 'r-aborted',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      status: 'running',
      recordingComplete: true,
    })
    store.finalizeRun({
      runId: 'r-aborted',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      endedAt: 2000,
      status: 'aborted',
      recordingComplete: true,
    })

    expect(handlePurgeStagedRun(store, { runId: 'r-aborted' })).toEqual({ purgedRefs: 0 })
    expect(store.readMeta('r-aborted').status).toBe('purged')
  })

  it('pipeline:purge-staged-run purges a stranded errored run', () => {
    const store = new InMemoryRunArchiveStore()
    store.beginRun({
      runId: 'r-errored',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      status: 'running',
      recordingComplete: true,
    })
    store.finalizeRun({
      runId: 'r-errored',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      endedAt: 2000,
      status: 'errored',
      recordingComplete: true,
    })

    expect(handlePurgeStagedRun(store, { runId: 'r-errored' })).toEqual({ purgedRefs: 0 })
    expect(store.readMeta('r-errored').status).toBe('purged')
  })

  it('pipeline:purge-staged-run still rejects a live running run', () => {
    const store = new InMemoryRunArchiveStore()
    store.beginRun({
      runId: 'r-running',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      status: 'running',
      recordingComplete: true,
    })
    expect(() => handlePurgeStagedRun(store, { runId: 'r-running' })).toThrow(/running/i)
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

  it('pipeline:purge-staged-run rejects false success when the run remains staged', () => {
    expect(() => handlePurgeStagedRun(new NonTombstoningStore(), { runId: 'r-stage' }))
      .toThrow(/did not tombstone/i)
  })
})
