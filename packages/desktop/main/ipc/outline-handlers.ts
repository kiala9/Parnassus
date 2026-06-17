import { readFile } from 'node:fs/promises'
import { ipcMain } from 'electron'
import {
  loadOutline, saveOutline, createEmptyOutlineDocument, migrateFromLegacy,
  repairChapterWordCounts,
  createNode, updateNode, deleteNode, moveNode, reorderChildren,
  updateSynopsis, certifySynopsis, markStale,
  addPlan, updatePlanStatus, setActivePlan,
} from '@muses/writing-core'
import type { OutlineDocument } from '@muses/writing-contracts'
import type { ChapterPreview } from '../../shared/ipc-contract.js'
import { buildChapterPreview, resolveChapterTextSource } from './chapter-preview.js'

const DEFAULT_PREVIEW_MAX_CHARS = 140

export interface OutlineHandlersDeps {
  getBookRoot: (bookId: string) => string
  getBookTitle: (bookId: string) => string
  getStagedOutlines: (bookId: string) => readonly import('@muses/writing-contracts').StagedOutline[]
}

export class OutlineHandlers {
  private docs = new Map<string, OutlineDocument>()

  constructor(private readonly deps: OutlineHandlersDeps) {}

  async load(bookId: string): Promise<OutlineDocument> {
    const bookRoot = this.deps.getBookRoot(bookId)
    let doc = await loadOutline(bookRoot)
    if (!doc) {
      const title = this.deps.getBookTitle(bookId)
      const staged = this.deps.getStagedOutlines(bookId)
      doc = await migrateFromLegacy(bookRoot, bookId, title, staged)
      await saveOutline(bookRoot, doc)
    } else {
      // Post-load repair: outlines migrated before Fix A (422eada4)
      // have completed chapters with wordCount=0. Derive from text.md.
      const result = await repairChapterWordCounts(bookRoot, doc)
      if (result.repaired > 0) {
        doc = result.document
        await saveOutline(bookRoot, doc)
      }
    }
    this.docs.set(bookId, doc)
    return doc
  }

  private getDoc(bookId: string, expectedVersion: number): OutlineDocument {
    const doc = this.docs.get(bookId)
    if (!doc) throw new Error(`outline for '${bookId}' not loaded`)
    if (doc.version !== expectedVersion) {
      throw new Error(`version mismatch: expected ${expectedVersion}, current ${doc.version}`)
    }
    return doc
  }

  private async persist(bookId: string, doc: OutlineDocument, event: Electron.IpcMainInvokeEvent): Promise<OutlineDocument> {
    const bookRoot = this.deps.getBookRoot(bookId)
    await saveOutline(bookRoot, doc)
    this.docs.set(bookId, doc)
    event.sender.send('outline:changed', doc)
    return doc
  }

