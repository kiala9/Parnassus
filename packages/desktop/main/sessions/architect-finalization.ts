import {
  ArchitectFinalizationReceiptStore,
  CodexProposalStore,
  buildArchitectBibleProposals,
  buildArchitectChangeProposal,
  buildArchitectFinalizationTransactionId,
  buildArchitectV1DesiredEntries,
  buildArchitectV2DesiredEntries,
  buildArchitectV2ProposalEntries,
  hashString,
  materializeArchitectFinalizationTransitions,
  planArchitectDesiredEntries,
  planArchitectFinalizationUnitOfWork,
  type ArchitectFinalizationConflict,
  type BookTransactionCoordinator,
  type BookTransactionManifestStore,
  type CodexStore,
  type EditProposalStore,
  type Pipeline,
} from '@muses/writing-core'
import type {
  BookBibleFormatReport,
  CodexChangeProposal,
  EditProposal,
  FoundationDraft,
} from '@muses/writing-contracts'
import type {
  BookBibleFinalizationResult,
  DraftRevision,
} from '../../shared/ipc-contract.js'
import { isFoundationV2Content } from '../../shared/bookbible-draft-content.js'
import { BookBibleDraftStore } from './bookbible-draft-store.js'
import { SynopsisStore } from '../book/synopsis-store.js'

export interface FinalizeArchitectDraftInput {
  readonly bookId: string
  readonly bookRoot: string
  readonly draftIndex: number
  readonly revision: number
  readonly revisionCreatedAt: string
  readonly revisionSource?: DraftRevision['source']
  readonly chapter: number
  readonly expectedFoundationVersion?: 1 | 2
  readonly content: FoundationDraft
  readonly formatReport: BookBibleFormatReport
  readonly runtimeProjection: Parameters<Pipeline['previewBookBibleDraftState']>[0]
  /** Required only for chapter >= 1 Bible proposals. */
  readonly baseBibleRevision?: number
  /** OCC base for synopsis publish/proposal. Required for Foundation V2. */
  readonly expectedSynopsisVersion?: number
}

/**
 * Retained per-book BookTransaction identities for Chapter-0 durable commit.
 * Must be the same ManifestStore/Coordinator used for cold recoverAll.
 */
export interface ArchitectFinalizationTransactionDeps {
  readonly coordinator: Pick<BookTransactionCoordinator, 'execute'>
  readonly manifestStore: Pick<BookTransactionManifestStore, 'readManifest'>
  /** Optional: reload chapter snapshots into memory after durable commit. */
  readonly reloadSnapshotFromDisk?: () => void
  readonly reloadMetadataFromDisk?: () => void
}

export interface FinalizeArchitectDraftDependencies {
  readonly pipeline: Pipeline
  readonly codexStore: CodexStore
  readonly editProposalStore: EditProposalStore
  readonly draftStore: BookBibleDraftStore
  readonly codexProposalStore?: CodexProposalStore
  readonly now?: () => string
  /**
   * Required for Chapter 0 production path. Chapter >= 1 proposals do not use it.
   * Supplied by BookManager from the retained coordinator (not via BookView).
   */
  readonly transaction?: ArchitectFinalizationTransactionDeps
}

/**
 * Chapter 0 commits the entire foundation boundary via BookTransactionManifest
 * (prepare ALL file records, then coordinator.execute). Later chapters persist
 * proposals only and never mutate canonical truth.
 */
