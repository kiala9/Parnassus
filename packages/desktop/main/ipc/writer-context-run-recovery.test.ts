import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import type { RunMeta, WriterContextLaunchModeV0 } from '@muses/writing-contracts'
import type { FsRunArchiveStore, RunArchiveStore } from '@muses/writing-core'
import {
  admitStagedRunBeforeTakeoverV0,
  assertWriterContextArchiveReadBindingV0,
  bindWriterContextRecoveryBeforeArchiveReadV0,
  createWriterContextBoundArchiveStoreV0,
  prepareWriterContextRecoveryBeforeRehydrateV0,
  writerContextLaunchModeFromRunMetaV0,
  type WriterContextArchiveReadBindingV0,
  type WriterContextRecoveryPipelineV0,
} from './writer-context-run-recovery'
import { createPipelineOwnedArchiveForTests } from './pipeline-owned-archive-test-util'

function meta(mode?: WriterContextLaunchModeV0, protocol?: RunMeta['runArchiveProtocol']): RunMeta {
  return {
    runId: 'run-recovery',
    chapter: 3,
    bookId: 'book-1',
    ...(mode === undefined ? {} : { writerContextLaunchMode: mode }),
    ...(protocol === undefined ? {} : { runArchiveProtocol: protocol }),
    startedAt: 1,
    status: 'staged',
    recordingComplete: true,
  }
}

const expected = {
  runId: 'run-recovery',
  bookId: 'book-1',
  chapter: 3,
} as const

