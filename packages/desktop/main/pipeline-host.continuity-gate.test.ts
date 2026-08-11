import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  beginFullRun,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  invokeIpc,
  makeRuntimeStateWithSummaries,
  resetPipelineHarness,
  resolveContinuityGate,
  resolveReviseGate,
  waitForEvent,
  waitForRunCompleted,
} from './pipeline-host.test-utils'

describe('pipeline host continuity audit gate', () => {
  beforeEach(async () => {
    await resetPipelineHarness()
  })

  afterEach(async () => {
    await cleanupPipelineHarness()
  })

  it('completes the coexisting run when a blocked continuity gate is accepted then revise-approved', async () => {
    const { runtime, codexStore } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      continuityAuditIntervalChapters: 1,
    })
    // beginFullRun reads book.codexStore.list() for planner NarrativeReadModel.
    expect(codexStore.list()).toEqual([])
    runtime.onAgent('auditor-consistency', () => ({
      content: JSON.stringify({
        issues: [makeBlockingContinuityIssue()],
        summary: 'continuity issue found',
      }),
      sessionId: 'continuity-blocked',
      tokens: { prompt: 1, completion: 1 },
      cost: 0.001,
    }))

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId && payload.continuitySettled === false,
    )
    await expect(resolveReviseGate({ runId, chapter: 1, action: 'skip' })).rejects.toThrow(/continuity/i)
    const gate = await waitForEvent(
      'event:continuity-audit-gate',
      (payload) => payload.runId === runId && payload.pending !== undefined,
    )

    expect(gate).toMatchObject({
      runId,
      chapter: 1,
      phase: 'awaiting_decisions',
    })
    await resolveContinuityGate({
      runId, chapter: 1,
      action: 'accept-issue',
      issueId: 'ci-block',
      note: 'author accepts the risk',
    })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId && payload.continuitySettled === true,
    )
    await resolveContinuityGate({ runId, chapter: 1, action: 'approve' })
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })

    await expect(waitForRunCompleted(runId)).resolves.toMatchObject({
      runId,
      chapter: 1,
    })
  })

  it('completes the coexisting run when a failed continuity gate is skipped once then revise-approved', async () => {
    const { runtime } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      continuityAuditIntervalChapters: 1,
    })
    runtime.onAgent('auditor-consistency', () => ({
      content: 'not valid JSON',
      sessionId: 'continuity-failed',
      tokens: { prompt: 1, completion: 1 },
      cost: 0.001,
    }))

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId && payload.continuitySettled === false,
    )
    await expect(resolveReviseGate({ runId, chapter: 1, action: 'skip' })).rejects.toThrow(/continuity/i)
    const gate = await waitForEvent(
      'event:continuity-audit-gate',
      (payload) => payload.runId === runId && payload.pending !== undefined,
    )

    expect(gate.pending).toMatchObject({
      failureClass: 'invalid_json',
      chapterRange: { from: 1, to: 1 },
    })
    await resolveContinuityGate({
      runId, chapter: 1,
      action: 'skip-once',
      reason: 'continue this chapter',
    })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId && payload.continuitySettled === true,
    )
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })

    await expect(waitForRunCompleted(runId)).resolves.toMatchObject({
      runId,
      chapter: 1,
    })
  })

  it('accepts a pending interval suggestion through continuity IPC', async () => {
    const current = await createCurrentPipelineBook({
      initialState: {
        ...makeRuntimeStateWithSummaries([]),
        consecutiveContinuityPasses: 3,
        continuityIntervalSuggestions: [
          {
            id: 'cis-1',
            kind: 'continuity_interval_suggestion',
            status: 'pending',
            triggerPasses: 3,
            currentIntervalChapters: 10,
            suggestedIntervalChapters: 20,
            createdAt: '2026-06-06T00:00:00.000Z',
          },
        ],
      },
      continuityAuditIntervalChapters: 10,
    })

    await expect(invokeIpc('continuity:get-state', undefined)).resolves.toMatchObject({
      consecutiveContinuityPasses: 3,
      continuityIntervalSuggestions: [{ id: 'cis-1', status: 'pending' }],
    })

    const next = await invokeIpc('continuity:resolve-interval-suggestion', {
      suggestionId: 'cis-1',
      action: 'accept',
    })

    expect(next).toMatchObject({
      consecutiveContinuityPasses: 0,
      continuityIntervalOverride: 20,
      continuityIntervalSuggestions: [{ id: 'cis-1', status: 'accepted' }],
    })
    expect(current.pipeline.runtimeState().continuityIntervalOverride).toBe(20)
  })
})

function makeBlockingContinuityIssue(): Record<string, unknown> {
  return {
    id: 'ci-block',
    severity: 'block',
    kind: 'missing_transition',
    title: 'Missing transition',
    description: 'A state change lacks an on-page bridge.',
    evidence: [{ chapter: 1, source: 'summary', quote: 'jump' }],
    suggestedAction: 'Accept or rewrite the transition.',
  }
}
