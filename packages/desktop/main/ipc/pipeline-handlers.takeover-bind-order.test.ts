// @vitest-environment node
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildWriterContextRunGenesisAuthorityV0,
  FsRunArchiveStore,
  type RunArchiveStore,
} from '@muses/writing-core'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import {
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  invokeIpc,
  resetPipelineHarness,
} from '../pipeline-host.test-utils'

beforeEach(() => resetPipelineHarness())
afterEach(() => cleanupPipelineHarness())

type ProbeStore = RunArchiveStore & {
  readonly order: string[]
}

function probeArchiveStore(rootDir: string): ProbeStore {
  const inner = new FsRunArchiveStore({ rootDir })
  const order: string[] = []
  return new Proxy(inner, {
    get(target, property, receiver) {
      if (property === 'order') return order
      if (property === 'readCheckpoints') {
        return (runId: string) => {
          order.push(`checkpoints:${runId}`)
          return target.readCheckpoints(runId)
        }
      }
      if (property === 'readCheckpointProduct') {
        return (runId: string, productRef: string) => {
          order.push(`product:${runId}:${productRef}`)
          return target.readCheckpointProduct(runId, productRef)
        }
      }
      if (property === 'readMeta') {
        return (runId: string) => {
          order.push(`meta:${runId}`)
          return target.readMeta(runId)
        }
      }
      if (property === 'readLaunchGenesis') {
        return (runId: string) => {
          order.push(`genesis:${runId}`)
          return target.readLaunchGenesis(runId)
        }
      }
      const value = Reflect.get(target, property, receiver) as unknown
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value
    },
  }) as unknown as ProbeStore
}

