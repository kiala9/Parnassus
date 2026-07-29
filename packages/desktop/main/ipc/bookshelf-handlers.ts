import { BrowserWindow, ipcMain } from 'electron'
import path from 'node:path'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
import {
  discoverBooks,
  importBooks,
  parseBookJsonLight,
  scanBookshelfStats,
  type BookshelfStore,
} from '../book/bookshelf-store'
import { SynopsisStore } from '../book/synopsis-store'
import { readSynopsisMigrationSuggestion } from '../book/synopsis-migration'

export interface WireBookshelfHandlersOptions {
  store: BookshelfStore
  refreshOpenBookMetadata?: (bookId: string) => void
}

let currentDiscoverController: AbortController | null = null

function broadcastBookshelfUpdated(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('event:bookshelf-updated', undefined)
  }
}

export function wireBookshelfHandlers(options: WireBookshelfHandlersOptions): void {
  const { store } = options

  ipcMain.handle('bookshelf:list', async (): Promise<IpcResponse['bookshelf:list']> => {
    return store.list()
  })

  ipcMain.handle(
    'bookshelf:read',
    async (
      _e,
      input: IpcRequest['bookshelf:read'],
    ): Promise<IpcResponse['bookshelf:read']> => {
      return store.read(input.entryId)
    },
  )

  ipcMain.handle(
    'bookshelf:update-meta',
    async (
      _e,
      input: IpcRequest['bookshelf:update-meta'],
    ): Promise<IpcResponse['bookshelf:update-meta']> => {
      store.updateMeta(input.entryId, input.patch)
      const entry = store.list().find((candidate) => candidate.entryId === input.entryId)
      if (!entry) throw new Error(`bookshelf:update-meta: not found: ${input.entryId}`)
      broadcastBookshelfUpdated()
      return entry
    },
  )

  ipcMain.handle(
    'bookshelf:update-synopsis',
    async (
      _e,
      input: IpcRequest['bookshelf:update-synopsis'],
    ): Promise<IpcResponse['bookshelf:update-synopsis']> => {
      const entry = store.read(input.entryId)
      if (!entry) throw new Error(`bookshelf:update-synopsis: not found: ${input.entryId}`)
      const snapshot = new SynopsisStore(entry.path).read(
        synopsisPhaseForEntry(entry),
      )
      const intent = input.intent ?? 'author-save'
      if (snapshot.state.phase === 'pre-chapter-one' && intent !== 'migration') {
        throw new Error(
          '已定稿简介必须在 Story Frame 中创建“仅简介”revision，并采用后更新定稿',
        )
      }
      if (intent === 'migration') {
        const suggestion = readSynopsisMigrationSuggestion(entry.path, snapshot.text)
        if (!suggestion || suggestion.text.trim() !== input.synopsis.trim()) {
          throw new Error('简介迁移建议已变化，请重新预览后确认')
        }
      }
      new SynopsisStore(entry.path).appendVersion({
        text: input.synopsis,
        expectedVersion: input.expectedVersion,
        source: intent === 'migration' ? 'legacy' : 'author',
        phase: snapshot.state.phase,
      })
      const updated = refreshBookshelfEntry(
        store,
        input.entryId,
        options.refreshOpenBookMetadata,
      )
      broadcastBookshelfUpdated()
      return updated
    },
  )

  ipcMain.handle(
    'bookshelf:read-synopsis-state',
    async (
      _e,
      input: IpcRequest['bookshelf:read-synopsis-state'],
    ): Promise<IpcResponse['bookshelf:read-synopsis-state']> => {
      const entry = store.read(input.entryId)
      if (!entry) throw new Error(`bookshelf:read-synopsis-state: not found: ${input.entryId}`)
      const snapshot = new SynopsisStore(entry.path).read(synopsisPhaseForEntry(entry))
      return {
        text: snapshot.text,
        phase: snapshot.state.phase,
        activeVersion: snapshot.state.activeVersion,
        versions: snapshot.state.versions,
        proposals: snapshot.state.pendingProposals.map((proposal) => ({
          ...proposal,
          stale: proposal.baseVersion !== snapshot.state.activeVersion,
        })),
      }
    },
  )

  ipcMain.handle(
    'bookshelf:restore-synopsis',
    async (
      _e,
      input: IpcRequest['bookshelf:restore-synopsis'],
    ): Promise<IpcResponse['bookshelf:restore-synopsis']> => {
      const entry = store.read(input.entryId)
      if (!entry) throw new Error(`bookshelf:restore-synopsis: not found: ${input.entryId}`)
      const synopsisStore = new SynopsisStore(entry.path)
      const snapshot = synopsisStore.read(synopsisPhaseForEntry(entry))
      if (snapshot.state.phase === 'pre-chapter-one') {
        throw new Error(
          '已定稿简介必须在 Story Frame 中创建“仅简介”revision，并采用后更新定稿',
        )
      }
      synopsisStore.restoreVersion({
        version: input.version,
        expectedVersion: input.expectedVersion,
      })
      const updated = refreshBookshelfEntry(
        store,
        input.entryId,
        options.refreshOpenBookMetadata,
      )
      broadcastBookshelfUpdated()
      return updated
    },
  )

  ipcMain.handle(
    'bookshelf:accept-synopsis-proposal',
    async (
      _e,
      input: IpcRequest['bookshelf:accept-synopsis-proposal'],
    ): Promise<IpcResponse['bookshelf:accept-synopsis-proposal']> => {
      const entry = store.read(input.entryId)
      if (!entry) {
        throw new Error(`bookshelf:accept-synopsis-proposal: not found: ${input.entryId}`)
      }
      new SynopsisStore(entry.path).acceptProposal({
        proposalId: input.proposalId,
        expectedVersion: input.expectedVersion,
        ...(input.allowRebase === true ? { allowRebase: true } : {}),
      })
      const updated = refreshBookshelfEntry(
        store,
        input.entryId,
        options.refreshOpenBookMetadata,
      )
      broadcastBookshelfUpdated()
      return updated
    },
  )

  ipcMain.handle(
    'bookshelf:remove',
    async (
      _e,
      input: IpcRequest['bookshelf:remove'],
    ): Promise<IpcResponse['bookshelf:remove']> => {
      store.remove(input.entryId)
      broadcastBookshelfUpdated()
    },
  )

  ipcMain.handle(
    'bookshelf:discover',
    async (
      _e,
      input: IpcRequest['bookshelf:discover'],
    ): Promise<IpcResponse['bookshelf:discover']> => {
      currentDiscoverController?.abort()
      const controller = new AbortController()
      currentDiscoverController = controller
      try {
        return await discoverBooks({
          rootPath: input.rootPath,
          signal: controller.signal,
          ...(input.maxDepth !== undefined ? { maxDepth: input.maxDepth } : {}),
          ...(input.followSymlinks !== undefined
            ? { followSymlinks: input.followSymlinks }
            : {}),
        }, store)
      } finally {
        if (currentDiscoverController === controller) currentDiscoverController = null
      }
    },
  )

  ipcMain.handle(
    'bookshelf:import',
    async (
      _e,
      input: IpcRequest['bookshelf:import'],
    ): Promise<IpcResponse['bookshelf:import']> => {
      const result = importBooks(input.paths, store)
      broadcastBookshelfUpdated()
      return result
    },
  )
}

