// boards-view.test.ts
// SYNTHETIC events — contract-constructed; replace/augment with a production
// recorder fixture after Ship 4 produces a real new-schema run (spec §11).
import { describe, it, expect } from 'vitest'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import { reduceBoardsView } from './boards-view'

const META: RunMeta = {
  runId: 'r1', chapter: 21, bookId: 'b1', startedAt: 0,
  status: 'running', recordingComplete: true,
}

const ev = {
  attemptWorking(seq: number, attemptId: string, over: Record<string, unknown> = {}): RunArchiveEvent {
    return {
      type: 'draft-attempt', t: seq, runId: 'r1', chapter: 21, attemptId, seq,
      agent: 'writer', stage: 'writing', status: 'working', issueIds: [], ...over,
    } as RunArchiveEvent
  },
  attemptCommitted(seq: number, attemptId: string, revision: string, over: Record<string, unknown> = {}): RunArchiveEvent {
    return {
      type: 'draft-attempt', t: seq, runId: 'r1', chapter: 21, attemptId, seq,
      agent: 'writer', stage: 'writing', status: 'committed', revision, issueIds: [], ...over,
    } as RunArchiveEvent
  },
  attemptFailed(seq: number, attemptId: string, reason: string, over: Record<string, unknown> = {}): RunArchiveEvent {
    return {
      type: 'draft-attempt', t: seq, runId: 'r1', chapter: 21, attemptId, seq,
      agent: 'reviser', stage: 'revising', status: 'failed', reason,
      parentRevision: 'sha256:p', issueIds: [], ...over,
    } as RunArchiveEvent
  },
}

describe('boards-view attempt rail', () => {
  it('opens a node on working and seals it in place on committed', () => {
    const view = reduceBoardsView([
      ev.attemptWorking(0, 'attempt-000001'),
      ev.attemptCommitted(1, 'attempt-000001', 'sha256:a'),
    ], META)

    expect(view.prose.legacy).toBe(false)
    expect(view.prose.attempts).toHaveLength(1)
    expect(view.prose.attempts[0]).toMatchObject({
      attemptId: 'attempt-000001', status: 'committed', revision: 'sha256:a',
      agent: 'writer', label: '稿1',
    })
    expect(view.prose.headAttemptId).toBe('attempt-000001')
  })

  it('greys failed attempts with reason and does not move the head', () => {
    const view = reduceBoardsView([
      ev.attemptWorking(0, 'attempt-000001'),
      ev.attemptCommitted(1, 'attempt-000001', 'sha256:a'),
      ev.attemptWorking(2, 'attempt-000002', { agent: 'reviser', stage: 'revising', parentAttemptId: 'attempt-000001', parentRevision: 'sha256:a' }),
      ev.attemptFailed(3, 'attempt-000002', 'guard_failed', { parentAttemptId: 'attempt-000001' }),
    ], META)

    expect(view.prose.attempts.map((a) => a.status)).toEqual(['committed', 'failed'])
    expect(view.prose.attempts[1]).toMatchObject({ reason: 'guard_failed', label: '稿2' })
    expect(view.prose.headAttemptId).toBe('attempt-000001')
  })

  it('numbers labels by rail position and a committed reviser attempt becomes head', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      ev.attemptCommitted(1, 'attempt-000002', 'sha256:b', {
        agent: 'reviser', stage: 'revising',
        parentAttemptId: 'attempt-000001', parentRevision: 'sha256:a',
      }),
    ], META)

    expect(view.prose.attempts.map((a) => a.label)).toEqual(['稿1', '稿2'])
    expect(view.prose.headAttemptId).toBe('attempt-000002')
  })
})
