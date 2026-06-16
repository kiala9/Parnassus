import { ipcMain } from 'electron'
import {
  loadOutline, saveOutline, createEmptyOutlineDocument, migrateFromLegacy,
  createNode, updateNode, deleteNode, moveNode, reorderChildren,
  updateSynopsis, certifySynopsis, markStale,
  addPlan, updatePlanStatus, setActivePlan,
} from '@muses/writing-core'
import type { OutlineDocument } from '@muses/writing-contracts'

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
  return h
}
