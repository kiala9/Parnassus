import { randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  captureNodeSnapshot,
  composeAnchoredSegments,
  EditProposalStore,
  hashString,
} from '@muses/writing-core'
import {
  EditProposalSchema,
  type EditBaseRef,
  type EditProposal,
  type EditProposalTarget,
  type OutlineContentRef,
  type OutlineDocument,
} from '@muses/writing-contracts'
import type {
  IpcRequest,
  IpcResponse,
  RendererEvents,
} from '../../shared/ipc-contract.js'
import type { ChapterContentVersionStore, OutlineSnapshotStore } from '@muses/writing-core'
import type { Pipeline } from '@muses/writing-core'
import { commitLiveBibleEdit, findDraftRevision, requireFinalBibleDraft } from '../sessions/live-bible-edit.js'
import {
  readWorkshopSection,
  replaceWorkshopTextSection,
} from '../../shared/bookbible-draft-content.js'

type Broadcast = <K extends keyof RendererEvents>(
  channel: K,
  payload: RendererEvents[K],
) => void

type HandlerIpcMain = Pick<typeof ipcMain, 'handle'>

type CurrentBook = {
  summary: {
    bookId: string
    path: string
  }
  editProposalStore: EditProposalStore
  chapterContentVersionStore: ChapterContentVersionStore
  outlineSnapshotStore: OutlineSnapshotStore
  pipeline: Pick<Pipeline, 'applyLiveBibleEdit'>
}

type OutlineReadSeam = {
  peekDocument(bookId: string): { doc: OutlineDocument; version: number }
  getDocumentForExternalMutation(bookId: string, expectedVersion: number): { doc: OutlineDocument; version: number }
}

export interface EditProposalHandlersDeps {
  outlineHandlers: OutlineReadSeam
  ipcMain?: HandlerIpcMain
  getCurrentBook: () => CurrentBook | null
  broadcast?: Broadcast
  now?: () => string
  createId?: () => string
  createSegmentId?: () => string
  nextSaveSeq?: () => number
}

export class EditProposalHandlers {
  constructor(private readonly deps: Required<Omit<EditProposalHandlersDeps, 'ipcMain'>>) {}

  create(input: IpcRequest['edit-proposal:create']): IpcResponse['edit-proposal:create'] {
    const current = this.currentBook(input.bookId)
    const now = input.createdAt ?? this.deps.now()
    const target = input.target
    const baseRef = input.baseRef ?? this.materializeBaseRef(current, target)
    const baseOwnerHash = this.baseOwnerHash(current, target, baseRef)
    const proposal = EditProposalSchema.parse({
      id: input.id ?? this.deps.createId(),
      target,
      baseRef,
      segments: input.segments.map((segment) => ({
        id: segment.id?.trim() || this.deps.createSegmentId(),
        anchor: segment.anchor,
        newText: segment.newText,
        ...(segment.reason !== undefined ? { reason: segment.reason } : {}),
      })),
      createdAt: now,
      updatedAt: now,
      ...(baseOwnerHash !== undefined ? { baseOwnerHash } : {}),
    })
    const saved = current.editProposalStore.create(proposal)
    this.emit(input.bookId, saved.id, saved, 'create')
    return saved
  }

  list(input: IpcRequest['edit-proposal:list']): IpcResponse['edit-proposal:list'] {
    return this.currentBook(input.bookId).editProposalStore.list(
      input.target ? { target: input.target } : {},
    )
  }

  read(input: IpcRequest['edit-proposal:read']): IpcResponse['edit-proposal:read'] {
    return this.currentBook(input.bookId).editProposalStore.read(input.proposalId)
  }

