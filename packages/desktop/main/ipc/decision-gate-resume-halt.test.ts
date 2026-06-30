import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  resetPipelineHarness,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  invokeIpc,
  eventPayloads,
  phaseEvents,
  waitForEvent,
  llmRequests,
  makeRuntimeStateWithSummaries,
} from '../pipeline-host.test-utils'
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { RunMeta, RunArchiveEvent } from '@muses/writing-contracts'
import type { RunArchiveStore } from '@muses/writing-core'

beforeEach(() => resetPipelineHarness())
afterEach(() => cleanupPipelineHarness())

function makeAuditReport(runId: string, chapter: number) {
  return {
    reportId: `ar-${runId}`,
    generatedAt: '2026-06-29T00:00:00.000Z',
    chapter,
    passed: false,
    overallScore: 93,
    issues: [
      { id: 'i1', severity: 'warn', dimension: 'prose-surface', description: 'issue 1' },
      { id: 'i2', severity: 'warn', dimension: 'structural', description: 'issue 2' },
    ],
    summary: '2 warnings',
    generatedBy: { agent: { name: 'auditor', provider: 'test', model: 'test' }, promptRef: 'p1', model: 'test', provider: 'test' },
  }
}

/**
 * Writes a staged run parked at `awaiting_decisions` the way a real
 * user-cancelled (大CA / continuity-audit-due) chapter looks BEFORE approval:
 * plan + composer-context + chapter-draft + audit-report exist, but
 * extractor-output / reconciler-proposal DO NOT (those are produced only in
 * the post-approve path). puma's earlier repro wrote the extract/reconcile
 * checkpoints too — which MASKS the forward-run (the approve path then skips
 * extract/reconcile because currentProposal is already defined).
 */