function writeStagedWritingRun(input: {
  readonly rootDir: string
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
  readonly mode?: RunMeta['writerContextLaunchMode']
  readonly protocol?: RunMeta['runArchiveProtocol']
  readonly withGenesis?: boolean
  readonly withCheckpoints?: boolean
}): void {
  const runsDir = path.join(input.rootDir, '.swarm', 'runs', input.runId)
  const checkpointsDir = path.join(runsDir, 'checkpoints')
  mkdirSync(checkpointsDir, { recursive: true })

  const meta: RunMeta = {
    runId: input.runId,
    chapter: input.chapter,
    bookId: input.bookId,
    startedAt: 1000,
    status: 'staged',
    recordingComplete: true,
    ...(input.mode !== undefined ? { writerContextLaunchMode: input.mode } : {}),
    ...(input.protocol !== undefined ? { runArchiveProtocol: input.protocol } : {}),
    staged: {
      reason: 'manual-pause',
      phase: 'awaiting_decisions',
      message: 'probe staged gate',
      recoverable: true,
      availableActions: ['purge'],
      gateSurface: { reviseIssues: [] },
    },
  }
  writeFileSync(path.join(runsDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf-8')
  writeFileSync(path.join(runsDir, 'events.jsonl'), '', 'utf-8')

  if (input.withGenesis) {
    const genesis = buildWriterContextRunGenesisAuthorityV0({
      schemaVersion: 'writer-context-run-genesis-v0',
      runId: input.runId,
      bookId: input.bookId,
      chapter: input.chapter,
      mode: input.mode ?? 'LEGACY',
    })
    writeFileSync(
      path.join(runsDir, 'launch-genesis.json'),
      JSON.stringify(genesis, null, 2),
      'utf-8',
    )
  }

  if (input.withCheckpoints) {
    const checkpoint = {
      runId: input.runId,
      chapter: input.chapter,
      stage: 'auditing',
      agent: 'auditor',
      attempt: 1,
      status: 'completed',
      productKind: 'audit-report',
      productRef: 'checkpoints/auditing-attempt-1.json',
      startedAt: 1,
      endedAt: 1,
    }
    writeFileSync(
      path.join(checkpointsDir, 'auditing-attempt-1.json'),
      JSON.stringify({
        checkpoint,
        product: {
          reportId: `ar-${input.runId}`,
          generatedAt: '2026-08-11T00:00:00.000Z',
          chapter: input.chapter,
          passed: false,
          overallScore: 50,
          issues: [],
          summary: 'probe',
          generatedBy: {
            agent: { name: 'auditor', provider: 'test', model: 'test' },
            promptRef: 'p1',
            model: 'test',
            provider: 'test',
          },
        },
      }, null, 2),
      'utf-8',
    )
    const event: RunArchiveEvent = {
      type: 'checkpoint-written',
      t: 1,
      runId: input.runId,
      stage: 'auditing',
      attempt: 1,
      productKind: 'audit-report',
      productRef: 'checkpoints/auditing-attempt-1.json',
      status: 'completed',
    } as RunArchiveEvent
    writeFileSync(path.join(runsDir, 'events.jsonl'), `${JSON.stringify(event)}\n`, { flag: 'a' })
  }
}

describe('pipeline:takeover-staged-run bind-before-read order', () => {
  it('records zero checkpoint/product reads before successful binding, including unknown-mode candidates', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-probe' })
    const store = probeArchiveStore(book.rootDir)
    ;(book.pipeline as unknown as { runArchiveStore: RunArchiveStore }).runArchiveStore = store

    // Inadmissible first (newer): v0 protocol, mode stripped, no genesis.
    writeStagedWritingRun({
      rootDir: book.rootDir,
      runId: 'run-inadmissible',
      bookId: 'book-probe',
      chapter: 1,
      protocol: 'writer-context-launch-v0',
      withGenesis: false,
      withCheckpoints: true,
    })
    // Patch startedAt via meta rewrite so sort prefers inadmissible first.
    const inadmissibleMetaPath = path.join(
      book.rootDir,
      '.swarm',
      'runs',
      'run-inadmissible',
      'meta.json',
    )
    const inadmissible = JSON.parse(
      await (await import('node:fs/promises')).readFile(inadmissibleMetaPath, 'utf-8'),
    ) as RunMeta
    writeFileSync(
      inadmissibleMetaPath,
      JSON.stringify({ ...inadmissible, startedAt: 3000 }, null, 2),
      'utf-8',
    )

    writeStagedWritingRun({
      rootDir: book.rootDir,
      runId: 'run-legacy',
      bookId: 'book-probe',
      chapter: 1,
      mode: 'LEGACY',
      protocol: 'writer-context-launch-v0',
      withGenesis: true,
      withCheckpoints: true,
    })
    const legacyMetaPath = path.join(book.rootDir, '.swarm', 'runs', 'run-legacy', 'meta.json')
    const legacy = JSON.parse(
      await (await import('node:fs/promises')).readFile(legacyMetaPath, 'utf-8'),
    ) as RunMeta
    writeFileSync(
      legacyMetaPath,
      JSON.stringify({ ...legacy, startedAt: 2000 }, null, 2),
      'utf-8',
    )

    store.order.length = 0
    const result = await invokeIpc('pipeline:takeover-staged-run', { chapter: 1 }) as {
      runId: string
    }

    expect(result.runId).toBe('run-legacy')

    const firstCheckpoint = store.order.findIndex((entry) => entry.startsWith('checkpoints:'))
    const firstProduct = store.order.findIndex((entry) => entry.startsWith('product:'))
    const bindEvidence = store.order.findIndex(
      (entry) => entry === 'genesis:run-legacy' || entry === 'meta:run-legacy',
    )
    expect(firstCheckpoint).toBeGreaterThan(-1)
    // No checkpoint/product may precede the successful candidate's genesis/meta bind path.
    expect(bindEvidence).toBeGreaterThan(-1)
    expect(firstCheckpoint).toBeGreaterThan(bindEvidence)
    if (firstProduct >= 0) {
      expect(firstProduct).toBeGreaterThan(bindEvidence)
    }
    // The inadmissible candidate must never reach checkpoint/product reads.
    expect(store.order.some((entry) => entry === 'checkpoints:run-inadmissible')).toBe(false)
    expect(store.order.some((entry) => entry.startsWith('product:run-inadmissible:'))).toBe(false)
  })

  it('fails closed on a sole inadmissible-mode candidate with zero checkpoint/product reads', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-unknown' })
    const store = probeArchiveStore(book.rootDir)
    ;(book.pipeline as unknown as { runArchiveStore: RunArchiveStore }).runArchiveStore = store

    writeStagedWritingRun({
      rootDir: book.rootDir,
      runId: 'run-inadmissible',
      bookId: 'book-unknown',
      chapter: 2,
      protocol: 'writer-context-launch-v0',
      withGenesis: false,
      withCheckpoints: true,
    })

    store.order.length = 0
    await expect(invokeIpc('pipeline:takeover-staged-run', { chapter: 2 }))
      .rejects.toThrow(/ABORTED_RESTART_REQUIRED/)

    expect(store.order.some((entry) => entry.startsWith('checkpoints:'))).toBe(false)
    expect(store.order.some((entry) => entry.startsWith('product:'))).toBe(false)
  })
})