  resolve(input: IpcRequest['edit-proposal:resolve']): IpcResponse['edit-proposal:resolve'] {
    if (input.resolution !== 'rejected' && input.resolution !== 'cancelled') {
      throw new Error(`Unsupported edit proposal resolution '${input.resolution}'`)
    }
    const current = this.currentBook(input.bookId)
    const existing = current.editProposalStore.read(input.proposalId)
    if (!existing) throw new Error(`Edit proposal ${input.proposalId} not found`)

    const selected = input.itemIds ? new Set(input.itemIds) : null
    const skippedStatus = input.resolution === 'rejected' ? 'rejected' : 'skipped'
    const reason = input.reason ?? input.resolution
    const updated = current.editProposalStore.update({
      ...existing,
      status: 'resolved',
      updatedAt: this.deps.now(),
      segments: existing.segments.map((segment) => {
        if (segment.status !== 'pending') return segment
        if (selected && !selected.has(segment.id)) return segment
        return { ...segment, status: skippedStatus, reason }
      }),
    })
    this.emit(input.bookId, updated.id, updated, 'resolve')
    return updated
  }

  applyItems(input: IpcRequest['edit-proposal:apply-items']): IpcResponse['edit-proposal:apply-items'] {
    const current = this.currentBook(input.bookId)
    const existing = this.requireProposal(current, input.proposalId)
    if (existing.target.kind === 'bible' && existing.baseRef.kind === 'bible') {
      return this.applyBibleItems(current, input, existing as EditProposal & {
        target: Extract<EditProposalTarget, { kind: 'bible' }>
        baseRef: Extract<EditBaseRef, { kind: 'bible' }>
      })
    }
    if (existing.target.kind !== 'node' || existing.baseRef.kind !== 'node') {
      throw new Error('edit-proposal: apply-items node branch requires a node proposal')
    }
    if (input.expectedOutlineVersion === undefined) {
      throw new Error('edit-proposal: expectedOutlineVersion is required for node apply')
    }

    const node = this.requireLiveNode(input.bookId, input.expectedOutlineVersion, existing.target, existing.baseRef.nodeVersion)
    const baseText = this.readFrozenNodeBase(current, existing.baseRef)
    const baseHash = hashString(baseText)
    if (!existing.baseRef.textHash || existing.baseRef.textHash !== baseHash) {
      throw new Error('edit-proposal: frozen chapter text hash mismatch')
    }
    const currentText = this.readCurrentChapterText(current.chapterContentVersionStore, existing.target.chapterNumber)
    const currentHash = hashString(currentText)
    const allowedCurrentHash = existing.lastAppliedHash ?? existing.baseRef.textHash
    if (currentHash !== allowedCurrentHash) {
      throw new Error('edit-proposal: chapter text changed since proposal was captured')
    }

    const selected = new Set(input.itemIds)
    const activeIds = [
      ...existing.segments
        .filter((segment) => segment.status === 'applied')
        .map((segment) => segment.id),
      ...existing.segments
        .filter((segment) => segment.status === 'pending' && selected.has(segment.id))
        .map((segment) => segment.id),
    ]
    const composed = composeAnchoredSegments({
      baseText,
      segments: existing.segments,
      activeIds,
      now: this.deps.now,
    })
    const resultById = new Map(composed.items.map((item) => [item.id, item]))
    const finalHash = hashString(composed.finalText)
    let latestRef = existing.latestNodeContentRef
    if (finalHash !== currentHash) {
      latestRef = current.chapterContentVersionStore.commitVersion(
        existing.target.chapterNumber,
        { text: composed.finalText },
      )
      current.outlineSnapshotStore.snapshot(
        existing.target.nodeId,
        captureNodeSnapshot(node, current.chapterContentVersionStore),
        { trigger: 'auto', label: `编辑提案 ${existing.id}` },
      )
      this.deps.broadcast('event:node-snapshot', {
        bookId: input.bookId,
        nodeId: existing.target.nodeId,
        reason: 'snapshot',
      })
    }

    const updated = current.editProposalStore.update({
      ...existing,
      status: this.statusAfterNodeMutation(existing.segments.map((segment) => {
        const result = resultById.get(segment.id)
        if (!selected.has(segment.id) || segment.status !== 'pending' || !result) return segment
        if (result.status === 'conflict') {
          return { ...segment, status: 'conflict', reason: result.reason }
        }
        if (result.status !== 'applied' || !result.rangeBefore || !result.rangeAfter || !latestRef) return segment
        return {
          ...segment,
          status: 'applied',
          appliedAt: result.appliedAt ?? this.deps.now(),
          undo: {
            appliedAt: result.appliedAt ?? this.deps.now(),
            ownerHashBefore: currentHash,
            ownerHashAfter: finalHash,
            rangeBefore: result.rangeBefore,
            rangeAfter: result.rangeAfter,
            oldText: segment.anchor.oldText,
            newText: segment.newText,
            nodeContentRef: latestRef,
          },
        }
      })),
      segments: existing.segments.map((segment) => {
        const result = resultById.get(segment.id)
        if (!selected.has(segment.id) || segment.status !== 'pending' || !result) return segment
        if (result.status === 'conflict') {
          return { ...segment, status: 'conflict', reason: result.reason }
        }
        if (result.status !== 'applied' || !result.rangeBefore || !result.rangeAfter || !latestRef) return segment
        return {
          ...segment,
          status: 'applied',
          appliedAt: result.appliedAt ?? this.deps.now(),
          undo: {
            appliedAt: result.appliedAt ?? this.deps.now(),
            ownerHashBefore: currentHash,
            ownerHashAfter: finalHash,
            rangeBefore: result.rangeBefore,
            rangeAfter: result.rangeAfter,
            oldText: segment.anchor.oldText,
            newText: segment.newText,
            nodeContentRef: latestRef,
          },
        }
      }),
      updatedAt: this.deps.now(),
      lastAppliedHash: finalHash,
      latestNodeContentRef: latestRef,
      lastAppliedAt: this.deps.now(),
    })
    this.emit(input.bookId, updated.id, updated, 'apply')
    return updated
  }

