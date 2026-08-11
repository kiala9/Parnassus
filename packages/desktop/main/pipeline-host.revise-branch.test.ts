import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  ORIGINAL_WRITER_TEXT,
  REVISED_WRITER_TEXT,
  beginFullRun,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  eventPayloads,
  makeRuntimeStateWithSummaries,
  phaseEvents,
  readChapterText,
  resetPipelineHarness,
  resolveReviseGate,
  waitForEvent,
  waitForRunCompleted,
} from './pipeline-host.test-utils'

describe('pipeline host full chapter run revise branch', () => {
  beforeEach(async () => {
    await resetPipelineHarness()
  })

  afterEach(async () => {
    await cleanupPipelineHarness()
  })

  // Bug 3 fix: the auto full-run revise is now audit-DRIVEN — it feeds the
  // audit's block+warn issues to the reviser (mode 'auto'). The shared test
  // harness audit is clean (no issues), so clicking "运行 Revise" has nothing
  // actionable to fix and must NOT no-op-churn the chapter (the old code
  // called the reviser in 'instruct' mode with a generic instruction and
  // silently replaced the draft). It should accept the original instead.
  // The revise-WITH-issues loop (revise + re-audit + re-gate, Bug 4) is
  // covered at the handler level in pipeline-handlers.reaudit.test.ts
  // (`Bug3:` / `Bug4:`), where the audit issues can be controlled directly.
  it('run on a clean audit accepts the original draft without no-op revising', async () => {
    const { rootDir } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, chapter: 1, action: 'run' })
    await waitForRunCompleted(runId)

    // No second SETTLED gate: with no actionable issues the loop accepts
    // immediately. (6889d251 added a non-actionable "pending" placeholder gate
    // emitted while the small-CA extraction chain is still running; the real
    // settled gate follows once the chain finishes. Filter the placeholder.)
    const settledGates = eventPayloads('event:revise-gate-pending')
      .filter((p) => p.smallCa?.status !== 'pending')
    expect(settledGates).toHaveLength(1)
    // Component 5 v4 streaming-watchdog order (normal chapters): the
    // extraction chain runs OFF the phase machine in parallel with the
    // audit — no extract/reconcile transitions; accept applies directly.
    expect(phaseEvents()).toEqual([
      'awaiting_plan',
      'planning',
      'awaiting_plan_review',
      'awaiting_compose',
      'composing',
      'awaiting_write',
      'writing',
      'awaiting_review',
      'awaiting_audit',
      'auditing',
      'awaiting_decisions',
      'applying',
      'completed',
    ])

    // No revise happened → original text is saved (not churned).
    const savedText = await readChapterText(rootDir, 1)
    expect(savedText).toBe(ORIGINAL_WRITER_TEXT)
    expect(savedText).not.toBe(REVISED_WRITER_TEXT)

    const approvedGates = eventPayloads('event:gate-auto-approved')
      .filter((payload) => payload.runId === runId)
      .map((payload) => payload.gate)
    expect(approvedGates).toEqual([
      'plan',
      'chapter-proposal',
    ])
  })
})
