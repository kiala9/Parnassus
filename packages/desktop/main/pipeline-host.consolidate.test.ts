import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import type { ConsolidatorInput } from '@muses/writing-agents'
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
} from './pipeline-host.test-utils'

describe('pipeline host consolidation window', () => {
  beforeEach(async () => {
    await resetPipelineHarness()
  })

  afterEach(async () => {
    await cleanupPipelineHarness()
  })

  it('consolidates the first contiguous buffer-10 window', async () => {
    const book = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      initialChapter: 10,
    })
    const consolidateInputs: ConsolidatorInput[] = []
    const originalConsolidate = book.pipeline.consolidate.bind(book.pipeline)
    vi.spyOn(book.pipeline, 'consolidate').mockImplementation(
      async (input: unknown) => {
        consolidateInputs.push(input as ConsolidatorInput)
        return originalConsolidate(input)
      },
    )
    const approveConsolidationCalls: string[] = []
    const originalApproveConsolidation =
      book.pipeline.approveConsolidation.bind(book.pipeline)
    vi.spyOn(book.pipeline, 'approveConsolidation').mockImplementation(
      (decidedBy?: string) => {
        approveConsolidationCalls.push(decidedBy ?? '')
        return originalApproveConsolidation(decidedBy)
      },
    )

    const { runId } = await beginFullRun({ chapter: 11, tag: 'buildup' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)

    expect(consolidateInputs).toHaveLength(1)
    expect(consolidateInputs[0]).toMatchObject({
      rangeStart: 1,
      rangeEnd: 10,
    })
    expect(approveConsolidationCalls).toEqual(['system'])
    expect(
      eventPayloads('event:gate-auto-approved').map((payload) => payload.gate),
    ).toContain('consolidation')
  })

  it('skips consolidation when no contiguous buffer-10 window exists', async () => {
    const book = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([1, 2, 3, 4, 5, 7, 8, 9, 10, 11]),
      initialChapter: 11,
    })
    const consolidateSpy = vi.spyOn(book.pipeline, 'consolidate')

    const { runId } = await beginFullRun({ chapter: 12, tag: 'buildup' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)

    expect(consolidateSpy).not.toHaveBeenCalled()
    expect(
      eventPayloads('event:gate-auto-approved').map((payload) => payload.gate),
    ).not.toContain('consolidation')
    expect(
      eventPayloads('event:log')
        .filter((p): p is Extract<typeof p, { kind: 'text' }> => p.kind === 'text')
        .map((p) => p.text),
    ).toContain(
      'consolidate skipped: no contiguous 10-window in unconsolidated summaries',
    )
  })
})