  private rebaseSiblingBibleProposals(
    current: CurrentBook,
    bookId: string,
    appliedProposalId: string,
    changedSection: Extract<EditProposalTarget, { kind: 'bible' }>['section'],
    previousRevision: number,
    nextRevision: number,
  ): void {
    for (const proposal of current.editProposalStore.list()) {
      if (
        proposal.id === appliedProposalId
        || proposal.target.kind !== 'bible'
        || proposal.baseRef.kind !== 'bible'
        || proposal.target.section === changedSection
        || !proposal.segments.some((segment) => segment.status === 'pending')
        || (proposal.latestBibleRevision ?? proposal.baseRef.revision) !== previousRevision
      ) {
        continue
      }
      const rebased = current.editProposalStore.update({
        ...proposal,
        latestBibleRevision: nextRevision,
        updatedAt: this.deps.now(),
      })
      this.emit(bookId, rebased.id, rebased, 'rebase')
    }
  }

  revertItem(input: IpcRequest['edit-proposal:revert-item']): IpcResponse['edit-proposal:revert-item'] {
    const current = this.currentBook(input.bookId)
    const existing = this.requireProposal(current, input.proposalId)
    if (existing.target.kind === 'bible' && existing.baseRef.kind === 'bible') {
      return this.revertBibleItem(current, input, existing as EditProposal & {
        target: Extract<EditProposalTarget, { kind: 'bible' }>
        baseRef: Extract<EditBaseRef, { kind: 'bible' }>
      })
    }
    if (existing.target.kind !== 'node' || existing.baseRef.kind !== 'node') {
      throw new Error('edit-proposal: revert-item node branch requires a node proposal')
    }
    if (input.expectedOutlineVersion === undefined) {
      throw new Error('edit-proposal: expectedOutlineVersion is required for node revert')
    }

    const node = this.requireLiveNode(input.bookId, input.expectedOutlineVersion, existing.target, existing.baseRef.nodeVersion)
    const target = existing.segments.find((segment) => segment.id === input.itemId)
    if (!target || target.status !== 'applied' || !target.undo) {
      throw new Error(`edit-proposal: segment ${input.itemId} is not applied`)
    }
    const currentText = this.readCurrentChapterText(current.chapterContentVersionStore, existing.target.chapterNumber)
    const currentHash = hashString(currentText)
    if (!existing.lastAppliedHash || currentHash !== existing.lastAppliedHash) {
      throw new Error('edit-proposal: chapter text changed since proposal was applied')
    }

    const baseText = this.readFrozenNodeBase(current, existing.baseRef)
    const activeIds = existing.segments
      .filter((segment) => segment.status === 'applied' && segment.id !== input.itemId)
      .map((segment) => segment.id)
    const composed = composeAnchoredSegments({
      baseText,
      segments: existing.segments,
      activeIds,
      now: this.deps.now,
    })
    const activeConflict = composed.items.find((item) => activeIds.includes(item.id) && item.status === 'conflict')
    if (activeConflict) {
      throw new Error(`edit-proposal: cannot recompose active segment ${activeConflict.id}: ${activeConflict.reason}`)
    }

    const finalHash = hashString(composed.finalText)
    let latestRef = existing.latestNodeContentRef
    if (finalHash !== currentHash) {
      latestRef = current.chapterContentVersionStore.commitVersion(
        existing.target.chapterNumber,
        { text: composed.finalText },
      )
      current.outlineSnapshotStore.snapshot(
        existing.target.nodeId,
        captureNodeSnapshot(node, current.chapterContentVersionStore),
        { trigger: 'auto', label: `撤销编辑提案 ${input.itemId}` },
      )
      this.deps.broadcast('event:node-snapshot', {
        bookId: input.bookId,
        nodeId: existing.target.nodeId,
        reason: 'snapshot',
      })
    }

    const segments = existing.segments.map((segment) =>
      segment.id === input.itemId ? { ...segment, status: 'reverted' as const } : segment,
    )
    const updated = current.editProposalStore.update({
      ...existing,
      status: this.statusAfterNodeMutation(segments),
      segments,
      updatedAt: this.deps.now(),
      lastAppliedHash: finalHash,
      latestNodeContentRef: latestRef,
      lastAppliedAt: this.deps.now(),
    })
    this.emit(input.bookId, updated.id, updated, 'revert')
    return updated
  }

