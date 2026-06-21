import { ipcMain } from 'electron'
import { promises as fs } from 'node:fs'
import { resolve, isAbsolute, sep, dirname } from 'node:path'
import { bookManager } from '../book/book-manager'
import { scanBook } from '../book/book-scanner'
import type {
  BookFileSnapshot,
  IpcRequest,
  IpcResponse,
} from '../../shared/ipc-contract'

const MAX_BYTES = 2 * 1024 * 1024

function emptySnapshot(bookId: string): BookFileSnapshot {
  return {
    bookId,
    chapters: [],
    truthFiles: [],
    settings: [],
    scannedAt: new Date().toISOString(),
  }
}

async function safeJoin(root: string, relPath: string): Promise<string> {
  if (isAbsolute(relPath)) {
    throw new Error(`PathEscape: absolute path rejected: ${relPath}`)
  }
  const abs = resolve(root, relPath)
  const rootNorm = resolve(root)
  // Lexical check first: catches traversal before touching the filesystem.
  if (abs !== rootNorm && !abs.startsWith(rootNorm + sep)) {
    throw new Error(`PathEscape: ${relPath} resolves outside ${rootNorm}`)
  }
  try {
    const realRoot = await fs.realpath(rootNorm)
    const real = await fs.realpath(abs)
    if (real !== realRoot && !real.startsWith(realRoot + sep)) {
      throw new Error(`PathEscape: ${relPath} resolves outside ${realRoot} via symlink`)
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') throw e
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
      const current = bookManager.getCurrent()
      if (!current || current.summary.bookId !== input.bookId) {
        return { relPath: input.relPath, content: '', truncated: false }
      }
      const root = current.summary.path
      const abs = await safeJoin(root, input.relPath)
      let raw = ''
      let truncated = false
      try {
        const st = await fs.stat(abs)
        if (st.size <= MAX_BYTES) {
          raw = await fs.readFile(abs, 'utf-8')
        } else {
          const handle = await fs.open(abs, 'r')
          try {
            const buf = Buffer.alloc(MAX_BYTES)
            const { bytesRead } = await handle.read(buf, 0, MAX_BYTES, 0)
            // stream:true leaves a trailing partial UTF-8 sequence undecoded.
            raw = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, bytesRead), {
              stream: true,
            })
            truncated = true
          } finally {
            await handle.close()
          }
        }
      } catch {
        return { relPath: input.relPath, content: '', truncated: false }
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

  ipcMain.handle(
    'fs:write-file',
    async (_e, input: IpcRequest['fs:write-file']): Promise<IpcResponse['fs:write-file']> => {
      const current = bookManager.getCurrent()
      if (!current || current.summary.bookId !== input.bookId) {
        throw new Error(`fs:write-file: no active book matching ${input.bookId}`)
      }
      // Chapter-text whitelist: only .swarm/chapters/NNNN/text.md is writable —
      // never settings / truth.json / arbitrary paths.
      const normalized = input.relPath.replace(/\\/g, '/')
      if (!/^\.swarm\/chapters\/\d{4}\/text\.md$/.test(normalized)) {
        throw new Error(
          `NotWritable: only chapter text.md is writable: ${input.relPath}`,
        )
      }
      const abs = await safeJoin(current.summary.path, input.relPath)
      const chapter = Number(normalized.match(/^\.swarm\/chapters\/(\d{4})\/text\.md$/)?.[1])
      const seam = current.chapterContentVersionStore
      if (seam && Number.isInteger(chapter) && chapter > 0) {
        const ref = seam.commitVersion(chapter, { text: input.content })
        return {
          relPath: input.relPath,
          bytesWritten: Buffer.byteLength(input.content, 'utf-8'),
          savedAt: new Date().toISOString(),
          contentVersion: ref.contentVersion,
        }
      }
      // Atomic write: write a sibling temp file then rename over the target so a
      // crash mid-write never leaves a half-written chapter (mirrors
      // bookbible-draft-store's atomicWriteJson). renameSync overwrites on Win32.
      await fs.mkdir(dirname(abs), { recursive: true })
      const tmp = `${abs}.tmp`
      await fs.writeFile(tmp, input.content, 'utf-8')
      await fs.rename(tmp, abs)
      return {
        relPath: input.relPath,
        bytesWritten: Buffer.byteLength(input.content, 'utf-8'),
        savedAt: new Date().toISOString(),
      }
    },
  )
}
