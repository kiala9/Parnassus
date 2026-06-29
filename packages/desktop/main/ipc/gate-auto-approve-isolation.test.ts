import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  beginFullRun,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  eventPayloads,
  makeRuntimeStateWithSummaries,
  resetPipelineHarness,
  resolveReviseGate,
  waitForEvent,
  waitForRunCompleted,
} from '../pipeline-host.test-utils'

describe('autoApprove paths do not double-fire gate resolvers (SP-B Task 3)', () => {
  beforeEach(async () => {
    await resetPipelineHarness()
  })

  afterEach(async () => {
    await cleanupPipelineHarness()
  })

  it('a run reaching consolidation auto-approve resolves its gate exactly once and completes without double-fire', async () => {
    // Seed 10 contiguous summaries so consolidation auto-approve triggers
    // when chapter 11 completes (mirrors pipeline-host.consolidate.test.ts).
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      initialChapter: 10,
    })

    const { runId } = await beginFullRun({ chapter: 11, tag: 'buildup' })

    // Drive through the revise gate (skip) so the run proceeds to
    // consolidation, which triggers autoApprove.
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, action: 'skip' })

    // The run must complete — if autoApprove double-fired the resolver map
    // (e.g. consolidation autoApprove re-entering continuity gate resolve),
    // the run would hang or throw "resolver already cleared".
    await waitForRunCompleted(runId)

    // autoApprove broadcast exists for consolidation — proves the autoApprove
    // path executed.
    const autoApproved = eventPayloads('event:gate-auto-approved')
    expect(autoApproved.map((p) => p.gate)).toContain('consolidation')

    // No error events indicating a double-fire / resolver collision.
    // A double-fire would surface as event:run-error or a duplicate
    // event:gate-auto-approved for the same gate.
    const runErrors = eventPayloads('event:run-error').filter(
      (p) => p.runId === runId,
    )
    expect(runErrors).toHaveLength(0)

    // consolidation auto-approve fires exactly once (not twice).
    const consolidationApprovals = autoApproved.filter(
      (p) => p.gate === 'consolidation',
    )
    expect(consolidationApprovals).toHaveLength(1)
  })

  it('a run with a clean continuity gate (auto-approved) does not re-fire the continuity resolver', async () => {
    // When continuity audit passes cleanly, it is auto-approved. This test
    // verifies that auto-approval does not collide with the gate resolver
    // map — the run completes normally without a second resolve attempt.
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      continuityAuditIntervalChapters: 1,
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, action: 'skip' })
    await waitForRunCompleted(runId)

    // If the continuity auto-approve double-fired the resolver, the run
    // would not reach completed. Reaching here = no double-fire.
    const completed = eventPayloads('event:run-completed').filter(
      (p) => p.runId === runId,
    )
    expect(completed).toHaveLength(1)

    // No run errors.
    const runErrors = eventPayloads('event:run-error').filter(
      (p) => p.runId === runId,
    )
    expect(runErrors).toHaveLength(0)
  })
})
