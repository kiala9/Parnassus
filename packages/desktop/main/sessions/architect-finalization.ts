import {
  ArchitectFinalizationReceiptStore,
  CodexProposalStore,
  buildArchitectBibleProposals,
  buildArchitectChangeProposal,
  buildArchitectV1DesiredEntries,
  buildArchitectV2DesiredEntries,
  buildArchitectV2ProposalEntries,
  hashString,
  planArchitectDesiredEntries,
  type ArchitectFinalizationConflict,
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
import type { BookBibleFinalizationResult } from '../../shared/ipc-contract.js'
import { isFoundationV2Content } from '../../shared/bookbible-draft-content.js'
import { BookBibleDraftStore } from './bookbible-draft-store.js'

export interface FinalizeArchitectDraftInput {
  readonly bookId: string
  readonly bookRoot: string
  readonly draftIndex: number
  readonly revision: number
  readonly revisionCreatedAt: string
  readonly chapter: number
  readonly expectedFoundationVersion?: 1 | 2
  readonly content: FoundationDraft
  readonly formatReport: BookBibleFormatReport
  readonly runtimeProjection: Parameters<Pipeline['applyBookBibleDraftTransaction']>[0]
  /** Required only for chapter >= 1 Bible proposals. */
  readonly baseBibleRevision?: number
}

export interface FinalizeArchitectDraftDependencies {
  readonly pipeline: Pipeline
  readonly codexStore: CodexStore
  readonly editProposalStore: EditProposalStore
  readonly draftStore: BookBibleDraftStore
  readonly codexProposalStore?: CodexProposalStore
  readonly now?: () => string
}

/**
 * Chapter 0 commits the entire foundation boundary with reverse-order undo.
 * Later chapters persist proposals only and never mutate canonical truth.
 */
export function finalizeArchitectDraft(
  input: FinalizeArchitectDraftInput,
  deps: FinalizeArchitectDraftDependencies,
): BookBibleFinalizationResult {
  const foundationVersion = isFoundationV2Content(input.content) ? 2 : 1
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

  const desired = isFoundationV2Content(input.content)
    ? buildArchitectV2DesiredEntries(input.content)
    : buildArchitectV1DesiredEntries(input.content)
  const plan = planArchitectDesiredEntries(
    desired,
    deps.codexStore.list(),
    previousReceipt?.entryVersions,
  )
  const undos: Array<() => void> = []
  let emitLifecycle: (() => void) | undefined
  let result: BookBibleFinalizationResult | undefined

  try {
    const codex = deps.codexStore.applyBatchForSeed(plan.ops)
    undos.push(codex.undo)

    const runtime = deps.pipeline.applyBookBibleDraftTransaction(
      input.runtimeProjection,
      'user',
      foundationVersion,
    )
    undos.push(runtime.undo)
    emitLifecycle = runtime.commit

    const draft = deps.draftStore.markRevisionFinalTransaction(
      input.bookRoot,
      input.draftIndex,
      input.revision,
      {
        content: input.content,
        formatReport: input.formatReport,
      },
    )
    undos.push(draft.undo)

    const entryVersions = {
      ...(previousReceipt?.entryVersions ?? {}),
    }
    for (const op of plan.ops) {
      const id = op.input.id
      if (!id) continue
      const committed = deps.codexStore.get(id)
      if (committed?.source === 'architect') {
        entryVersions[id] = committed.version
      }
    }

    receiptStore.write({
      schemaVersion: 1,
      bookId: input.bookId,
      draftIndex: input.draftIndex,
      revision: input.revision,
      foundationVersion,
      contentHash,
      entryVersions,
      committedAt: (deps.now ?? (() => new Date().toISOString()))(),
    })

    result = {
      mode: 'applied',
      changedIds: codex.changedIds,
      conflicts: plan.conflicts.map(toSharedConflict),
    }
  } catch (error) {
    rollbackAndThrow(error, undos)
  }

  // Pipeline/DecisionsLog consumers observe success only after every durable
  // store (including the ownership receipt) has committed.
  emitLifecycle?.()
  return result!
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
  try {
    if (codexProposal) {
      createCodexProposalOnce(codexStore, codexProposal, created)
    }
    for (const proposal of bibleProposals) {
      createBibleProposalOnce(deps.editProposalStore, proposal, created)
    }
  } catch (error) {
    rollbackAndThrow(error, created)
  }

  return {
    mode: 'proposed',
    ...(codexProposal ? { codexProposalId: codexProposal.id } : {}),
    bibleProposalIds: bibleProposals.map((proposal) => proposal.id),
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
