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
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })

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

    // plan auto-approve also fires exactly once (pipeline-handlers.ts:4270).
    const planApprovals = autoApproved.filter((p) => p.gate === 'plan')
    expect(planApprovals).toHaveLength(1)

    // chapter-proposal auto-approve also fires exactly once
    // (pipeline-handlers.ts:5023).
    const proposalApprovals = autoApproved.filter(
      (p) => p.gate === 'chapter-proposal',
    )
    expect(proposalApprovals).toHaveLength(1)
  })

  it('smoke: a run with a clean continuity gate completes without resolver errors', async () => {
    // Smoke test: when continuity audit passes cleanly, the run should
    // complete normally. This does not assert a specific auto-approve event
    // for continuity (continuity auto-approve is implicit — no
    // event:gate-auto-approved is emitted for a clean continuity pass;
    // the gate simply doesn't block). The value is confirming no
    // resolver-collision errors surface on a clean run.
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      continuityAuditIntervalChapters: 1,
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)

    const completed = eventPayloads('event:run-completed').filter(
      (p) => p.runId === runId,
    )
    expect(completed).toHaveLength(1)

    const runErrors = eventPayloads('event:run-error').filter(
      (p) => p.runId === runId,
    )
    expect(runErrors).toHaveLength(0)
  })
})
