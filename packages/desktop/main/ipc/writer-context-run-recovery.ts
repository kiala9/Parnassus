import {
  WriterContextLaunchModeV0Schema,
  type RunMeta,
  type RunStageCheckpoint,
  type WriterContextLaunchModeV0,
} from '@muses/writing-contracts'
import { resolveArchivedWriterContextLaunchModeV0 } from '@muses/writing-core'

export interface WriterContextRecoveryPipelineV0 {
  setActiveRunId(runId: string | null, archivedMode?: WriterContextLaunchModeV0): void
  prepareWriterContextRecovery(chapter: number): void
}

export interface WriterContextRecoveryArchiveAuthorityV0 {
  readonly resolveAttestedLaunchMode?: (meta: RunMeta) => WriterContextLaunchModeV0
  readonly readLaunchGenesis?: (runId: string) => unknown | undefined
  readonly hasLegacyMigrationStamp?: (identity: {
    readonly runId: string
    readonly bookId: string
    readonly chapter: number
  }) => boolean
  readonly readGenesisSidecar?: (runId: string) => unknown | undefined
}

export interface WriterContextRecoveryExpectedIdentityV0 {
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
}

/**
 * Proof that launch-mode binding succeeded for one exact run identity.
 * Only {@link bindWriterContextRecoveryModeV0} can mint a live token.
 */
export type WriterContextArchiveReadBindingV0 = {
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
  readonly mode: WriterContextLaunchModeV0
}

const liveArchiveReadBindingsV0 = new WeakSet<object>()

function mintArchiveReadBindingV0(input: {
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
  readonly mode: WriterContextLaunchModeV0
}): WriterContextArchiveReadBindingV0 {
  const binding = Object.freeze({
    runId: input.runId,
    bookId: input.bookId,
    chapter: input.chapter,
    mode: input.mode,
  })
  liveArchiveReadBindingsV0.add(binding)
  return binding
}

/** Runtime proof check — forged plain objects are rejected. */
export function assertWriterContextArchiveReadBindingV0(
  value: unknown,
): asserts value is WriterContextArchiveReadBindingV0 {
  if (
    typeof value !== 'object'
    || value === null
    || !liveArchiveReadBindingsV0.has(value)
  ) {
    throw Object.assign(
      new Error('ABORTED_RESTART_REQUIRED: Writer-context archive read requires a live launch-mode binding'),
      { code: 'ABORTED_RESTART_REQUIRED' as const },
    )
  }
}

export interface WriterContextArchiveCheckpointStoreV0 {
  readCheckpoints(runId: string): readonly RunStageCheckpoint[]
  readCheckpointProduct(runId: string, productRef: string): unknown
}

/**
 * Capability-gated archive view: checkpoint/product reads require a live binding
 * for the exact runId. Call sites cannot reach payload reads without bind proof.
 */
