import { ipcMain } from 'electron'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import type { FileEntry, IpcRequest } from '../../shared/ipc-contract'

/**
 * v1: book directory is hard-coded to `process.cwd()`. A book picker UI is
 * deferred to a follow-up plan. All paths are normalized + bounded to that
 * root to prevent path traversal.
 */
function getBookRoot(): string {
  return process.cwd()
}

function safePath(rel: string): string {
  const root = getBookRoot()
  const abs = resolve(root, rel)
  if (!abs.startsWith(root)) {
    throw new Error('path escapes book root')
  }
  return abs
}

export function wireFsHandlers(): void {
  ipcMain.handle(
    'fs:list-files',
    async (_e, input: IpcRequest['fs:list-files']): Promise<FileEntry[]> => {
      const dir = safePath(input.dir)
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true })
        return entries
          .filter((e) => !e.name.startsWith('.'))
          .map((e) => ({
            name: e.name,
            path: join(input.dir, e.name),
            isDir: e.isDirectory(),
          }))
      } catch {
        return []
      }
    },
  )

  ipcMain.handle(
    'fs:read-chapter',
    async (_e, input: IpcRequest['fs:read-chapter']): Promise<string> => {
      const chapterDir = safePath(
        `.swarm/chapters/${String(input.chapter).padStart(4, '0')}`,
      )
      try {
        // Try the canonical truth file first, then text.md.
        for (const name of ['text.md', 'chapter.md', 'draft.md']) {
          try {
            return await fs.readFile(join(chapterDir, name), 'utf-8')
          } catch {
            // try next
          }
        }
        return ''
      } catch {
        return ''
      }
    },
  )
}
