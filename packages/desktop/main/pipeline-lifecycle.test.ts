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
  invokeIpc,
} from './pipeline-host.test-utils'

describe('SP-D Task 3 — pipeline lifecycle binding', () => {
  beforeEach(async () => {
    await resetPipelineHarness()
  })

  afterEach(async () => {
    await cleanupPipelineHarness()
  })

  it('binds the pipeline to runId at chapter-write run start', async () => {
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      continuityAuditIntervalChapters: 1,
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })

    const { getLiveRunsRegistry } = await import('./ipc/pipeline-handlers')
    const registry = getLiveRunsRegistry()
    const bound = registry.pipelineFor(runId)

    expect(bound).toBeDefined()
    expect(bound!.bookId).toBe('book-1')
  })

  // SP-K T3 behavior flip (supersedes the SP-D "finish does NOT unbind"
  // invariant): a COMPLETED run is read-only — no later gate resolve can
  // legitimately target it (authority rejects completed/purged), so keeping
  // the binding was pure leak. Terminal now unbinds; the card stays for
  // kanban history. Staged runs still keep their binding (gate adjudicable).
  it('pipeline binding is released after completion; card kept (SP-K T3)', async () => {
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

    const { getLiveRunsRegistry } = await import('./ipc/pipeline-handlers')
    const registry = getLiveRunsRegistry()

    expect(registry.pipelineFor(runId)).toBeUndefined()
    const card = registry.list().runs.find((r) => r.id === runId)
    expect(card).toBeDefined()
    expect(card!.status).toBe('done')
  })

  it('pipeline binding is removed when the run card is removed', async () => {
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      continuityAuditIntervalChapters: 1,
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })

    const { getLiveRunsRegistry } = await import('./ipc/pipeline-handlers')
    const registry = getLiveRunsRegistry()

    // Bound at start
    expect(registry.pipelineFor(runId)).toBeDefined()

    // Manually remove the card (simulates completed+all-gates-resolved cleanup)
    registry.remove(runId)

    // Pipeline binding is cleared by remove() (Task 1 safety net)
    expect(registry.pipelineFor(runId)).toBeUndefined()
  })

  it('double-clicking a gate resolve does not double-mutate the pipeline (idempotent via runId guard)', async () => {
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
      continuityAuditIntervalChapters: 1,
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })

    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )

    // First resolve — succeeds
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })

    // Double-click: second resolve of the same gate — must be rejected.
    // The runId guard (resolver already removed from pendingReviseGates)
    // makes this idempotent: the second call throws before reaching the
    // pipeline mutation path.
    await expect(
      resolveReviseGate({ runId, chapter: 1, action: 'skip' }),
    ).rejects.toThrow()

    // The run must still complete normally — the rejected double-click
    // must not crash the run or leave it hanging.
    await waitForRunCompleted(runId)

    // No error events from the double-click
    const runErrors = eventPayloads('event:run-error').filter(
      (p) => p.runId === runId,
    )
    expect(runErrors).toHaveLength(0)
  })
})