export function createWriterContextBoundArchiveStoreV0<T extends WriterContextArchiveCheckpointStoreV0>(
  store: T,
  binding: WriterContextArchiveReadBindingV0,
): T {
  assertWriterContextArchiveReadBindingV0(binding)
  const gate = (runId: string): void => {
    if (runId !== binding.runId) {
      throw Object.assign(
        new Error('ABORTED_RESTART_REQUIRED: archive read binding does not cover this run'),
        { code: 'ABORTED_RESTART_REQUIRED' as const },
      )
    }
  }
  return new Proxy(store, {
    get(target, property, receiver) {
      if (property === 'readCheckpoints') {
        return (runId: string) => {
          gate(runId)
          return target.readCheckpoints(runId)
        }
      }
      if (property === 'readCheckpointProduct') {
        return (runId: string, productRef: string) => {
          gate(runId)
          return target.readCheckpointProduct(runId, productRef)
        }
      }
      const value = Reflect.get(target, property, receiver) as unknown
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value
    },
  }) as T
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

function assertExpectedRecoveryIdentityV0(
  meta: RunMeta,
  expected: WriterContextRecoveryExpectedIdentityV0,
): void {
  if (
    meta.runId !== expected.runId
    || meta.bookId !== expected.bookId
    || meta.chapter !== expected.chapter
  ) {
    throw Object.assign(
      new Error('ABORTED_RESTART_REQUIRED: recovery identity does not match the expected run/book/chapter'),
      { code: 'ABORTED_RESTART_REQUIRED' as const },
    )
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
  if (typeof archive?.resolveAttestedLaunchMode === 'function') {
    return archive.resolveAttestedLaunchMode(meta)
  }
  return resolveArchivedWriterContextLaunchModeV0({
    meta: archivedLaunchModeMetaV0(meta),
    attestedGenesis: archive?.readLaunchGenesis?.(meta.runId),
    hasLegacyMigrationStamp: archive?.hasLegacyMigrationStamp?.({
      runId: meta.runId,
      bookId: meta.bookId,
      chapter: meta.chapter,
    }) ?? false,
    ...(archive?.readGenesisSidecar !== undefined
      ? { genesisSidecar: archive.readGenesisSidecar(meta.runId) }
      : {}),
  })
}

/** Bind canonical archived mode. Does not read checkpoints/products. */
export function bindWriterContextRecoveryModeV0(input: {
  readonly pipeline: WriterContextRecoveryPipelineV0
  readonly meta: RunMeta
  readonly expected: WriterContextRecoveryExpectedIdentityV0
  readonly archive?: WriterContextRecoveryArchiveAuthorityV0
}): {
  readonly mode: WriterContextLaunchModeV0
  readonly binding: WriterContextArchiveReadBindingV0
} {
  assertExpectedRecoveryIdentityV0(input.meta, input.expected)
  const mode = writerContextLaunchModeFromRunMetaV0(
    input.meta,
    input.archive,
  )
  input.pipeline.setActiveRunId(input.meta.runId, mode)
  return Object.freeze({
    mode,
    binding: mintArchiveReadBindingV0({
      runId: input.meta.runId,
      bookId: input.meta.bookId,
      chapter: input.meta.chapter,
      mode,
    }),
  })
}

/**
 * Admit the staged run before any takeover checkpoint/product read.
 * Unknown or inadmissible modes fail closed with zero archive product reads.
 * The candidate builder receives a live binding proof for this exact run only.
 */
export function admitStagedRunBeforeTakeoverV0<T>(input: {
  readonly pipeline: WriterContextRecoveryPipelineV0
  readonly meta: RunMeta
  readonly expected: WriterContextRecoveryExpectedIdentityV0
  readonly archive?: WriterContextRecoveryArchiveAuthorityV0
  readonly buildTakeoverCandidate: (binding: WriterContextArchiveReadBindingV0) => T
}): {
  readonly mode: WriterContextLaunchModeV0
  readonly binding: WriterContextArchiveReadBindingV0
  readonly candidate: T
} {
  const bound = bindWriterContextRecoveryModeV0({
    pipeline: input.pipeline,
    meta: input.meta,
    expected: input.expected,
    ...(input.archive !== undefined ? { archive: input.archive } : {}),
  })
  return Object.freeze({
    mode: bound.mode,
    binding: bound.binding,
    candidate: input.buildTakeoverCandidate(bound.binding),
  })
}

/** Bind canonical archived mode before any recovery archive or checkpoint read. */
export function bindWriterContextRecoveryBeforeArchiveReadV0<T>(input: {
  readonly pipeline: WriterContextRecoveryPipelineV0
  readonly meta: RunMeta
  readonly expected: WriterContextRecoveryExpectedIdentityV0
  readonly archive?: WriterContextRecoveryArchiveAuthorityV0
  readonly readArchive: (binding: WriterContextArchiveReadBindingV0) => T
}): {
  readonly mode: WriterContextLaunchModeV0
  readonly binding: WriterContextArchiveReadBindingV0
  readonly archive: T
} {
  const bound = bindWriterContextRecoveryModeV0({
    pipeline: input.pipeline,
    meta: input.meta,
    expected: input.expected,
    ...(input.archive !== undefined ? { archive: input.archive } : {}),
  })
  return Object.freeze({
    mode: bound.mode,
    binding: bound.binding,
    archive: input.readArchive(bound.binding),
  })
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