export function finalizeArchitectDraft(
  input: FinalizeArchitectDraftInput,
  deps: FinalizeArchitectDraftDependencies,
): BookBibleFinalizationResult {
  const v2Content = isFoundationV2Content(input.content)
    ? input.content
    : null
  const foundationVersion = v2Content ? 2 : 1
  if (
    v2Content
    && (v2Content.synopsis?.trim().length ?? 0) === 0
  ) {
    throw new Error('Foundation V2 requires a non-empty synopsis before finalization')
  }
  if (v2Content && !v2Content.opening_contract) {
    throw new Error('Foundation V2 requires an Architect opening contract before finalization')
  }
  if (foundationVersion === 2 && input.expectedSynopsisVersion === undefined) {
    throw new Error('Foundation V2 finalization requires expectedSynopsisVersion')
  }
  if (
    input.expectedFoundationVersion !== undefined
    && input.expectedFoundationVersion !== foundationVersion
  ) {
    throw new Error(
      `Foundation version mismatch: book=${input.expectedFoundationVersion}, draft=${foundationVersion}`,
    )
  }

  const receiptStore = new ArchitectFinalizationReceiptStore(input.bookRoot)
  const previousReceipt = receiptStore.read()
  if (previousReceipt !== null && previousReceipt.bookId !== input.bookId) {
    throw new Error(
      `Architect finalization receipt book mismatch: receipt=${previousReceipt.bookId}, book=${input.bookId}`,
    )
  }
  if (
    previousReceipt !== null
    && previousReceipt.foundationVersion !== foundationVersion
  ) {
    throw new Error(
      `Architect finalization receipt version mismatch: receipt=${previousReceipt.foundationVersion}, draft=${foundationVersion}`,
    )
  }

  if (input.chapter >= 1) {
    return persistArchitectProposals(
      input,
      deps,
      previousReceipt?.entryVersions ?? {},
    )
  }
  if (input.chapter !== 0) {
    throw new Error(`Architect finalization chapter must be non-negative, got ${input.chapter}`)
  }

  const contentHash = hashString(JSON.stringify(input.content))
  if (
    previousReceipt !== null
    && previousReceipt.draftIndex === input.draftIndex
    && previousReceipt.revision === input.revision
    && previousReceipt.contentHash === contentHash
  ) {
    return { mode: 'applied', changedIds: [], conflicts: [] }
  }

  if (!deps.transaction) {
    throw new Error(
      'finalizeArchitectDraft: Chapter 0 requires retained BookTransaction coordinator/manifest',
    )
  }

  // Deterministic txId first so a crash-retry reuses the same durable identity.
  // When a prepare/commit is already staged, freeze createdAt from the existing
  // manifest — that timestamp is baked into Codex entry stamps, truth, receipt,
  // and file checksums. A later deps.now() must not replan different bytes.
  const txId = buildArchitectFinalizationTransactionId({
    bookId: input.bookId,
    draftIndex: input.draftIndex,
    revision: input.revision,
    contentHash,
  })
  const existingManifest = deps.transaction.manifestStore.readManifest(txId)
  if (existingManifest !== null && existingManifest.bookId !== input.bookId) {
    throw new Error(
      `Architect finalization transaction ${txId} book mismatch: `
        + `manifest=${existingManifest.bookId}, book=${input.bookId}`,
    )
  }
  if (existingManifest !== null && existingManifest.id !== txId) {
    throw new Error(
      `Architect finalization transaction id mismatch: `
        + `manifest=${existingManifest.id}, expected=${txId}`,
    )
  }
  const createdAt = existingManifest?.createdAt
    ?? (deps.now ?? (() => new Date().toISOString()))()

  const desired = isFoundationV2Content(input.content)
    ? buildArchitectV2DesiredEntries(input.content)
    : buildArchitectV1DesiredEntries(input.content)
  const plan = planArchitectDesiredEntries(
    desired,
    deps.codexStore.list(),
    previousReceipt?.entryVersions,
  )

  const material = materializeArchitectFinalizationTransitions({
    ops: plan.ops,
    current: deps.codexStore.list(),
    now: createdAt,
  })

  // Pure runtime truth — no snapshot write, no pipeline memory mutation.
  const nextTruth = deps.pipeline.previewBookBibleDraftState(
    input.runtimeProjection,
    foundationVersion,
    { createdAt },
  )

  const existingChapterSnapshot = deps.pipeline.getChapterSnapshot(0) ?? null

  const draftFiles = deps.draftStore.planMarkRevisionFinalFileRecords(
    input.bookRoot,
    input.draftIndex,
    input.revision,
    {
      content: input.content,
      formatReport: input.formatReport,
    },
  )
  const synopsisPlan = isFoundationV2Content(input.content)
    ? new SynopsisStore(input.bookRoot).planPublish({
        text: input.content.synopsis!,
        expectedVersion: input.expectedSynopsisVersion!,
        source: synopsisSourceForRevision(input.revisionSource ?? 'architect'),
        draftIndex: input.draftIndex,
        draftRevision: input.revision,
        createdAt,
        openingContract: input.content.opening_contract!,
      })
    : undefined

  const entryVersions = {
    ...(previousReceipt?.entryVersions ?? {}),
    ...material.entryVersions,
  }

  const receipt = {
    schemaVersion: 1 as const,
    bookId: input.bookId,
    draftIndex: input.draftIndex,
    revision: input.revision,
    foundationVersion: foundationVersion as 1 | 2,
    contentHash,
    entryVersions,
    committedAt: createdAt,
  }

  const { prepareInput } = planArchitectFinalizationUnitOfWork({
    bookId: input.bookId,
    draftIndex: input.draftIndex,
    revision: input.revision,
    contentHash,
    createdAt,
    transitions: material.transitions,
    nextTruth,
    existingSnapshot: existingChapterSnapshot,
    draftFiles,
    ...(synopsisPlan
      ? {
          extraFiles: [{
            path: synopsisPlan.path,
            content: synopsisPlan.content,
          }],
        }
      : {}),
    receipt,
  })

  // Durable commit only. On fault: leave in-memory state unchanged for retry.
  deps.transaction.coordinator.execute(prepareInput)

  // Post-commit: reload disk truth into memory, then lifecycle.
  deps.codexStore.reloadFromDisk()
  deps.transaction.reloadSnapshotFromDisk?.()
  deps.transaction.reloadMetadataFromDisk?.()
  deps.pipeline.acceptBookBibleDraftAfterDurableCommit(nextTruth, 'user')

  return {
    mode: 'applied',
    changedIds: [...material.changedIds],
    conflicts: plan.conflicts.map(toSharedConflict),
  }
}

