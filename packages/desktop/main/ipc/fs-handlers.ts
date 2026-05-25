import { ipcMain } from 'electron'
import { promises as fs } from 'node:fs'
import { resolve, isAbsolute, sep } from 'node:path'
import { bookManager } from '../book/book-manager'
import { scanBook } from '../book/book-scanner'
import type {
  BookFileSnapshot,
  IpcRequest,
  IpcResponse,
} from '../../shared/ipc-contract'

const MAX_BYTES = 2 * 1024 * 1024

function currentRoot(): string | null {
  return bookManager.getCurrent()?.summary.path ?? null
}

function emptySnapshot(bookId: string): BookFileSnapshot {
  return {
    bookId,
    chapters: [],
    truthFiles: [],
    settings: [],
    scannedAt: new Date().toISOString(),
  }
}

function safeJoin(root: string, relPath: string): string {
  if (isAbsolute(relPath)) throw new Error(`PathEscape: absolute path rejected: ${relPath}`)
  const abs = resolve(root, relPath)
  const rootNorm = resolve(root)
  // Equal-prefix isn't enough — `rootNorm + sep` ensures we don't false-positive
  // on sibling dirs that happen to start with the same characters.
  if (abs !== rootNorm && !abs.startsWith(rootNorm + sep)) {
    throw new Error(`PathEscape: ${relPath} resolves outside ${rootNorm}`)
  }
  return abs
}

export function wireFsHandlers(): void {
  // === P3-1 NEW ===

  ipcMain.handle(
    'fs:scan-book',
    async (_e, input: IpcRequest['fs:scan-book']): Promise<IpcResponse['fs:scan-book']> => {
      const current = bookManager.getCurrent()
      if (!current || current.summary.bookId !== input.bookId) {
        return emptySnapshot(input.bookId)
      }
      return scanBook(current.summary.path, input.bookId)
    },
  )

  ipcMain.handle(
    'fs:read-file',
    async (_e, input: IpcRequest['fs:read-file']): Promise<IpcResponse['fs:read-file']> => {
      const root = currentRoot()
      if (!root) {
        return { relPath: input.relPath, content: '', truncated: false }
      }
      // safeJoin will throw 'PathEscape: ...' on escape attempts
      const abs = safeJoin(root, input.relPath)
      let raw = ''
      try {
        raw = await fs.readFile(abs, 'utf-8')
      } catch {
        return { relPath: input.relPath, content: '', truncated: false }
      }
      let truncated = false
      if (raw.length > MAX_BYTES) {
        raw = raw.slice(0, MAX_BYTES)
        truncated = true
      }
      let content = raw
      if (input.extract?.kind === 'bookbible-section') {
        try {
          const parsed = JSON.parse(raw) as { architectOutput?: Record<string, string> }
          const section = parsed.architectOutput?.[input.extract.section]
          content = typeof section === 'string' ? section : ''
        } catch {
          content = ''
        }
      }
      return { relPath: input.relPath, content, truncated }
    },
  )

  // === Legacy (kept through P3-1; deleted in P3-2) ===

  ipcMain.handle(
    'fs:read-chapter',
    async (_e, input: IpcRequest['fs:read-chapter']): Promise<string> => {
      const root = currentRoot()
      if (!root) return ''
      const chapterDir = safeJoin(root, `.swarm/chapters/${String(input.chapter).padStart(4, '0')}`)
      for (const name of ['text.md', 'chapter.md', 'draft.md']) {
        try {
          return await fs.readFile(resolve(chapterDir, name), 'utf-8')
        } catch {
          // try next
        }
      }
      return ''
    },
  )
}