function writeStagedDecisionGateRun(
  rootDir: string,
  runId: string,
  chapter: number,
  bookId: string,
  opts: { includeExtractReconcile?: boolean } = {},
) {
  const runsDir = path.join(rootDir, '.swarm', 'runs', runId)
  const checkpointsDir = path.join(runsDir, 'checkpoints')
  mkdirSync(runsDir, { recursive: true })
  mkdirSync(checkpointsDir, { recursive: true })

  const meta: RunMeta = {
    runId,
    chapter,
    bookId,
    startedAt: 1000,
    status: 'staged',
    recordingComplete: true,
    staged: {
      reason: 'manual-pause',
      phase: 'awaiting_decisions',
      message: 'app closed at decision gate',
      recoverable: true,
      availableActions: ['purge'],
    },
  }
  writeFileSync(path.join(runsDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf-8')

  const writeCheckpoint = (
    stage: string,
    agent: string,
    productKind: string,
    productRef: string,
    productJson: unknown,
    attempt = 1,
  ) => {
    const checkpoint = {
      runId,
      chapter,
      stage,
      agent,
      attempt,
      status: 'completed',
      productKind,
      productRef,
      startedAt: attempt,
      endedAt: attempt,
    }
    const envelope = { checkpoint, product: productJson }
    const safeRef = productRef.replace(/^checkpoints\//, '')
    writeFileSync(path.join(checkpointsDir, safeRef), JSON.stringify(envelope, null, 2), 'utf-8')

    const event: RunArchiveEvent = {
      type: 'checkpoint-written',
      t: attempt,
      runId,
      stage,
      attempt,
      productKind,
      productRef,
      status: 'completed',
    } as RunArchiveEvent
    writeFileSync(path.join(runsDir, 'events.jsonl'), JSON.stringify(event) + '\n', { flag: 'a' })
  }

  writeCheckpoint('planning', 'planner', 'plan', 'checkpoints/planning-attempt-1.json', { body: 'memo' })
  writeCheckpoint('composing', 'composer', 'composer-context', 'checkpoints/composing-attempt-1.json', {
    sources: [],
    assembledContext: 'ctx',
  })
  writeCheckpoint('writing', 'writer', 'chapter-draft', 'checkpoints/writing-attempt-1.json', {
    chapterTitle: 'T',
    chapterText: '正文'.repeat(50),
  })
  // NOTE: deliberately NO extractor-output / reconciler-proposal — that is the
  // real pre-approve shape for a continuity-audit-due chapter.
  if (opts.includeExtractReconcile) {
    writeCheckpoint('extracting', 'extractor', 'extractor-output', 'checkpoints/extracting-attempt-1.json', {})
    writeCheckpoint('reconciling', 'reconciler', 'reconciler-proposal', 'checkpoints/reconciling-attempt-1.json', {
      proposalId: 'rp1',
      jsonDelta: { chapter, summaryAppends: [], notes: [] },
    })
  }
  writeCheckpoint('auditing', 'auditor', 'audit-report', 'checkpoints/auditing-attempt-1.json',
    makeAuditReport(runId, chapter))

  const runStagedEvent: RunArchiveEvent = {
    type: 'run-staged',
    t: 2000,
    runId,
    ...meta.staged!,
  } as RunArchiveEvent
  writeFileSync(path.join(runsDir, 'events.jsonl'), JSON.stringify(runStagedEvent) + '\n', { flag: 'a' })
}

async function takeoverAndSettle(runId: string) {
  const result = await invokeIpc('pipeline:takeover-staged-run', { chapter: 1 })
  await waitForEvent('event:revise-gate-pending', (p) => p.runId === runId)
  // Let the continuity sidecar (auditor-consistency, runs because CA is due)
  // make its LLM call and let any CA-pass auto-release cascade fire before we
  // assert. The sidecar call is deterministic here (interval=1).
  const deadline = Date.now() + 3000
  while (Date.now() < deadline && !llmRequests().some((r) => r.agent === 'auditor-consistency')) {
    await new Promise((r) => setTimeout(r, 5))
  }
  // drain microtasks/timers so a forward-run (if any) becomes observable
  await new Promise((r) => setTimeout(r, 60))
  return result
}

describe('decision-gate takeover resume halts at gate (not forward-run)', () => {
  it('on a continuity-audit-due chapter with no extract/reconcile checkpoints, takeover halts at the revise gate and does NOT forward-run', async () => {
    const book = await createCurrentPipelineBook({
      bookId: 'book-test',
      continuityAuditIntervalChapters: 1,
      initialState: makeRuntimeStateWithSummaries([]),
    })

    const FsRunArchiveStore = (await import('@muses/writing-core')).FsRunArchiveStore as unknown as {
      new (opts: { rootDir: string }): RunArchiveStore
    }
    const runArchiveStore = new FsRunArchiveStore({ rootDir: book.rootDir })
    ;(book.pipeline as unknown as { runArchiveStore: RunArchiveStore }).runArchiveStore = runArchiveStore

    const runId = 'gate-resume-test'
    writeStagedDecisionGateRun(book.rootDir, runId, 1, 'book-test')

    const result = await takeoverAndSettle(runId)

    expect(result).toMatchObject({ runId, phase: 'awaiting_decisions' })

    const agents = llmRequests().map((r) => r.agent)
    const phases = phaseEvents()
    const completed = eventPayloads('event:run-completed').filter((p) => p.runId === runId)
    const errored = eventPayloads('event:run-error').filter((p) => p.runId === runId)

    // HALT contract: the user is back at the revise gate to decide. Nothing
    // downstream of the gate may run without a user decision.
    expect(agents).not.toContain('extractor')
    expect(agents).not.toContain('reconciler')
    expect(phases).not.toContain('extracting')
    expect(phases).not.toContain('reconciling')
    expect(phases).not.toContain('applying')
    expect(completed).toHaveLength(0)
    expect(errored).toHaveLength(0)

    // The gate must be (re)published and still pending for the user.
    expect(eventPayloads('event:revise-gate-pending').some((p) => p.runId === runId)).toBe(true)
  })

  it('FAITHFUL: drive a real run to the gate, user-abort to stage it (real in-memory + on-disk state), then takeover — must halt at the gate, not forward-run', async () => {
    const book = await createCurrentPipelineBook({
      bookId: 'book-faithful',
      continuityAuditIntervalChapters: 1,
      initialState: makeRuntimeStateWithSummaries([]),
    })

    const FsRunArchiveStore = (await import('@muses/writing-core')).FsRunArchiveStore as unknown as {
      new (opts: { rootDir: string }): RunArchiveStore
    }
    const runArchiveStore = new FsRunArchiveStore({ rootDir: book.rootDir })
    ;(book.pipeline as unknown as { runArchiveStore: RunArchiveStore }).runArchiveStore = runArchiveStore

    // 1. Drive a REAL chapter run to the decision gate (produces authentic
    //    checkpoints + leaves the pipeline at awaiting_decisions in-memory).
    const begin = await invokeIpc('pipeline:begin-chapter-full-run', {
      chapter: 1,
      tag: 'opening',
    } as never) as { runId: string }
    const runId = begin.runId
    await waitForEvent('event:revise-gate-pending', (p) => p.runId === runId)

    // Baseline: in the continuity-audit-due (大CA) flow, extract/reconcile have
    // NOT run yet at the gate.
    const extractBefore = llmRequests().filter((r) => r.agent === 'extractor').length
    const reconcileBefore = llmRequests().filter((r) => r.agent === 'reconciler').length
    const sidecarBefore = llmRequests().filter((r) => r.agent === 'auditor-consistency').length

    // 2. User cancels at the gate → runFullChapter self-stages as
    //    'user-cancelled' at awaiting_decisions (real RunMeta + checkpoints).
    await invokeIpc('pipeline:abort', undefined as never)
    const stageDeadline = Date.now() + 5000
    while (Date.now() < stageDeadline) {
      let status: string | undefined
      try { status = runArchiveStore.readMeta(runId).status } catch { status = undefined }
      if (status === 'staged') break
      await new Promise((r) => setTimeout(r, 5))
    }
    expect(runArchiveStore.readMeta(runId).status).toBe('staged')
    expect(runArchiveStore.readMeta(runId).staged?.phase).toBe('awaiting_decisions')

    // clear the captured events so post-takeover assertions are unambiguous
    const completedBefore = eventPayloads('event:run-completed').filter((p) => p.runId === runId).length

    // 3. Takeover the staged run on the SAME pipeline instance (== composer 继续).
    const result = await invokeIpc('pipeline:takeover-staged-run', { chapter: 1 } as never) as {
      runId: string
      phase: string
    }
    expect(result).toMatchObject({ runId, phase: 'awaiting_decisions' })

    await waitForEvent('event:revise-gate-pending', (p) => p.runId === runId)
    // let the continuity sidecar settle + any CA-pass cascade fire
    const sidecarDeadline = Date.now() + 3000
    while (Date.now() < sidecarDeadline && !llmRequests().some((r) => r.agent === 'auditor-consistency')) {
      await new Promise((r) => setTimeout(r, 5))
    }
    await new Promise((r) => setTimeout(r, 60))

    // TEETH: the takeover genuinely re-exercised the continuity-audit-due
    // decision-gate-resume path (the sidecar fired again). If this is 0, the
    // test wouldn't be exercising the suspected forward-run trigger at all.
    const sidecarAfter = llmRequests().filter((r) => r.agent === 'auditor-consistency').length
    expect(sidecarAfter).toBeGreaterThan(sidecarBefore)

    // HALT contract: takeover must NOT push the run forward past the gate.
    const extractAfter = llmRequests().filter((r) => r.agent === 'extractor').length
    const reconcileAfter = llmRequests().filter((r) => r.agent === 'reconciler').length
    const completedAfter = eventPayloads('event:run-completed').filter((p) => p.runId === runId).length

    expect(extractAfter).toBe(extractBefore)
    expect(reconcileAfter).toBe(reconcileBefore)
    expect(completedAfter).toBe(completedBefore)
    expect(runArchiveStore.readMeta(runId).status).not.toBe('aborted')
  })
})
