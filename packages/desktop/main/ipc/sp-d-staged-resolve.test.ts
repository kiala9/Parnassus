import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  resetPipelineHarness,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  invokeIpc,
  eventPayloads,
  waitForEvent,
  waitForRunCompleted,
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
 * Writes a staged run parked at `awaiting_decisions` with a gateSurface,
 * the way a user-cancelled chapter looks: plan + composer-context +
 * chapter-draft + audit-report exist. The gateSurface has a revise-gate
 * payload so the authority predicate can verify the pending gate.
 */
function writeStagedGateRun(
  rootDir: string,
  runId: string,
  chapter: number,
  bookId: string,
) {
  const runsDir = path.join(rootDir, '.swarm', 'runs', runId)
  const checkpointsDir = path.join(runsDir, 'checkpoints')
  mkdirSync(runsDir, { recursive: true })
  mkdirSync(checkpointsDir, { recursive: true })

  const gateSurface = {
    runId,
    chapter,
    auditReport: {
      moduleResults: [],
      totalIssues: 2,
      passed: false,
      overallScore: 93,
      severityCounts: { block: 0, warn: 2, info: 0 },
    },
    reviseIssues: [
      { id: 'i1', severity: 'warn', dimension: 'prose-surface', description: 'issue 1' },
      { id: 'i2', severity: 'warn', dimension: 'structural', description: 'issue 2' },
    ],
    suggestedReviseMode: 'instruct',
    storyConflictWarnings: [],
    riskBrief: { riskLevel: 'low', reasons: [] },
    continuitySettled: true,
    continuityAuditDue: false,
  }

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
      availableActions: ['resume', 'release'],
      gateSurface,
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

describe('SP-D P2 staged resolve integration (Fatal1 — fusion takeover)', () => {
  it('staged run: resolve-revise-gate(skip) triggers fusion takeover and pipeline runs to completion', async () => {
    const book = await createCurrentPipelineBook({
      bookId: 'book-staged',
      initialState: makeRuntimeStateWithSummaries([]),
      continuityAuditIntervalChapters: 999,
    })

    const FsRunArchiveStore = (await import('@muses/writing-core')).FsRunArchiveStore as unknown as {
      new (opts: { rootDir: string }): RunArchiveStore
    }
    const runArchiveStore = new FsRunArchiveStore({ rootDir: book.rootDir })
    ;(book.pipeline as unknown as { runArchiveStore: RunArchiveStore }).runArchiveStore = runArchiveStore

    const runId = 'staged-resolve-test'
    writeStagedGateRun(book.rootDir, runId, 1, 'book-staged')

    // Bind the pipeline in the registry (as if the run had been live before staging).
    const { getLiveRunsRegistry } = await import('./pipeline-handlers')
    getLiveRunsRegistry().bindPipeline(runId, book.pipeline, 'book-staged')

    // Resolve the staged gate directly (no takeover first).
    await invokeIpc('pipeline:resolve-revise-gate', { runId, action: 'skip' })

    // The fusion takeover should have launched a recovery run that reaches
    // the gate, consumes the seeded 'skip' decision, and continues to completion.
    await waitForRunCompleted(runId)

    // Verify the run completed (not stuck, not errored).
    const completed = eventPayloads('event:run-completed').filter((p) => p.runId === runId)
    expect(completed).toHaveLength(1)

    const errors = eventPayloads('event:run-error').filter((p) => p.runId === runId)
    expect(errors).toHaveLength(0)
  })
})
