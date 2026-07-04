import { describe, expect, it } from 'vitest'
import type { PipelineDraftEvent } from '@muses/writing-core'
import { bridgeDraftEventsToRecorder } from './draft-event-bridge.js'

function makeRecorder() {
  const draftAttempts: unknown[] = []
  const editOps: Array<Record<string, unknown>> = []
  return {
    recorder: {
      draftAttempt: (input: unknown) => draftAttempts.push(input),
      editOp: (input: unknown) => editOps.push(input as Record<string, unknown>),
    },
    draftAttempts,
    editOps,
  }
}

function workingAttempt(attemptId: string): PipelineDraftEvent {
  return {
    kind: 'draft-attempt',
    chapter: 3,
    attemptId,
    parentAttemptId: 'attempt-root',
    parentRevision: 'sha256:parent',
    agent: 'reviser',
    stage: 'revising',
    status: 'working',
    issueIds: ['i1'],
  }
}

function editOp(opId: string): PipelineDraftEvent {
  return {
    kind: 'edit-op',
    attemptId: 'attempt-rev',
    opId,
    state: 'applied',
    tool: 'replace_range',
    issueIds: ['i1'],
    summary: '收紧第二段',
    range: { baselineRevision: 'sha256:base', charStart: 0, charEnd: 5, lineStart: 1, lineEnd: 1 },
    oldSnippet: '旧',
    newSnippet: '新',
    stats: { added: 1, removed: 1 },
  }
}

describe('bridgeDraftEventsToRecorder', () => {
  it('maps draft-attempt events and drops undefined optionals', () => {
    const { recorder, draftAttempts } = makeRecorder()
    const bridge = bridgeDraftEventsToRecorder(recorder)

    bridge({
      kind: 'draft-attempt',
      chapter: 3,
      attemptId: 'attempt-w1',
      revision: 'sha256:writer',
      agent: 'writer',
      stage: 'writing',
      status: 'committed',
      issueIds: [],
    })

    expect(draftAttempts).toHaveLength(1)
    const event = draftAttempts[0] as Record<string, unknown>
    expect(event).toMatchObject({
      chapter: 3,
      attemptId: 'attempt-w1',
      revision: 'sha256:writer',
      agent: 'writer',
      stage: 'writing',
      status: 'committed',
    })
    expect('parentAttemptId' in event).toBe(false)
    expect('reason' in event).toBe(false)
  })

  it('increments the attempt counter per working reviser attempt and stamps edit-ops with it', () => {
    const { recorder, editOps } = makeRecorder()
    const bridge = bridgeDraftEventsToRecorder(recorder)

    bridge(workingAttempt('attempt-r1'))
    bridge(editOp('op-1'))
    bridge(workingAttempt('attempt-r2'))
    bridge(editOp('op-2'))
    bridge(editOp('op-3'))

    expect(editOps.map((op) => op.attempt)).toEqual([1, 2, 2])
    expect(editOps[0]).toMatchObject({
      stage: 'revising',
      agent: 'reviser',
      opId: 'op-1',
      state: 'applied',
      tool: 'replace_range',
      range: { baselineRevision: 'sha256:base', charStart: 0, charEnd: 5 },
      stats: { added: 1, removed: 1 },
    })
  })

  it('defaults edit-op attempt to 1 when no working attempt was seen', () => {
    const { recorder, editOps } = makeRecorder()
    const bridge = bridgeDraftEventsToRecorder(recorder)

    bridge(editOp('op-orphan'))

    expect(editOps[0]?.attempt).toBe(1)
    expect('error' in (editOps[0] ?? {})).toBe(false)
  })

  it('passes failure reason + error payloads through', () => {
    const { recorder, draftAttempts, editOps } = makeRecorder()
    const bridge = bridgeDraftEventsToRecorder(recorder)

    bridge({
      kind: 'draft-attempt',
      chapter: 3,
      attemptId: 'attempt-r1',
      parentAttemptId: 'attempt-root',
      parentRevision: 'sha256:parent',
      agent: 'reviser',
      stage: 'revising',
      status: 'failed',
      issueIds: ['i1'],
      reason: 'empty_final_text: final text is empty',
    })
    bridge({
      kind: 'edit-op',
      attemptId: 'attempt-r1',
      opId: 'err-call-9',
      state: 'failed',
      tool: 'delete',
      issueIds: [],
      summary: '',
      // old_text_mismatch: stale_baseline no longer exists (edit-op re-anchoring);
      // this test only verifies opaque error pass-through, code value is arbitrary.
      error: { code: 'old_text_mismatch', message: 'anchor not found' },
    })

    expect(draftAttempts[0]).toMatchObject({ status: 'failed', reason: expect.stringContaining('empty_final_text') })
    expect(editOps[0]).toMatchObject({ state: 'failed', error: { code: 'old_text_mismatch' } })
  })
})
