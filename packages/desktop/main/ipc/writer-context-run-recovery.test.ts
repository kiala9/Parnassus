import { describe, expect, it, vi } from 'vitest'
import type { RunMeta, WriterContextLaunchModeV0 } from '@muses/writing-contracts'
import {
  buildWriterContextRunGenesisAuthorityV0,
} from '@muses/writing-core'
import {
  admitStagedRunBeforeTakeoverV0,
  bindWriterContextRecoveryBeforeArchiveReadV0,
  prepareWriterContextRecoveryBeforeRehydrateV0,
  writerContextLaunchModeFromRunMetaV0,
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
      readArchive: () => { order.push('archive'); return 'snapshot' },
    })
    expect(result).toEqual({ mode: 'LEGACY', archive: 'snapshot' })
    expect(order).toEqual(['bind:LEGACY', 'archive'])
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
      archive: { readLaunchGenesis: () => genesis },
      buildTakeoverCandidate: () => {
        order.push('takeover')
        return 'ok'
      },
    })
    expect(admitted).toEqual({ mode: 'FORMAL_CANARY', candidate: 'ok' })
    expect(order).toEqual(['bind:FORMAL_CANARY', 'takeover'])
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
