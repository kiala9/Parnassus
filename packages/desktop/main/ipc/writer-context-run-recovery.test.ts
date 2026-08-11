import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import type { RunMeta, WriterContextLaunchModeV0 } from '@muses/writing-contracts'
import {
  buildWriterContextRunGenesisAuthorityV0,
} from '@muses/writing-core'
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
  it('binds explicit pre-launch archives as LEGACY before the first recovery archive read', () => {
    const order: string[] = []
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn((_runId, mode) => { order.push(`bind:${mode}`) }),
      prepareWriterContextRecovery: vi.fn(),
    }
    const result = bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: meta(undefined, 'pre-writer-context-launch-v0'),
      expected,
      readArchive: () => { order.push('archive'); return 'snapshot' },
    })
    expect(result.mode).toBe('LEGACY')
    expect(result.archive).toBe('snapshot')
    expect(order).toEqual(['bind:LEGACY', 'archive'])
    assertWriterContextArchiveReadBindingV0(result.binding)
  })

  it('structurally validates expected run/book/chapter before binding', () => {
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn(),
      prepareWriterContextRecovery: vi.fn(),
    }
    expect(() => bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: meta('LEGACY', 'writer-context-launch-v0'),
      expected: { ...expected, chapter: 99 },
      readArchive: () => 'x',
    })).toThrow(/ABORTED_RESTART_REQUIRED/)
    expect(pipeline.setActiveRunId).not.toHaveBeenCalled()
  })

  it('runs FORMAL_CANARY preflight before rehydrate reaches a formal phase', () => {
    const order: string[] = []
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn((_runId, mode) => { order.push(`bind:${mode}`) }),
      prepareWriterContextRecovery: vi.fn(() => { order.push('preflight') }),
    }
    const genesis = buildWriterContextRunGenesisAuthorityV0({
      schemaVersion: 'writer-context-run-genesis-v0',
      runId: 'run-recovery',
      bookId: 'book-1',
      chapter: 3,
      mode: 'FORMAL_CANARY',
    })
    bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: meta('FORMAL_CANARY', 'writer-context-launch-v0'),
      expected,
      archive: { readLaunchGenesis: () => genesis },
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
    const archive = vi.fn()
    const preflight = vi.fn()
    const rehydrate = vi.fn()
    const provider = vi.fn()
    const genesis = buildWriterContextRunGenesisAuthorityV0({
      schemaVersion: 'writer-context-run-genesis-v0',
      runId: 'run-recovery',
      bookId: 'book-1',
      chapter: 3,
      mode: 'FORMAL_CANARY',
    })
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
      meta: meta('FORMAL_CANARY', 'writer-context-launch-v0'),
      expected,
      archive: { readLaunchGenesis: () => genesis },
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

  it('admits staged runs before takeover checkpoint/product reads and fails closed on stripped FORMAL_CANARY', () => {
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

    const genesis = buildWriterContextRunGenesisAuthorityV0({
      schemaVersion: 'writer-context-run-genesis-v0',
      runId: 'run-recovery',
      bookId: 'book-1',
      chapter: 3,
      mode: 'FORMAL_CANARY',
    })
    const admitted = admitStagedRunBeforeTakeoverV0({
      pipeline,
      meta: meta(undefined, 'writer-context-launch-v0'),
      expected,
      archive: { readLaunchGenesis: () => genesis },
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
    const genesis = buildWriterContextRunGenesisAuthorityV0({
      schemaVersion: 'writer-context-run-genesis-v0',
      runId: 'run-recovery',
      bookId: 'book-1',
      chapter: 3,
      mode: 'LEGACY',
    })
    const bound = admitStagedRunBeforeTakeoverV0({
      pipeline,
      meta: meta('LEGACY', 'writer-context-launch-v0'),
      expected,
      archive: { readLaunchGenesis: () => genesis },
      buildTakeoverCandidate: (binding) => binding,
    })
    const order: string[] = []
    const store = {
      readCheckpoints: (runId: string) => {
        order.push(`checkpoints:${runId}`)
        return []
      },
      readCheckpointProduct: (runId: string, ref: string) => {
        order.push(`product:${runId}:${ref}`)
        return null
      },
    }
    const gated = createWriterContextBoundArchiveStoreV0(store, bound.binding)
    expect(gated.readCheckpoints('run-recovery')).toEqual([])
    expect(() => createWriterContextBoundArchiveStoreV0(store, forged)).toThrow(/ABORTED_RESTART_REQUIRED/)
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
          // attacker-chosen hash that does not rederive
          authorityHash: `sha256:${'a'.repeat(64)}`,
        }),
      },
    )).toThrow(/CONTEXT_HASH_MISMATCH|ABORTED_RESTART_REQUIRED|stale/)
  })
})
