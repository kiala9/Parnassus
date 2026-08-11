import { describe, expect, it, vi } from 'vitest'
import type { RunMeta, WriterContextLaunchModeV0 } from '@muses/writing-contracts'
import {
  bindWriterContextRecoveryBeforeArchiveReadV0,
  prepareWriterContextRecoveryBeforeRehydrateV0,
  writerContextLaunchModeFromRunMetaV0,
  type WriterContextRecoveryPipelineV0,
} from './writer-context-run-recovery'

function meta(mode?: WriterContextLaunchModeV0): RunMeta {
  return {
    runId: 'run-recovery',
    chapter: 3,
    bookId: 'book-1',
    ...(mode === undefined ? {} : { writerContextLaunchMode: mode }),
    startedAt: 1,
    status: 'staged',
    recordingComplete: true,
  }
}

describe('Writer-context staged-run recovery binding', () => {
  it('binds old archives as LEGACY before the first recovery archive read', () => {
    const order: string[] = []
    const pipeline: WriterContextRecoveryPipelineV0 = {
      setActiveRunId: vi.fn((_runId, mode) => { order.push(`bind:${mode}`) }),
      prepareWriterContextRecovery: vi.fn(),
    }
    const result = bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: meta(),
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
    bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline,
      meta: meta('FORMAL_CANARY'),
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
      meta: meta('FORMAL_CANARY'),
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
      ...meta(),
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
})