describe('Writer-context staged-run recovery binding', () => {
  let root = ''
  let store: RunArchiveStore & FsRunArchiveStore

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'recovery-bind-'))
    store = createPipelineOwnedArchiveForTests(root) as RunArchiveStore & FsRunArchiveStore
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('binds explicit pre-launch archives as LEGACY before the first recovery archive read', () => {
    expect(store.beginRun(meta(undefined, 'pre-writer-context-launch-v0'))).toMatchObject({ ok: true })
    const order: string[] = []
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn((_runId, mode) => { order.push(`bind:${mode}`) }),
      prepareWriterContextRecovery: vi.fn(),
    }
    const result = bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: store.readMeta('run-recovery'),
      expected,
      archive: { resolveAttestedLaunchMode: (value) => store.resolveAttestedLaunchMode(value) },
      readArchive: () => { order.push('archive'); return 'snapshot' },
    })
    expect(result.mode).toBe('LEGACY')
    expect(result.archive).toBe('snapshot')
    expect(order).toEqual(['bind:LEGACY', 'archive'])
    assertWriterContextArchiveReadBindingV0(result.binding)
  })

  it('structurally validates expected run/book/chapter before binding', () => {
    expect(store.beginRun(meta('LEGACY', 'writer-context-launch-v0'))).toMatchObject({ ok: true })
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn(),
      prepareWriterContextRecovery: vi.fn(),
    }
    expect(() => bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: store.readMeta('run-recovery'),
      expected: { ...expected, chapter: 99 },
      archive: { resolveAttestedLaunchMode: (value) => store.resolveAttestedLaunchMode(value) },
      readArchive: () => 'x',
    })).toThrow(/ABORTED_RESTART_REQUIRED/)
    expect(pipeline.setActiveRunId).not.toHaveBeenCalled()
  })

  it('runs FORMAL_CANARY preflight before rehydrate reaches a formal phase', () => {
    expect(store.beginRun(meta('FORMAL_CANARY', 'writer-context-launch-v0'))).toMatchObject({ ok: true })
    const order: string[] = []
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn((_runId, mode) => { order.push(`bind:${mode}`) }),
      prepareWriterContextRecovery: vi.fn(() => { order.push('preflight') }),
    }
    bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: store.readMeta('run-recovery'),
      expected,
      archive: { resolveAttestedLaunchMode: (value) => store.resolveAttestedLaunchMode(value) },
      readArchive: () => { order.push('archive'); return undefined },
    })
    prepareWriterContextRecoveryBeforeRehydrateV0({
      pipeline,
      chapter: 3,
      rehydrate: () => { order.push('rehydrate'); return undefined },
    })
    expect(order).toEqual(['bind:FORMAL_CANARY', 'archive', 'preflight', 'rehydrate'])
  })

  it('stops an unavailable archived FORMAL_CANARY before archive, preflight, rehydrate, or provider', () => {
    expect(store.beginRun(meta('FORMAL_CANARY', 'writer-context-launch-v0'))).toMatchObject({ ok: true })
    const archive = vi.fn()
    const preflight = vi.fn()
    const rehydrate = vi.fn()
    const provider = vi.fn()
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn(() => {
        throw Object.assign(new Error('ABORTED_RESTART_REQUIRED: archived FORMAL_CANARY requires host capability'), {
          code: 'ABORTED_RESTART_REQUIRED',
        })
      }),
      prepareWriterContextRecovery: preflight,
    }
    expect(() => bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: store.readMeta('run-recovery'),
      expected,
      archive: { resolveAttestedLaunchMode: (value) => store.resolveAttestedLaunchMode(value) },
      readArchive: archive,
    })).toThrow(/ABORTED_RESTART_REQUIRED/)
    expect(archive).not.toHaveBeenCalled()
    expect(preflight).not.toHaveBeenCalled()
    expect(rehydrate).not.toHaveBeenCalled()
    expect(provider).not.toHaveBeenCalled()
  })

  it('rejects unknown archived launch modes before pipeline binding or archive reads', () => {
    const archive = vi.fn()
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn(),
      prepareWriterContextRecovery: vi.fn(),
    }
    const raw = {
      ...meta(undefined, 'writer-context-launch-v0'),
      writerContextLaunchMode: 'FORMAL',
    } as unknown as RunMeta

    expect(() => writerContextLaunchModeFromRunMetaV0(raw))
      .toThrow(/ABORTED_RESTART_REQUIRED/)
    expect(() => bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: raw,
      expected,
      readArchive: archive,
    })).toThrow(/ABORTED_RESTART_REQUIRED/)
    expect(pipeline.setActiveRunId).not.toHaveBeenCalled()
    expect(archive).not.toHaveBeenCalled()
  })

  it('fails closed before takeover checkpoint/product reads when genesis attestation is absent', () => {
    const order: string[] = []
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn((_runId, mode) => { order.push(`bind:${mode}`) }),
      prepareWriterContextRecovery: vi.fn(),
    }
    const checkpoints = vi.fn(() => { order.push('checkpoints'); return [] })
    const products = vi.fn(() => { order.push('product'); return {} })

    expect(() => admitStagedRunBeforeTakeoverV0({
      pipeline,
      meta: {
        ...meta(undefined, 'writer-context-launch-v0'),
        // Mode stripped; no genesis => must not become LEGACY.
      },
      expected,
      buildTakeoverCandidate: () => {
        checkpoints()
        products()
        return 'candidate'
      },
    })).toThrow(/ABORTED_RESTART_REQUIRED/)
    expect(pipeline.setActiveRunId).not.toHaveBeenCalled()
    expect(checkpoints).not.toHaveBeenCalled()
    expect(products).not.toHaveBeenCalled()
    expect(order).toEqual([])
  })

  it('admits journal-attested FORMAL_CANARY before takeover reads', () => {
    expect(store.beginRun(meta('FORMAL_CANARY', 'writer-context-launch-v0'))).toMatchObject({ ok: true })
    const order: string[] = []
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn((_runId, mode) => { order.push(`bind:${mode}`) }),
      prepareWriterContextRecovery: vi.fn(),
    }
    const admitted = admitStagedRunBeforeTakeoverV0({
      pipeline,
      meta: store.readMeta('run-recovery'),
      expected,
      archive: { resolveAttestedLaunchMode: (value) => store.resolveAttestedLaunchMode(value) },
      buildTakeoverCandidate: (binding) => {
        order.push('takeover')
        assertWriterContextArchiveReadBindingV0(binding)
        return 'ok'
      },
    })
    expect(admitted.mode).toBe('FORMAL_CANARY')
    expect(admitted.candidate).toBe('ok')
    expect(order).toEqual(['bind:FORMAL_CANARY', 'takeover'])
  })

  it('rejects forged binding tokens and gates checkpoint reads behind a live binding', () => {
    expect(store.beginRun(meta('LEGACY', 'writer-context-launch-v0'))).toMatchObject({ ok: true })
    const forged = {
      runId: 'run-recovery',
      bookId: 'book-1',
      chapter: 3,
      mode: 'LEGACY',
    } as WriterContextArchiveReadBindingV0
    expect(() => assertWriterContextArchiveReadBindingV0(forged)).toThrow(/ABORTED_RESTART_REQUIRED/)

    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn(),
      prepareWriterContextRecovery: vi.fn(),
    }
    const bound = admitStagedRunBeforeTakeoverV0({
      pipeline,
      meta: store.readMeta('run-recovery'),
      expected,
      archive: { resolveAttestedLaunchMode: (value) => store.resolveAttestedLaunchMode(value) },
      buildTakeoverCandidate: (binding) => binding,
    })
    const order: string[] = []
    const probed = {
      readCheckpoints: (runId: string) => {
        order.push(`checkpoints:${runId}`)
        return []
      },
      readCheckpointProduct: (runId: string, ref: string) => {
        order.push(`product:${runId}:${ref}`)
        return null
      },
    }
    const gated = createWriterContextBoundArchiveStoreV0(probed, bound.binding)
    expect(gated.readCheckpoints('run-recovery')).toEqual([])
    expect(() => createWriterContextBoundArchiveStoreV0(probed, forged)).toThrow(/ABORTED_RESTART_REQUIRED/)
    expect(order).toEqual(['checkpoints:run-recovery'])
  })

  it('requires a binding parameter for admitStagedRunBeforeTakeover candidate builders', () => {
    type Builder = Parameters<typeof admitStagedRunBeforeTakeoverV0>[0]['buildTakeoverCandidate']
    expectTypeOf<Builder>().parameters.toEqualTypeOf<[WriterContextArchiveReadBindingV0]>()
  })

  it('rejects forged telemetry as a substitute for write-once genesis authority', () => {
    expect(() => writerContextLaunchModeFromRunMetaV0(
      meta(undefined, 'writer-context-launch-v0'),
      {
        readLaunchGenesis: () => ({
          schemaVersion: 'writer-context-run-genesis-v0',
          runId: 'run-recovery',
          bookId: 'book-1',
          chapter: 3,
          mode: 'FORMAL_CANARY',
          authorityHash: `sha256:${'a'.repeat(64)}`,
        }),
        readGenesisSidecar: () => ({
          schemaVersion: 'writer-context-run-genesis-v0',
          runId: 'run-recovery',
          bookId: 'book-1',
          chapter: 3,
          mode: 'FORMAL_CANARY',
          authorityHash: `sha256:${'a'.repeat(64)}`,
        }),
      },
    )).toThrow(/CONTEXT_HASH_MISMATCH|ABORTED_RESTART_REQUIRED|stale/)
  })
})
