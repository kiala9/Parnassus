import { BrowserWindow, ipcMain } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
import {
  discoverBooks,
  importBooks,
  scanBookshelfStats,
  type BookshelfStore,
} from '../book/bookshelf-store'

export interface WireBookshelfHandlersOptions {
  store: BookshelfStore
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
      const bookJsonPath = path.join(entry.path, '.swarm', 'book.json')
      const parsed = JSON.parse(readFileSync(bookJsonPath, 'utf-8')) as Record<string, unknown>
      parsed['synopsis'] = input.synopsis
      writeJsonAtomic(bookJsonPath, parsed)
      const cachedStats = scanBookshelfStats(entry.path) ?? entry.cachedStats
      store.upsert({
        bookId: entry.bookId,
        path: entry.path,
        metadata: {
          title: typeof parsed['bookTitle'] === 'string' ? parsed['bookTitle'] : entry.title,
          genre: typeof parsed['genre'] === 'string' ? parsed['genre'] : entry.genre,
          platform: typeof parsed['platform'] === 'string' ? parsed['platform'] : entry.platform,
          targetChapters: typeof parsed['targetChapters'] === 'number'
            ? parsed['targetChapters']
            : entry.targetChapters,
          chapterWordCount: typeof parsed['chapterWordCount'] === 'number'
            ? parsed['chapterWordCount']
            : entry.chapterWordCount,
          synopsis: input.synopsis,
          createdAt: typeof parsed['createdAt'] === 'string' ? parsed['createdAt'] : entry.createdAt,
          ...(typeof parsed['brief'] === 'string'
            ? { legacyBrief: parsed['brief'] }
            : entry.legacyBrief !== undefined
              ? { legacyBrief: entry.legacyBrief }
              : {}),
        },
        ...(cachedStats !== undefined ? { cachedStats } : {}),
      })
      const updated = store.list().find((candidate) => candidate.entryId === input.entryId)
      if (!updated) throw new Error(`bookshelf:update-synopsis: refresh failed: ${input.entryId}`)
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

function writeJsonAtomic(filePath: string, data: Record<string, unknown>): void {
  mkdirSync(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
  renameSync(tmpPath, filePath)
}
