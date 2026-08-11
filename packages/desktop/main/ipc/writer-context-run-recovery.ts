import {
  WriterContextLaunchModeV0Schema,
  type RunMeta,
  type WriterContextLaunchModeV0,
} from '@muses/writing-contracts'
import { resolveArchivedWriterContextLaunchModeV0 } from '@muses/writing-core'

export interface WriterContextRecoveryPipelineV0 {
  setActiveRunId(runId: string | null, archivedMode?: WriterContextLaunchModeV0): void
  prepareWriterContextRecovery(chapter: number): void
}

export interface WriterContextRecoveryArchiveAuthorityV0 {
  readonly readLaunchGenesis?: (runId: string) => unknown | undefined
}

function archivedLaunchModeMetaV0(meta: RunMeta): {
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
  readonly writerContextLaunchMode?: WriterContextLaunchModeV0
  readonly runArchiveProtocol?: 'pre-writer-context-launch-v0' | 'writer-context-launch-v0'
} {
  return {
    runId: meta.runId,
    bookId: meta.bookId,
    chapter: meta.chapter,
    ...(meta.writerContextLaunchMode !== undefined
      ? { writerContextLaunchMode: meta.writerContextLaunchMode }
      : {}),
    ...(meta.runArchiveProtocol !== undefined
      ? { runArchiveProtocol: meta.runArchiveProtocol }
      : {}),
  }
}

/**
 * Resolve archived launch mode from write-once genesis when present.
 * Explicit pre-launch protocol without genesis maps to LEGACY. Missing mode
 * without that marker fails closed.
 */
export function writerContextLaunchModeFromRunMetaV0(
  meta: RunMeta,
  archive?: WriterContextRecoveryArchiveAuthorityV0,
): WriterContextLaunchModeV0 {
  if (meta.writerContextLaunchMode !== undefined) {
    const parsed = WriterContextLaunchModeV0Schema.safeParse(meta.writerContextLaunchMode)
    if (!parsed.success) {
      throw Object.assign(
        new Error('ABORTED_RESTART_REQUIRED: archived Writer-context launch mode is unknown'),
        { code: 'ABORTED_RESTART_REQUIRED' as const },
      )
    }
  }
  return resolveArchivedWriterContextLaunchModeV0({
    meta: archivedLaunchModeMetaV0(meta),
    genesis: archive?.readLaunchGenesis?.(meta.runId),
  })
}

/** Bind canonical archived mode. Does not read checkpoints/products. */
export function bindWriterContextRecoveryModeV0(input: {
  readonly pipeline: WriterContextRecoveryPipelineV0
  readonly meta: RunMeta
  readonly archive?: WriterContextRecoveryArchiveAuthorityV0
}): WriterContextLaunchModeV0 {
  const mode = writerContextLaunchModeFromRunMetaV0(
    input.meta,
    input.archive,
  )
  input.pipeline.setActiveRunId(input.meta.runId, mode)
  return mode
}

/**
 * Admit the staged run before any takeover checkpoint/product read.
 * Unknown or inadmissible modes fail closed with zero archive product reads.
 */
export function admitStagedRunBeforeTakeoverV0<T>(input: {
  readonly pipeline: WriterContextRecoveryPipelineV0
  readonly meta: RunMeta
  readonly archive?: WriterContextRecoveryArchiveAuthorityV0
  readonly buildTakeoverCandidate: () => T
}): { readonly mode: WriterContextLaunchModeV0; readonly candidate: T } {
  const mode = bindWriterContextRecoveryModeV0({
    pipeline: input.pipeline,
    meta: input.meta,
    ...(input.archive !== undefined ? { archive: input.archive } : {}),
  })
  return Object.freeze({ mode, candidate: input.buildTakeoverCandidate() })
}

/** Bind canonical archived mode before any recovery archive or checkpoint read. */
export function bindWriterContextRecoveryBeforeArchiveReadV0<T>(input: {
  readonly pipeline: WriterContextRecoveryPipelineV0
  readonly meta: RunMeta
  readonly archive?: WriterContextRecoveryArchiveAuthorityV0
  readonly readArchive: () => T
}): { readonly mode: WriterContextLaunchModeV0; readonly archive: T } {
  const mode = bindWriterContextRecoveryModeV0({
    pipeline: input.pipeline,
    meta: input.meta,
    ...(input.archive !== undefined ? { archive: input.archive } : {}),
  })
  return Object.freeze({ mode, archive: input.readArchive() })
}

/** Run exact rollout admission before state-machine rehydrate can reach a formal phase. */
export function prepareWriterContextRecoveryBeforeRehydrateV0<T>(input: {
  readonly pipeline: WriterContextRecoveryPipelineV0
  readonly chapter: number
  readonly rehydrate: () => T
}): T {
  input.pipeline.prepareWriterContextRecovery(input.chapter)
  return input.rehydrate()
}