function synopsisSourceForRevision(
  source: DraftRevision['source'],
): 'author' | 'synopsis' {
  return source === 'architect' || source === 'ai-revise'
    ? 'synopsis'
    : 'author'
}

function persistArchitectProposals(
  input: FinalizeArchitectDraftInput,
  deps: FinalizeArchitectDraftDependencies,
  priorEntryVersions: Readonly<Record<string, number>>,
): BookBibleFinalizationResult {
  if (input.baseBibleRevision === undefined) {
    throw new Error('Chapter >= 1 Architect proposal requires the current final Bible revision')
  }

  const desired = isFoundationV2Content(input.content)
    ? buildArchitectV2ProposalEntries(input.content)
    : buildArchitectV1DesiredEntries(input.content)
  const prefix = [
    'architect',
    input.bookId,
    `ch${input.chapter}`,
    `draft${input.draftIndex}`,
    `rev${input.revision}`,
  ].join(':')
  const createdAt = input.revisionCreatedAt
  const codexProposal = buildArchitectChangeProposal({
    bookId: input.bookId,
    proposalId: `${prefix}:codex`,
    sourceChapter: input.chapter,
    desired,
    current: deps.codexStore.list(),
    priorManagedIds: Object.keys(priorEntryVersions),
    createdAt,
    rationale: `Architect chapter ${input.chapter} regeneration`,
  })
  const currentBible = deps.pipeline.runtimeState().bookBible
  const bibleProposals = buildArchitectBibleProposals({
    bookId: input.bookId,
    chapter: input.chapter,
    baseRevision: input.baseBibleRevision,
    current: {
      storyFrame: currentBible.storyFrame,
      volumeMap: currentBible.volumeMap,
      roles: currentBible.roles,
      bookRules: currentBible.bookRules,
      pendingHooks: currentBible.rawPendingHooks,
    },
    desired: input.runtimeProjection,
    sections: ['storyFrame', 'volumeMap'],
    idPrefix: `${prefix}:bible:`,
    createdAt,
  }) ?? []

  const codexStore = deps.codexProposalStore ?? CodexProposalStore.load(input.bookRoot)
  const created: Array<() => void> = []
  let synopsisProposalId: string | undefined
  try {
    if (codexProposal) {
      createCodexProposalOnce(codexStore, codexProposal, created)
    }
    for (const proposal of bibleProposals) {
      createBibleProposalOnce(deps.editProposalStore, proposal, created)
    }
    if (isFoundationV2Content(input.content)) {
      const currentSynopsis = new SynopsisStore(input.bookRoot).read('canonical')
      if (input.content.synopsis!.trim() !== currentSynopsis.text.trim()) {
        const synopsisProposal = new SynopsisStore(input.bookRoot).createProposal({
          id: `${prefix}:synopsis`,
          text: input.content.synopsis!,
          baseVersion: input.expectedSynopsisVersion!,
          draftIndex: input.draftIndex,
          draftRevision: input.revision,
          createdAt,
        })
        synopsisProposalId = synopsisProposal.id
      }
    }
  } catch (error) {
    rollbackAndThrow(error, created)
  }

  return {
    mode: 'proposed',
    ...(codexProposal ? { codexProposalId: codexProposal.id } : {}),
    bibleProposalIds: bibleProposals.map((proposal) => proposal.id),
    ...(synopsisProposalId ? { synopsisProposalId } : {}),
  }
}

function createCodexProposalOnce(
  store: CodexProposalStore,
  proposal: CodexChangeProposal,
  undos: Array<() => void>,
): void {
  const existing = store.read(proposal.id)
  if (existing) {
    assertSameProposal(existing, proposal)
    return
  }
  store.create(proposal)
  undos.push(() => store.delete(proposal.id))
}

function createBibleProposalOnce(
  store: EditProposalStore,
  proposal: EditProposal,
  undos: Array<() => void>,
): void {
  const existing = store.read(proposal.id)
  if (existing) {
    assertSameProposal(existing, proposal)
    return
  }
  store.create(proposal)
  undos.push(() => store.delete(proposal.id))
}

function assertSameProposal(existing: unknown, desired: unknown): void {
  if (JSON.stringify(existing) !== JSON.stringify(desired)) {
    throw new Error('Architect proposal id collision with different content')
  }
}

function toSharedConflict(conflict: ArchitectFinalizationConflict): {
  code: string
  message: string
  entryId?: string
} {
  return {
    code: conflict.code,
    message: conflict.message,
    ...(conflict.entryId !== undefined ? { entryId: conflict.entryId } : {}),
  }
}

function rollbackAndThrow(error: unknown, undos: readonly (() => void)[]): never {
  const rollbackErrors: unknown[] = []
  for (const undo of [...undos].reverse()) {
    try {
      undo()
    } catch (rollbackError) {
      rollbackErrors.push(rollbackError)
    }
  }
  if (rollbackErrors.length > 0) {
    throw new AggregateError(
      [error, ...rollbackErrors],
      'Architect finalization failed and rollback was incomplete',
    )
  }
  throw error
}