  private currentBook(bookId: string): CurrentBook {
    const current = this.deps.getCurrentBook()
    if (!current || current.summary.bookId !== bookId) {
      throw new Error(`edit-proposal: no active book store for ${bookId}`)
    }
    return current
  }

  private requireProposal(current: CurrentBook, proposalId: string): EditProposal {
    const proposal = current.editProposalStore.read(proposalId)
    if (!proposal) throw new Error(`Edit proposal ${proposalId} not found`)
    return proposal
  }

  private requireLiveNode(
    bookId: string,
    expectedOutlineVersion: number,
    target: Extract<EditProposalTarget, { kind: 'node' }>,
    expectedNodeVersion: number,
  ) {
    const { doc } = this.deps.outlineHandlers.getDocumentForExternalMutation(bookId, expectedOutlineVersion)
    const node = doc.nodes[target.nodeId]
    if (!node || node.type !== 'chapter') {
      throw new Error(`Chapter node ${target.nodeId} not found`)
    }
    if (node.pipelineChapter !== target.chapterNumber) {
      throw new Error(`Chapter node ${target.nodeId} chapter mismatch`)
    }
    if (node.version !== expectedNodeVersion) {
      throw new Error(`Chapter node version changed: expected ${expectedNodeVersion}, current ${node.version}`)
    }
    return node
  }

  private readFrozenNodeBase(current: CurrentBook, baseRef: Extract<EditBaseRef, { kind: 'node' }>): string {
    const artifacts = current.chapterContentVersionStore.readVersion(baseRef.contentRef)
    if (!artifacts) {
      throw new Error(`Chapter ${baseRef.contentRef.chapterNumber} content version ${baseRef.contentRef.contentVersion} is not available`)
    }
    return artifacts.text
  }

  private readCurrentChapterText(seam: ChapterContentVersionStore, chapterNumber: number): string {
    const contentVersion = seam.currentVersion(chapterNumber)
    if (contentVersion === null) {
      throw new Error(`Chapter ${chapterNumber} content is not available`)
    }
    const artifacts = seam.readVersion({ chapterNumber, contentVersion })
    if (!artifacts) {
      throw new Error(`Chapter ${chapterNumber} content version ${contentVersion} is not available`)
    }
    return artifacts.text
  }

