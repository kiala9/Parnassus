// @vitest-environment node
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type DraftStore,
  InMemoryDraftStore,
  type RunArchiveStore,
} from '@muses/writing-core'
import type {
  CheckpointProductKind,
  RunArchiveEvent,
  RunMeta,
  StagedAction,
} from '@muses/writing-contracts'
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

type ProbeDraftStore = DraftStore & {
  readonly order: string[]
}

function probeArchiveStore(inner: RunArchiveStore, order: string[] = []): ProbeStore {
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
      if (property === 'resolveAttestedLaunchMode') {
        return (meta: RunMeta) => {
          order.push(`bind:${meta.runId}`)
          return (target as RunArchiveStore & {
            resolveAttestedLaunchMode(meta: RunMeta): unknown
          }).resolveAttestedLaunchMode(meta)
        }
      }
      const value = Reflect.get(target, property, receiver) as unknown
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value
    },
  }) as unknown as ProbeStore
}

function probeDraftStore(inner: DraftStore, order: string[]): ProbeDraftStore {
  return new Proxy(inner, {
    get(target, property, receiver) {
      if (property === 'order') return order
      if (property === 'readAttempt') {
        return (chapter: number, attemptId: string) => {
          order.push(`draft-attempt:${chapter}:${attemptId}`)
          return target.readAttempt(chapter, attemptId)
        }
      }
      const value = Reflect.get(target, property, receiver) as unknown
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value
    },
  }) as unknown as ProbeDraftStore
}

