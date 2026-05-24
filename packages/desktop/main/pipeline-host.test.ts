import { existsSync } from 'node:fs'
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  ORIGINAL_WRITER_TEXT,
  beginFullRun,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  eventPayloads,
  phaseEvents,
  readChapterText,
  resetPipelineHarness,
  resolveReviseGate,
  waitForEvent,
  waitForRunCompleted,
} from './pipeline-host.test-utils'

describe('pipeline host full chapter run', () => {
  beforeEach(async () => {
    await resetPipelineHarness()
  })

  afterEach(async () => {
    await cleanupPipelineHarness()
  })

  it('runs the skip-revise branch and saves the writer draft', async () => {
    const { rootDir } = await createCurrentPipelineBook()

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, action: 'skip' })
    const completed = await waitForRunCompleted(runId)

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
      'applying',
      'completed',
    ])

    const approvedGates = eventPayloads('event:gate-auto-approved')
      .filter((payload) => payload.runId === runId)
      .map((payload) => payload.gate)
    expect(approvedGates).toEqual([
      'book-bible',
      'plan',
      'chapter-proposal',
    ])
    expect(approvedGates).not.toContain('consolidation')

    const saved = eventPayloads('event:chapter-saved').at(-1)
    expect(saved).toMatchObject({ chapter: 1 })
    expect(saved?.path).toBe(completed.chapterPath)
    expect(saved?.path ? existsSync(saved.path) : false).toBe(true)
    await expect(readChapterText(rootDir, 1)).resolves.toBe(
      ORIGINAL_WRITER_TEXT,
    )

    expect(completed.chapter).toBe(1)
    expect(completed.totalTokens.prompt).toBeGreaterThan(0)
    expect(completed.totalTokens.completion).toBeGreaterThan(0)
    expect(completed.totalCostUsd).toBeGreaterThan(0)
  })
})