  private statusAfterNodeMutation(segments: EditProposal['segments']): EditProposal['status'] {
    if (segments.some((segment) => segment.status === 'applied')) {
      return segments.some((segment) => segment.status === 'pending' || segment.status === 'conflict')
        ? 'partially-applied'
        : 'applied'
    }
    return segments.some((segment) => segment.status === 'reverted') ? 'resolved' : 'pending'
  }

  private applyBibleItems(
    current: CurrentBook,
    input: IpcRequest['edit-proposal:apply-items'],
    existing: EditProposal & {
      target: Extract<EditProposalTarget, { kind: 'bible' }>
      baseRef: Extract<EditBaseRef, { kind: 'bible' }>
    },
  ): EditProposal {
    const { draft } = requireFinalBibleDraft(current.summary.path)
    const expectedRevision = existing.latestBibleRevision ?? existing.baseRef.revision
    if (draft.activeRevision !== expectedRevision) {
      throw new Error(`edit-proposal: bible revision changed: expected ${expectedRevision}, current ${draft.activeRevision}`)
    }
    const frozen = findDraftRevision(draft, existing.baseRef.revision)
    const active = findDraftRevision(draft, draft.activeRevision ?? existing.baseRef.revision)
    const baseText = readWorkshopSection(frozen.content, existing.target.section)
    const currentText = readWorkshopSection(active.content, existing.target.section)
    const currentHash = hashString(currentText)
    const allowedHash = existing.lastAppliedHash ?? existing.baseOwnerHash ?? hashString(baseText)
    if (currentHash !== allowedHash) {
      throw new Error('edit-proposal: bible section text changed since proposal was captured')
    }

    const selected = new Set(input.itemIds)
    const activeIds = [
      ...existing.segments
        .filter((segment) => segment.status === 'applied')
        .map((segment) => segment.id),
      ...existing.segments
        .filter((segment) => segment.status === 'pending' && selected.has(segment.id))
        .map((segment) => segment.id),
    ]
    const composed = composeAnchoredSegments({
      baseText,
      segments: existing.segments,
      activeIds,
      now: this.deps.now,
    })
    const resultById = new Map(composed.items.map((item) => [item.id, item]))
    const finalHash = hashString(composed.finalText)
    let latestRevision = existing.latestBibleRevision
    if (finalHash !== currentHash) {
      const edited = replaceWorkshopTextSection(
        active.content,
        existing.target.section,
        composed.finalText,
      )
      const committed = commitLiveBibleEdit({
        bookRoot: current.summary.path,
        pipeline: current.pipeline,
        edited,
        label: `编辑提案 ${existing.id}`,
        baseRevision: draft.activeRevision,
        clientSessionId: `edit-proposal:${existing.id}`,
        nextSaveSeq: this.deps.nextSaveSeq,
      })
      latestRevision = committed.revision
      this.deps.broadcast('event:bookbible-live-edited', {
        bookId: input.bookId,
        revision: committed.revision,
      })
    }

    const appliedAt = this.deps.now()
    const segments = existing.segments.map((segment) => {
      const result = resultById.get(segment.id)
      if (!selected.has(segment.id) || segment.status !== 'pending' || !result) return segment
      if (result.status === 'conflict') {
        return { ...segment, status: 'conflict' as const, reason: result.reason }
      }
      if (result.status !== 'applied' || !result.rangeBefore || !result.rangeAfter || latestRevision === undefined) {
        return segment
      }
      return {
        ...segment,
        status: 'applied' as const,
        appliedAt,
        undo: {
          appliedAt,
          ownerHashBefore: currentHash,
          ownerHashAfter: finalHash,
          rangeBefore: result.rangeBefore,
          rangeAfter: result.rangeAfter,
          oldText: segment.anchor.oldText,
          newText: segment.newText,
          bibleRevision: latestRevision,
        },
      }
    })
    const updated = current.editProposalStore.update({
      ...existing,
      status: this.statusAfterNodeMutation(segments),
      segments,
      updatedAt: this.deps.now(),
      lastAppliedHash: finalHash,
      latestBibleRevision: latestRevision,
      lastAppliedAt: this.deps.now(),
    })
    this.emit(input.bookId, updated.id, updated, 'apply')
    if (latestRevision !== undefined && latestRevision !== expectedRevision) {
      this.rebaseSiblingBibleProposals(
        current,
        input.bookId,
        updated.id,
        existing.target.section,
        expectedRevision,
        latestRevision,
      )
    }
    return updated
  }