function writeStagedGateRun(input: {
  readonly store: {
    beginRun(meta: RunMeta): { ok: boolean } | void
  }
  readonly rootDir: string
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
  readonly mode?: RunMeta['writerContextLaunchMode']
  readonly protocol?: RunMeta['runArchiveProtocol']
  readonly withGenesis?: boolean
  readonly withCheckpoints?: boolean
  readonly startedAt?: number
}): void {
  if (input.withGenesis || input.protocol === 'pre-writer-context-launch-v0') {
    const outcome = input.store.beginRun({
      runId: input.runId,
      chapter: input.chapter,
      bookId: input.bookId,
      startedAt: input.startedAt ?? 1000,
      status: 'running',
      recordingComplete: true,
      ...(input.mode !== undefined ? { writerContextLaunchMode: input.mode } : {}),
      ...(input.protocol !== undefined ? { runArchiveProtocol: input.protocol } : {}),
    })
    expect(outcome === undefined || outcome.ok).toBe(true)
  } else {
    const runsDir = path.join(input.rootDir, '.swarm', 'runs', input.runId)
    mkdirSync(runsDir, { recursive: true })
    writeFileSync(path.join(runsDir, 'events.jsonl'), '', 'utf-8')
  }

  const meta: RunMeta = {
    runId: input.runId,
    chapter: input.chapter,
    bookId: input.bookId,
    startedAt: input.startedAt ?? 1000,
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
  writeFileSync(
    path.join(input.rootDir, '.swarm', 'runs', input.runId, 'meta.json'),
    JSON.stringify(meta, null, 2),
    'utf-8',
  )

  if (input.withCheckpoints) {
    const checkpointsDir = path.join(input.rootDir, '.swarm', 'runs', input.runId, 'checkpoints')
    mkdirSync(checkpointsDir, { recursive: true })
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
    writeFileSync(
      path.join(input.rootDir, '.swarm', 'runs', input.runId, 'events.jsonl'),
      `${JSON.stringify(event)}\n`,
      { flag: 'a' },
    )
  }
}

function writeCheckpoint(input: {
  readonly store: RunArchiveStore
  readonly runId: string
  readonly chapter: number
  readonly stage: string
  readonly productKind: CheckpointProductKind
  readonly product: unknown
  readonly productText?: string
}): void {
  const productRef = `checkpoints/${input.stage}-attempt-1.json`
  input.store.writeCheckpoint(input.runId, {
    checkpoint: {
      runId: input.runId,
      chapter: input.chapter,
      stage: input.stage,
      agent: input.stage,
      attempt: 1,
      status: 'completed',
      productKind: input.productKind,
      productRef,
      startedAt: 1,
      endedAt: 1,
    },
    productJson: input.product,
    ...(input.productText !== undefined ? { productText: input.productText } : {}),
  })
}

function writeStagedWorkerRun(input: {
  readonly store: ProbeStore
  readonly rootDir: string
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
  readonly phase: 'writing' | 'revising'
  readonly actions: readonly StagedAction[]
  readonly withDraft?: boolean
  readonly partialAttemptId?: string
}): void {
  const outcome = input.store.beginRun({
    runId: input.runId,
    chapter: input.chapter,
    bookId: input.bookId,
    startedAt: 1000,
    status: 'running',
    recordingComplete: true,
    writerContextLaunchMode: 'LEGACY',
    runArchiveProtocol: 'writer-context-launch-v0',
  })
  expect(outcome === undefined || outcome.ok).toBe(true)
  // beginRun does not create events.jsonl; resume/retry readEvents require it.
  writeFileSync(
    path.join(input.rootDir, '.swarm', 'runs', input.runId, 'events.jsonl'),
    '',
    'utf-8',
  )

  writeCheckpoint({
    store: input.store,
    runId: input.runId,
    chapter: input.chapter,
    stage: 'planning',
    productKind: 'plan',
    product: { body: 'memo' },
  })
  writeCheckpoint({
    store: input.store,
    runId: input.runId,
    chapter: input.chapter,
    stage: 'composing',
    productKind: 'composer-context',
    product: { phase1RequiredContext: {} },
  })
  if (input.withDraft || input.actions.includes('release') || input.phase === 'revising') {
    const chapterText = '短'.repeat(600)
    writeCheckpoint({
      store: input.store,
      runId: input.runId,
      chapter: input.chapter,
      stage: 'writing',
      productKind: 'chapter-draft',
      product: { chapterTitle: '标题', chapterText },
      productText: chapterText,
    })
  }

  const meta: RunMeta = {
    runId: input.runId,
    chapter: input.chapter,
    bookId: input.bookId,
    startedAt: 1000,
    status: 'staged',
    recordingComplete: true,
    writerContextLaunchMode: 'LEGACY',
    runArchiveProtocol: 'writer-context-launch-v0',
    staged: {
      reason: 'stage-error',
      phase: input.phase,
      message: 'probe staged worker',
      recoverable: true,
      availableActions: [...input.actions],
      ...(input.partialAttemptId !== undefined
        ? { partialAttemptId: input.partialAttemptId }
        : {}),
    },
  }
  writeFileSync(
    path.join(input.rootDir, '.swarm', 'runs', input.runId, 'meta.json'),
    JSON.stringify(meta, null, 2),
    'utf-8',
  )
}

function assertBindBeforeArchiveReads(
  store: ProbeStore,
  runId: string,
  opts?: { readonly expectDraftRead?: boolean },
): void {
  const firstCheckpoint = store.order.findIndex((entry) => entry.startsWith('checkpoints:'))
  const firstProduct = store.order.findIndex((entry) => entry.startsWith('product:'))
  const firstDraft = store.order.findIndex((entry) => entry.startsWith('draft-attempt:'))
  const bindEvidence = store.order.findIndex((entry) => entry === `bind:${runId}`)
  expect(bindEvidence).toBeGreaterThan(-1)
  expect(firstCheckpoint).toBeGreaterThan(-1)
  expect(firstCheckpoint).toBeGreaterThan(bindEvidence)
  if (firstProduct >= 0) {
    expect(firstProduct).toBeGreaterThan(bindEvidence)
  }
  if (opts?.expectDraftRead) {
    expect(firstDraft).toBeGreaterThan(-1)
    expect(firstDraft).toBeGreaterThan(bindEvidence)
  }
}

function installProbes(
  book: {
    readonly pipeline: { readonly runArchiveStore: RunArchiveStore }
  },
  opts?: { readonly draftStore?: DraftStore },
): { store: ProbeStore; draft?: ProbeDraftStore } {
  const internals = book.pipeline as unknown as {
    runArchiveStore: RunArchiveStore
    draftStore?: DraftStore
  }
  const order: string[] = []
  const store = probeArchiveStore(internals.runArchiveStore, order)
  internals.runArchiveStore = store
  const draftInner = opts?.draftStore ?? internals.draftStore
  if (draftInner === undefined) {
    return { store }
  }
  const draft = probeDraftStore(draftInner, order)
  internals.draftStore = draft
  return { store, draft }
}

async function registerRecoveryCard(input: {
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
}): Promise<void> {
  // Dynamic import after resetModules() so we hit the live handlers module.
  const { getLiveRunsRegistry } = await import('./pipeline-handlers')
  getLiveRunsRegistry().upsert({
    type: 'chapter-write',
    id: input.runId,
    bookId: input.bookId,
    chapter: input.chapter,
    status: 'running',
    startedAt: 1000,
  })
}

describe('pipeline:takeover-staged-run bind-before-read order', () => {
  it('records zero checkpoint/product reads before successful binding, including inadmissible candidates', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-probe' })
    const { store } = installProbes(book)

    // Attested but recovery-inadmissible: journal covers the run, sidecar deleted
    // so bind fails closed before any checkpoint/product read.
    writeStagedGateRun({
      store,
      rootDir: book.rootDir,
      runId: 'run-inadmissible',
      bookId: 'book-probe',
      chapter: 1,
      mode: 'FORMAL_CANARY',
      protocol: 'writer-context-launch-v0',
      withGenesis: true,
      withCheckpoints: true,
      startedAt: 3000,
    })
    rmSync(
      path.join(book.rootDir, '.swarm', 'runs', 'run-inadmissible', 'launch-genesis.json'),
      { force: true },
    )

    writeStagedGateRun({
      store,
      rootDir: book.rootDir,
      runId: 'run-legacy',
      bookId: 'book-probe',
      chapter: 1,
      mode: 'LEGACY',
      protocol: 'writer-context-launch-v0',
      withGenesis: true,
      withCheckpoints: true,
      startedAt: 2000,
    })

    store.order.length = 0
    const result = await invokeIpc('pipeline:takeover-staged-run', { chapter: 1 }) as {
      runId: string
    }

    expect(result.runId).toBe('run-legacy')

    const firstCheckpoint = store.order.findIndex((entry) => entry.startsWith('checkpoints:'))
    const firstProduct = store.order.findIndex((entry) => entry.startsWith('product:'))
    const bindEvidence = store.order.findIndex((entry) => entry === 'bind:run-legacy')
    expect(firstCheckpoint).toBeGreaterThan(-1)
    expect(bindEvidence).toBeGreaterThan(-1)
    expect(firstCheckpoint).toBeGreaterThan(bindEvidence)
    if (firstProduct >= 0) {
      expect(firstProduct).toBeGreaterThan(bindEvidence)
    }
    expect(store.order.some((entry) => entry === 'checkpoints:run-inadmissible')).toBe(false)
    expect(store.order.some((entry) => entry.startsWith('product:run-inadmissible:'))).toBe(false)
  })

  it('fails closed on a sole inadmissible-mode candidate with zero checkpoint/product reads', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-unknown' })
    const { store } = installProbes(book)

    writeStagedGateRun({
      store,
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

describe('resume/retry/release bind-before-read order', () => {
  it('pipeline:resume-staged-run binds before checkpoint/product/draft reads', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-resume-order' })
    const draftInner = new InMemoryDraftStore()
    const pinned = draftInner.createWriterAttempt({
      runId: 'run-resume',
      chapter: 4,
      text: '短'.repeat(80),
      status: 'aborted',
    })
    const { store } = installProbes(book, { draftStore: draftInner })

    writeStagedWorkerRun({
      store,
      rootDir: book.rootDir,
      runId: 'run-resume',
      bookId: 'book-resume-order',
      chapter: 4,
      phase: 'writing',
      actions: ['resume', 'retry', 'purge'],
      withDraft: true,
      partialAttemptId: pinned.attemptId,
    })
    await registerRecoveryCard({
      runId: 'run-resume',
      bookId: 'book-resume-order',
      chapter: 4,
    })

    store.order.length = 0
    try {
      await invokeIpc('pipeline:resume-staged-run', { runId: 'run-resume', chapter: 4 })
    } catch {
      // Launch may fail after archive admission; bind-before-read is the gate.
    }
    assertBindBeforeArchiveReads(store, 'run-resume', { expectDraftRead: true })
  })

  it('pipeline:retry-staged-stage binds before checkpoint/product reads', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-retry-order' })
    const { store } = installProbes(book)

    writeStagedWorkerRun({
      store,
      rootDir: book.rootDir,
      runId: 'run-retry',
      bookId: 'book-retry-order',
      chapter: 5,
      phase: 'writing',
      actions: ['retry', 'purge'],
    })
    await registerRecoveryCard({
      runId: 'run-retry',
      bookId: 'book-retry-order',
      chapter: 5,
    })

    store.order.length = 0
    try {
      await invokeIpc('pipeline:retry-staged-stage', { runId: 'run-retry', chapter: 5 })
    } catch {
      // Launch may fail after archive admission; bind-before-read is the gate.
    }
    assertBindBeforeArchiveReads(store, 'run-retry')
  })

  it('pipeline:release-staged-stage binds before checkpoint/product reads', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-release-order' })
    const { store } = installProbes(book)

    writeStagedWorkerRun({
      store,
      rootDir: book.rootDir,
      runId: 'run-release',
      bookId: 'book-release-order',
      chapter: 6,
      phase: 'writing',
      actions: ['release', 'retry', 'purge'],
      withDraft: true,
    })
    await registerRecoveryCard({
      runId: 'run-release',
      bookId: 'book-release-order',
      chapter: 6,
    })

    store.order.length = 0
    try {
      await invokeIpc('pipeline:release-staged-stage', { runId: 'run-release', chapter: 6 })
    } catch {
      // Launch may fail after archive admission; bind-before-read is the gate.
    }
    assertBindBeforeArchiveReads(store, 'run-release')
  })
})

describe('post-restart staged recovery — IPC chapter, no LiveRun card', () => {
  it('resume succeeds with IPC chapter when LiveRun registry is empty', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-restart-resume' })
    const { store } = installProbes(book)

    writeStagedWorkerRun({
      store,
      rootDir: book.rootDir,
      runId: 'run-restart',
      bookId: 'book-restart-resume',
      chapter: 7,
      phase: 'writing',
      actions: ['resume', 'retry', 'purge'],
      withDraft: true,
    })

    // No LiveRun card — post-restart registry is empty. Chapter identity
    // must come from the IPC request, not archive meta / LiveRun hydration.
    const result = (await invokeIpc('pipeline:resume-staged-run', {
      runId: 'run-restart',
      chapter: 7,
    })) as { runId: string; stage: string }
    expect(result.runId).toBe('run-restart')
    expect(result.stage).toBe('writing')

    const { abortActiveRun } = await import('./pipeline-handlers')
    try { abortActiveRun('run-restart') } catch { /* already ended */ }
  })

  it('resume aborts when IPC chapter mismatches stamp/meta identity', async () => {
    const book = await createCurrentPipelineBook({ bookId: 'book-restart-mismatch' })
    const { store } = installProbes(book)

    writeStagedWorkerRun({
      store,
      rootDir: book.rootDir,
      runId: 'run-mismatch',
      bookId: 'book-restart-mismatch',
      chapter: 8,
      phase: 'writing',
      actions: ['resume', 'retry', 'purge'],
      withDraft: true,
    })

    await expect(
      invokeIpc('pipeline:resume-staged-run', { runId: 'run-mismatch', chapter: 99 }),
    ).rejects.toThrow(/ABORTED_RESTART_REQUIRED|identity/)
  })
})
