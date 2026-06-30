import { describe, it, expect } from 'vitest'
import { resolveRunReviewEntry } from './resolve-run-review-entry'
import type { LiveRun } from '../../../shared/ipc-contract'
import type { RunIndexEntry } from '@muses/writing-contracts'

// Typed fixtures — NO `as any` (momo + puma M3). LiveRun identity is `id` (LiveRunBase.id), not `runId`.
const liveReviseBlocked = { id: 'r1', type: 'revise', bookId: 'b1', chapter: 5, startedAt: 10, status: 'blocked' } satisfies LiveRun
const liveContNoCh = { id: 'r2', type: 'continuity-audit', bookId: 'b1', startedAt: 11, status: 'blocked' } satisfies LiveRun
const livePlannerNoCh = { id: 'r3', type: 'outline-planner', bookId: 'b1', mode: 'volume-expand', startedAt: 12, status: 'running' } satisfies LiveRun

// trivial test builder (puma m1) — RunIndexEntry required = runId/bookId/chapter/startedAt/status (staged? optional):
const makeRunIndexEntry = (e: Pick<RunIndexEntry, 'runId' | 'bookId' | 'chapter' | 'startedAt' | 'status'>): RunIndexEntry => ({ ...e })
const idxR2 = makeRunIndexEntry({ runId: 'r2', bookId: 'b1', chapter: 7, startedAt: 11, status: 'completed' })

describe('resolveRunReviewEntry', () => {
  it('resolves chapter + passes source status from useRuns index (canonical)', () => {
    expect(resolveRunReviewEntry('r2', [idxR2], [])).toMatchObject({ runId: 'r2', chapter: 7, status: 'completed' })
  })

  it('falls back to liveRuns when not indexed, mapping blocked→staged (gate semantic, puma I1)', () => {
    expect(resolveRunReviewEntry('r1', [], [liveReviseBlocked])).toMatchObject({ runId: 'r1', chapter: 5, status: 'staged' })
  })

  it('returns null for continuity-audit with no chapter (not indexed)', () => {
    expect(resolveRunReviewEntry('r2', [], [liveContNoCh])).toBeNull()
  })

  it('returns null for a chapter-less variant (outline-planner) — type-narrowing (puma M3)', () => {
    expect(resolveRunReviewEntry('r3', [], [livePlannerNoCh])).toBeNull()
  })
})