  private revertBibleItem(
    current: CurrentBook,
    input: IpcRequest['edit-proposal:revert-item'],
    existing: EditProposal & {
      target: Extract<EditProposalTarget, { kind: 'bible' }>
      baseRef: Extract<EditBaseRef, { kind: 'bible' }>
    },
  ): EditProposal {
    const { draft } = requireFinalBibleDraft(current.summary.path)
    if (existing.latestBibleRevision === undefined || draft.activeRevision !== existing.latestBibleRevision) {
      throw new Error(`edit-proposal: bible revision changed: expected ${existing.latestBibleRevision}, current ${draft.activeRevision}`)
    }
    const target = existing.segments.find((segment) => segment.id === input.itemId)
    if (!target || target.status !== 'applied' || !target.undo) {
      throw new Error(`edit-proposal: segment ${input.itemId} is not applied`)
    }
    const active = findDraftRevision(draft, draft.activeRevision)
    const currentText = readWorkshopSection(active.content, existing.target.section)
    const currentHash = hashString(currentText)
    if (!existing.lastAppliedHash || currentHash !== existing.lastAppliedHash) {
      throw new Error('edit-proposal: bible section text changed since proposal was applied')
    }
    const frozen = findDraftRevision(draft, existing.baseRef.revision)
    const baseText = readWorkshopSection(frozen.content, existing.target.section)
    const activeIds = existing.segments
      .filter((segment) => segment.status === 'applied' && segment.id !== input.itemId)
      .map((segment) => segment.id)
    const composed = composeAnchoredSegments({
      baseText,
      segments: existing.segments,
      activeIds,
      now: this.deps.now,
    })
    const activeConflict = composed.items.find((item) => activeIds.includes(item.id) && item.status === 'conflict')
    if (activeConflict) {
      throw new Error(`edit-proposal: cannot recompose active segment ${activeConflict.id}: ${activeConflict.reason}`)
    }

    const finalHash = hashString(composed.finalText)
    let latestRevision = existing.latestBibleRevision
    if (finalHash !== currentHash) {
      const edited = replaceWorkshopTextSection(
        active.content,
        existing.target.section,
        composed.finalText,
      )
      const committed = commitLiveBibleEdit({
        bookRoot: current.summary.path,
        pipeline: current.pipeline,
        edited,
        label: `撤销编辑提案 ${input.itemId}`,
        baseRevision: draft.activeRevision,
        clientSessionId: `edit-proposal:${existing.id}`,
        nextSaveSeq: this.deps.nextSaveSeq,
      })
      latestRevision = committed.revision
      this.deps.broadcast('event:bookbible-live-edited', {
        bookId: input.bookId,
        revision: committed.revision,
      })
    }

    const segments = existing.segments.map((segment) =>
      segment.id === input.itemId ? { ...segment, status: 'reverted' as const } : segment,
    )
    const updated = current.editProposalStore.update({
      ...existing,
      status: this.statusAfterNodeMutation(segments),
      segments,
      updatedAt: this.deps.now(),
      lastAppliedHash: finalHash,
      latestBibleRevision: latestRevision,
      lastAppliedAt: this.deps.now(),
    })
    this.emit(input.bookId, updated.id, updated, 'revert')
    return updated
  }

