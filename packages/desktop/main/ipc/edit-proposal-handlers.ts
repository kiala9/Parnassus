import { randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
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
import type { ChapterContentVersionStore } from '@muses/writing-core'
import { findDraftRevision, requireFinalBibleDraft } from '../sessions/live-bible-edit.js'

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

  private currentBook(bookId: string): CurrentBook {
    const current = this.deps.getCurrentBook()
    if (!current || current.summary.bookId !== bookId) {
      throw new Error(`edit-proposal: no active book store for ${bookId}`)
    }
    return current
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
      return hashString(revision.content[target.section])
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
