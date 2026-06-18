import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Capture handlers registered via ipcMain.handle.
const handlers: Record<string, (...a: unknown[]) => unknown> = {}
vi.mock('electron', () => ({
  ipcMain: {
    handle: (ch: string, fn: (...a: unknown[]) => unknown) => {
      handlers[ch] = fn
    },
  },
}))

let mockBookRoot = ''
const mockChapterContentVersionStore = {
  commitVersion: vi.fn((chapter: number, artifacts: { text: string }) => {
    const dir = join(mockBookRoot, '.swarm', 'chapters', String(chapter).padStart(4, '0'))
    mkdirSync(dir, { recursive: true })
    const textPath = join(dir, 'text.md')
    const current = existsSync(textPath) ? readFileSync(textPath, 'utf-8') : undefined
    const version = mockChapterContentVersionStore.currentVersion + (current !== artifacts.text ? 1 : 0)
    if (current !== undefined && current !== artifacts.text) {
      const historyDir = join(dir, '.history', String(mockChapterContentVersionStore.currentVersion))
      mkdirSync(historyDir, { recursive: true })
      writeFileSync(join(historyDir, 'text.md'), current, 'utf-8')
    }
    writeFileSync(textPath, artifacts.text, 'utf-8')
    mockChapterContentVersionStore.currentVersion = Math.max(version, 1)
    return { chapterNumber: chapter, contentVersion: mockChapterContentVersionStore.currentVersion }
  }),
  currentVersion: 0,
}
vi.mock('../book/book-manager', () => ({
  bookManager: {
    getCurrent: () => ({
      summary: { bookId: 'b1', path: mockBookRoot },
      chapterContentVersionStore: mockChapterContentVersionStore,
    }),
  },
}))
vi.mock('../book/book-scanner', () => ({ scanBook: () => ({}) }))

import { wireFsHandlers } from '../ipc/fs-handlers'

const CH = 'fs:write-file'
const call = (input: unknown) =>
  (handlers[CH] as (e: unknown, i: unknown) => Promise<{ bytesWritten: number; contentVersion?: number }>)(
    null,
    input,
  )

beforeEach(() => {
  mockBookRoot = mkdtempSync(join(tmpdir(), 'fsw-'))
  mockChapterContentVersionStore.commitVersion.mockClear()
  mockChapterContentVersionStore.currentVersion = 0
  wireFsHandlers()
})

describe('fs:write-file', () => {
  const rel = '.swarm/chapters/0001/text.md'

  it('atomically writes chapter text and leaves no .tmp', async () => {
    const res = await call({ bookId: 'b1', relPath: rel, content: '第一章\n正文内容' })
    expect(readFileSync(join(mockBookRoot, rel), 'utf-8')).toBe('第一章\n正文内容')
    expect(existsSync(join(mockBookRoot, rel) + '.tmp')).toBe(false)
    expect(res.bytesWritten).toBe(Buffer.byteLength('第一章\n正文内容', 'utf-8'))
    expect(res.contentVersion).toBe(1)
  })

  it('overwrites an existing chapter file', async () => {
    await call({ bookId: 'b1', relPath: rel, content: 'old' })
    const res = await call({ bookId: 'b1', relPath: rel, content: 'new' })
    expect(readFileSync(join(mockBookRoot, rel), 'utf-8')).toBe('new')
    expect(res.contentVersion).toBe(2)
    expect(existsSync(join(mockBookRoot, '.swarm/chapters/0001/.history/1/text.md'))).toBe(true)
  })

  it('rejects path traversal', async () => {
    await expect(
      call({ bookId: 'b1', relPath: '../evil.md', content: 'x' }),
    ).rejects.toThrow()
  })

  it('rejects a non-chapter path (truth.json)', async () => {
    await expect(
      call({ bookId: 'b1', relPath: '.swarm/chapters/0001/truth.json', content: 'x' }),
    ).rejects.toThrow(/NotWritable/)
  })

  it('rejects a settings path', async () => {
    await expect(
      call({ bookId: 'b1', relPath: '.swarm/reference.md', content: 'x' }),
    ).rejects.toThrow(/NotWritable/)
  })

  it('rejects an absolute path', async () => {
    await expect(
      call({ bookId: 'b1', relPath: 'C:/evil.md', content: 'x' }),
    ).rejects.toThrow()
  })

  it('rejects a write when bookId does not match the active book', async () => {
    await expect(
      call({ bookId: 'other', relPath: rel, content: 'x' }),
    ).rejects.toThrow()
  })
})