  private materializeBaseRef(current: CurrentBook, target: EditProposalTarget): EditBaseRef {
    if (target.kind === 'bible') {
      const { draft } = requireFinalBibleDraft(current.summary.path)
      return { kind: 'bible', revision: draft.activeRevision ?? draft.finalRevision ?? 1 }
    }

    const { doc } = this.deps.outlineHandlers.peekDocument(current.summary.bookId)
    const node = doc.nodes[target.nodeId]
    if (!node || node.type !== 'chapter') {
      throw new Error(`Chapter node ${target.nodeId} not found`)
    }
    const contentRef = current.chapterContentVersionStore.captureRef(target.chapterNumber)
    if (!contentRef) {
      throw new Error(`Chapter ${target.chapterNumber} content is not available`)
    }
    const artifacts = current.chapterContentVersionStore.readVersion(contentRef)
    if (!artifacts) {
      throw new Error(`Chapter ${target.chapterNumber} content version ${contentRef.contentVersion} is not available`)
    }
    return {
      kind: 'node',
      contentRef,
      nodeVersion: node.version,
      textHash: hashString(artifacts.text),
    }
  }

  private baseOwnerHash(
    current: CurrentBook,
    target: EditProposalTarget,
    baseRef: EditBaseRef,
  ): string | undefined {
    if (target.kind !== baseRef.kind) return undefined
    if (target.kind === 'node' && baseRef.kind === 'node') {
      return this.hashNodeBase(current.chapterContentVersionStore, baseRef.contentRef)
    }
    if (target.kind === 'bible' && baseRef.kind === 'bible') {
      const { draft } = requireFinalBibleDraft(current.summary.path)
      const revision = findDraftRevision(draft, baseRef.revision)
      return hashString(readWorkshopSection(revision.content, target.section))
    }
    return undefined
  }

  private hashNodeBase(seam: ChapterContentVersionStore, contentRef: OutlineContentRef): string {
    const artifacts = seam.readVersion(contentRef)
    if (!artifacts) {
      throw new Error(`Chapter ${contentRef.chapterNumber} content version ${contentRef.contentVersion} is not available`)
    }
    return hashString(artifacts.text)
  }

  private emit(
    bookId: string,
    proposalId: string,
    proposal: EditProposal,
    reason: RendererEvents['event:edit-proposal-updated']['reason'],
  ): void {
    this.deps.broadcast('event:edit-proposal-updated', {
      bookId,
      proposalId,
      proposal,
      reason,
    })
  }
}

export function wireEditProposalHandlers(deps: EditProposalHandlersDeps): EditProposalHandlers {
  const handlerIpcMain = deps.ipcMain ?? ipcMain
  const handlers = new EditProposalHandlers({
    outlineHandlers: deps.outlineHandlers,
    getCurrentBook: deps.getCurrentBook,
    broadcast: deps.broadcast ?? defaultBroadcast,
    now: deps.now ?? (() => new Date().toISOString()),
    createId: deps.createId ?? (() => randomUUID()),
    createSegmentId: deps.createSegmentId ?? (() => randomUUID()),
    nextSaveSeq: deps.nextSaveSeq ?? (() => Date.now()),
  })

  handlerIpcMain.handle('edit-proposal:create', (_e: IpcMainInvokeEvent, input: IpcRequest['edit-proposal:create']) =>
    handlers.create(input),
  )
  handlerIpcMain.handle('edit-proposal:list', (_e: IpcMainInvokeEvent, input: IpcRequest['edit-proposal:list']) =>
    handlers.list(input),
  )
  handlerIpcMain.handle('edit-proposal:read', (_e: IpcMainInvokeEvent, input: IpcRequest['edit-proposal:read']) =>
    handlers.read(input),
  )
  handlerIpcMain.handle('edit-proposal:resolve', (_e: IpcMainInvokeEvent, input: IpcRequest['edit-proposal:resolve']) =>
    handlers.resolve(input),
  )
  handlerIpcMain.handle('edit-proposal:apply-items', (_e: IpcMainInvokeEvent, input: IpcRequest['edit-proposal:apply-items']) =>
    handlers.applyItems(input),
  )
  handlerIpcMain.handle('edit-proposal:revert-item', (_e: IpcMainInvokeEvent, input: IpcRequest['edit-proposal:revert-item']) =>
    handlers.revertItem(input),
  )
  return handlers
}

function defaultBroadcast<K extends keyof RendererEvents>(
  channel: K,
  payload: RendererEvents[K],
): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send(channel, payload)
  }
}