function synopsisPhaseForEntry(
  entry: NonNullable<ReturnType<BookshelfStore['read']>>,
): 'pre-bible' | 'pre-chapter-one' | 'canonical' {
  if (entry.cachedStats?.currentChapter) return 'canonical'
  if (entry.cachedStats?.hasBookBible) return 'pre-chapter-one'
  return 'pre-bible'
}

function refreshBookshelfEntry(
  store: BookshelfStore,
  entryId: string,
  refreshOpenBookMetadata?: (bookId: string) => void,
): IpcResponse['bookshelf:update-synopsis'] {
  const entry = store.read(entryId)
  if (!entry) throw new Error(`bookshelf synopsis refresh: not found: ${entryId}`)
  const parsed = parseBookJsonLight(
    path.join(entry.path, '.swarm', 'book.json'),
  )
  if (!parsed.ok) {
    throw new Error(`bookshelf synopsis refresh failed: ${parsed.error}`)
  }
  const cachedStats = scanBookshelfStats(entry.path) ?? entry.cachedStats
  store.upsert({
    bookId: entry.bookId,
    path: entry.path,
    metadata: parsed.metadata,
    ...(cachedStats !== undefined ? { cachedStats } : {}),
  })
  refreshOpenBookMetadata?.(entry.bookId)
  const updated = store.list().find((candidate) => candidate.entryId === entryId)
  if (!updated) throw new Error(`bookshelf synopsis refresh lost entry: ${entryId}`)
  return updated
}
