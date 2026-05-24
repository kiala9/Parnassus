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

  it('runs revise once, re-derives audit state, and saves revised text', async () => {
    const { rootDir } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, action: 'run' })
    await waitForRunCompleted(runId)

    expect(eventPayloads('event:revise-gate-pending')).toHaveLength(1)
    expect(phaseEvents()).toEqual([
      'awaiting_plan',
      'planning',
      'awaiting_plan_review',
      'awaiting_compose',
      'composing',
      'awaiting_write',
      'writing',
      'awaiting_review',
      'awaiting_extract',
      'extracting',
      'awaiting_reconcile',
      'reconciling',
      'awaiting_audit',
      'auditing',
      'awaiting_decisions',
      'awaiting_revise',
      'revising',
      'awaiting_review',
      'awaiting_extract',
      'extracting',
      'awaiting_reconcile',
      'reconciling',
      'awaiting_audit',
      'auditing',
      'awaiting_decisions',
      'applying',
      'completed',
    ])

    const savedText = await readChapterText(rootDir, 1)
    expect(savedText).toBe(REVISED_WRITER_TEXT)
    expect(savedText).not.toBe(ORIGINAL_WRITER_TEXT)

    const approvedGates = eventPayloads('event:gate-auto-approved')
      .filter((payload) => payload.runId === runId)
      .map((payload) => payload.gate)
    expect(approvedGates).toEqual([
      'plan',
      'chapter-proposal',
    ])
  })
})
