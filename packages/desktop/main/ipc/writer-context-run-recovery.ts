import {
  WriterContextLaunchModeV0Schema,
  type RunMeta,
  type WriterContextLaunchModeV0,
} from '@muses/writing-contracts'

export interface WriterContextRecoveryPipelineV0 {
  setActiveRunId(runId: string | null, archivedMode?: WriterContextLaunchModeV0): void
  prepareWriterContextRecovery(chapter: number): void
}

export function writerContextLaunchModeFromRunMetaV0(meta: RunMeta): WriterContextLaunchModeV0 {
  if (meta.writerContextLaunchMode === undefined) return 'LEGACY'
  const parsed = WriterContextLaunchModeV0Schema.safeParse(meta.writerContextLaunchMode)
  if (!parsed.success) {
    throw Object.assign(
      new Error('ABORTED_RESTART_REQUIRED: archived Writer-context launch mode is unknown'),
      { code: 'ABORTED_RESTART_REQUIRED' as const },
    )
  }
  return parsed.data
}

/** Bind canonical archived mode before any recovery archive or checkpoint read. */
export function bindWriterContextRecoveryBeforeArchiveReadV0<T>(input: {
  readonly pipeline: WriterContextRecoveryPipelineV0
  readonly meta: RunMeta
  readonly readArchive: () => T
}): { readonly mode: WriterContextLaunchModeV0; readonly archive: T } {
  const mode = writerContextLaunchModeFromRunMetaV0(input.meta)
  input.pipeline.setActiveRunId(input.meta.runId, mode)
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