  async createNode(event: Electron.IpcMainInvokeEvent, input: { bookId: string; parentId: string; node: any; position?: number; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = createNode(doc, input.parentId, input.node, input.position)
    return this.persist(input.bookId, updated, event)
  }

  async updateNode(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; patch: any; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = updateNode(doc, input.nodeId, input.patch)
    return this.persist(input.bookId, updated, event)
  }

  async deleteNode(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = deleteNode(doc, input.nodeId)
    return this.persist(input.bookId, updated, event)
  }

  async moveNode(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; newParentId: string; position?: number; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = moveNode(doc, input.nodeId, input.newParentId, input.position)
    return this.persist(input.bookId, updated, event)
  }

  async reorderChildren(event: Electron.IpcMainInvokeEvent, input: { bookId: string; parentId: string; newOrder: string[]; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = reorderChildren(doc, input.parentId, input.newOrder)
    return this.persist(input.bookId, updated, event)
  }

  async updateSynopsis(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; synopsisPatch: any; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = updateSynopsis(doc, input.nodeId, input.synopsisPatch)
    return this.persist(input.bookId, updated, event)
  }

  async certify(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; notes?: string; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = certifySynopsis(doc, input.nodeId, 'user', input.notes)
    return this.persist(input.bookId, updated, event)
  }

  async addPlan(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; plan: any; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = addPlan(doc, input.nodeId, input.plan)
    return this.persist(input.bookId, updated, event)
  }

  async setActivePlan(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; planId: string; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = setActivePlan(doc, input.nodeId, input.planId)
    return this.persist(input.bookId, updated, event)
  }

  async updatePlanStatus(event: Electron.IpcMainInvokeEvent, input: { bookId: string; planId: string; status: any; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = updatePlanStatus(doc, input.planId, input.status)
    return this.persist(input.bookId, updated, event)
  }

  async markStale(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = markStale(doc, input.nodeId)
    return this.persist(input.bookId, updated, event)
  }

  /**
   * P8-1 Fix C — batch fetch of Kanban prose previews. Runs server-side
   * filesystem resolution per chapter (padded → unpadded → draft
   * fallback) so the renderer never constructs paths or reads files.
   * Nodes the renderer asks about that don't resolve to a real
   * chapter / readable source are omitted from the response dict —
   * the Kanban then falls back to the outline beat/summary cascade
   * for those cards.
   */
  async getChapterPreviews(input: {
    bookId: string
    nodeIds: string[]
    maxChars?: number
  }): Promise<{ previews: Record<string, ChapterPreview> }> {
    const maxChars = input.maxChars ?? DEFAULT_PREVIEW_MAX_CHARS
    if (!Array.isArray(input.nodeIds) || input.nodeIds.length === 0) {
      return { previews: {} }
    }
    let doc = this.docs.get(input.bookId)
    if (!doc) {
      // Tolerate a request that arrives before load completes (renderer
      // can race the first kanban render against the outline:load
      // round-trip on startup). Read once, fall through to empty if the
      // book has no outline at all.
      const bookRoot = this.deps.getBookRoot(input.bookId)
      const loaded = await loadOutline(bookRoot)
      if (!loaded) return { previews: {} }
      doc = loaded
    }
    const bookRoot = this.deps.getBookRoot(input.bookId)
    // Dedup so a caller that hands the same nodeId twice doesn't force
    // a redundant stat + readFile. Order is preserved for deterministic
    // iteration but doesn't matter on the wire (the response is a dict).
    const uniqueIds = Array.from(new Set(input.nodeIds))
    const entries = await Promise.all(
      uniqueIds.map(async (nodeId): Promise<[string, ChapterPreview] | null> => {
        const node = doc!.nodes[nodeId]
        if (!node || node.type !== 'chapter') return null
        const chapter = node.pipelineChapter
        if (chapter === undefined) return null
        const source = await resolveChapterTextSource(bookRoot, chapter)
        if (!source) return null
        let raw: string
        try {
          raw = await readFile(source.absPath, 'utf-8')
        } catch {
          return null
        }
        const { text, truncated } = buildChapterPreview(raw, maxChars)
        if (text.length === 0) return null
        return [nodeId, { text, source: source.source, truncated }]
      }),
    )
    const previews: Record<string, ChapterPreview> = {}
    for (const entry of entries) {
      if (entry !== null) previews[entry[0]] = entry[1]
    }
    return { previews }
  }

  getLoadedDoc(bookId: string): OutlineDocument | undefined {
    return this.docs.get(bookId)
  }

  async persistBridgeUpdate(bookId: string, doc: OutlineDocument, sender?: Electron.WebContents): Promise<void> {
    const bookRoot = this.deps.getBookRoot(bookId)
    await saveOutline(bookRoot, doc)
    this.docs.set(bookId, doc)
    sender?.send('outline:changed', doc)
  }
}

export function wireOutlineHandlers(deps: OutlineHandlersDeps): OutlineHandlers {
  const h = new OutlineHandlers(deps)
  ipcMain.handle('outline:load', (_e, input) => h.load(input.bookId))
  ipcMain.handle('outline:create-node', (e, input) => h.createNode(e, input))
  ipcMain.handle('outline:update-node', (e, input) => h.updateNode(e, input))
  ipcMain.handle('outline:delete-node', (e, input) => h.deleteNode(e, input))
  ipcMain.handle('outline:move-node', (e, input) => h.moveNode(e, input))
  ipcMain.handle('outline:reorder-children', (e, input) => h.reorderChildren(e, input))
  ipcMain.handle('outline:update-synopsis', (e, input) => h.updateSynopsis(e, input))
  ipcMain.handle('outline:certify', (e, input) => h.certify(e, input))
  ipcMain.handle('outline:add-plan', (e, input) => h.addPlan(e, input))
  ipcMain.handle('outline:set-active-plan', (e, input) => h.setActivePlan(e, input))
  ipcMain.handle('outline:update-plan-status', (e, input) => h.updatePlanStatus(e, input))
  ipcMain.handle('outline:mark-stale', (e, input) => h.markStale(e, input))
  ipcMain.handle('outline:chapter-previews', (_e, input) => h.getChapterPreviews(input))
  return h
}
