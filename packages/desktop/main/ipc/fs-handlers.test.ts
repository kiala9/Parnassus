import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, writeFileSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'

const MAX_BYTES_CONST = 2 * 1024 * 1024

// We hand-roll a tiny ipcMain stub so we can call handlers directly.
type Handler = (event: unknown, input: unknown) => unknown | Promise<unknown>
const ipcMainMock = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  handle(channel: string, fn: Handler): void {
    this.handlers.set(channel, fn)
  },
  reset(): void {
    this.handlers.clear()
  },
  async invoke(channel: string, input: unknown): Promise<unknown> {
    const fn = this.handlers.get(channel)
    if (!fn) throw new Error(`no handler: ${channel}`)
    return fn({} as EventEmitter, input)
  },
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => ipcMainMock.handle(channel, fn),
  },
}))

// bookManager mock — the handler reads getCurrent().summary.path.
const bookManagerMock = vi.hoisted(() => ({
  current: null as null | { summary: { path: string; bookId: string } },
  getCurrent() {
    return this.current
  },
}))

vi.mock('../book/book-manager', () => ({
  bookManager: bookManagerMock,
}))

import { wireFsHandlers } from './fs-handlers'

let root: string

beforeEach(() => {
  root = join(tmpdir(), `fs-handlers-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(join(root, '.swarm/chapters/0001'), { recursive: true })
  writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'prose', 'utf-8')
  writeFileSync(join(root, '.swarm/chapters/0001/truth.json'), '{}', 'utf-8')
  bookManagerMock.current = { summary: { path: root, bookId: 'book-1' } }
  ipcMainMock.reset()
  wireFsHandlers()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  bookManagerMock.current = null
})

describe('fs:list-files channel deletion', () => {
  it('is NOT registered', () => {
    expect(ipcMainMock.handlers.has('fs:list-files')).toBe(false)
  })
})

describe('fs:scan-book', () => {
  it('returns the snapshot for the current book', async () => {
    const snap = await ipcMainMock.invoke('fs:scan-book', { bookId: 'book-1' })
    expect((snap as { bookId: string }).bookId).toBe('book-1')
    expect((snap as { chapters: unknown[] }).chapters).toHaveLength(1)
  })

  it('returns an empty snapshot when no book is open', async () => {
    bookManagerMock.current = null
    const snap = await ipcMainMock.invoke('fs:scan-book', { bookId: 'book-1' })
    expect(snap).toEqual({
      bookId: 'book-1',
      chapters: [],
      truthFiles: [],
      settings: [],
      scannedAt: expect.any(String),
    })
  })

  it('returns an empty snapshot when bookId does not match the current book', async () => {
    const snap = await ipcMainMock.invoke('fs:scan-book', { bookId: 'other-book' })
    expect((snap as { chapters: unknown[] }).chapters).toHaveLength(0)
  })
})

describe('fs:read-file', () => {
  it('reads a plain file under the current book root', async () => {
    const res = await ipcMainMock.invoke('fs:read-file', {
      bookId: 'book-1',
      relPath: '.swarm/chapters/0001/text.md',
    })
    expect(res).toEqual({
      relPath: '.swarm/chapters/0001/text.md',
      content: 'prose',
      truncated: false,
    })
  })

  it('throws PathEscape when relPath resolves outside book root', async () => {
    await expect(
      ipcMainMock.invoke('fs:read-file', {
        bookId: 'book-1',
        relPath: '../../escape.txt',
      }),
    ).rejects.toThrow(/PathEscape/)
  })

  it('returns truncated:true and head when file > 2MB', async () => {
    const bigPath = join(root, '.swarm/big.md')
    writeFileSync(bigPath, 'x'.repeat(MAX_BYTES_CONST + 100), 'utf-8')
    const res = await ipcMainMock.invoke('fs:read-file', {
      bookId: 'book-1',
      relPath: '.swarm/big.md',
    })
    const r = res as { content: string; truncated: boolean }
    expect(r.truncated).toBe(true)
    expect(r.content.length).toBe(MAX_BYTES_CONST)
  })

  it('returns empty content (no throw) when file is missing', async () => {
    const res = await ipcMainMock.invoke('fs:read-file', {
      bookId: 'book-1',
      relPath: '.swarm/missing.md',
    })
    expect(res).toEqual({
      relPath: '.swarm/missing.md',
      content: '',
      truncated: false,
    })
  })

  it('extract:bookbible-section reads one field from a draft JSON', async () => {
    mkdirSync(join(root, '.swarm/bookbible-drafts'), { recursive: true })
    writeFileSync(
      join(root, '.swarm/bookbible-drafts/draft-1.json'),
      JSON.stringify({
        architectOutput: {
          storyFrame: 'frame body',
          volumeMap: 'volume body',
          roles: 'roles body',
          bookRules: 'rules body',
          pendingHooks: 'hooks body',
        },
      }),
      'utf-8',
    )
    const res = await ipcMainMock.invoke('fs:read-file', {
      bookId: 'book-1',
      relPath: '.swarm/bookbible-drafts/draft-1.json',
      extract: { kind: 'bookbible-section', section: 'roles' },
    })
    expect(res).toEqual({
      relPath: '.swarm/bookbible-drafts/draft-1.json',
      content: 'roles body',
      truncated: false,
    })
  })
})

describe('fs:read-file — bookId validation', () => {
  it('returns empty when input.bookId does not match the current book', async () => {
    const res = await ipcMainMock.invoke('fs:read-file', {
      bookId: 'other-book',
      relPath: '.swarm/chapters/0001/text.md',
    })
    expect(res).toEqual({
      relPath: '.swarm/chapters/0001/text.md',
      content: '',
      truncated: false,
    })
  })
})

describe('fs:read-file — symlink escape', () => {
  it('rejects a file accessed via a symlink that points outside the book root', async () => {
    const outside = join(tmpdir(), `outside-secret-${Date.now()}.txt`)
    writeFileSync(outside, 'SECRET', 'utf-8')
    const linkPath = join(root, '.swarm/leak.md')
    try {
      // Some Windows configurations require admin rights or dev mode for symlinks.
      // When unavailable, keep the suite green and rely on Mac/Linux CI coverage.
      try {
        symlinkSync(outside, linkPath, 'file')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EPERM') {
          console.warn(
            '[test] skipping symlink test: EPERM (run as admin / dev mode for full coverage)',
          )
          return
        }
        throw e
      }
      await expect(
        ipcMainMock.invoke('fs:read-file', {
          bookId: 'book-1',
          relPath: '.swarm/leak.md',
        }),
      ).rejects.toThrow(/PathEscape.*symlink/)
    } finally {
      try {
        unlinkSync(linkPath)
      } catch {}
      try {
        unlinkSync(outside)
      } catch {}
    }
  })
})

describe('fs:read-file — byte-based 2MB head', () => {
  it('truncates at 2MB bytes, not 2MB UTF-16 chars', async () => {
    const oneChar = '一'
    const content = oneChar.repeat(1_048_576)
    const path = join(root, '.swarm/big.md')
    writeFileSync(path, content, 'utf-8')
    const res = await ipcMainMock.invoke('fs:read-file', {
      bookId: 'book-1',
      relPath: '.swarm/big.md',
    })
    const r = res as { content: string; truncated: boolean }
    expect(r.truncated).toBe(true)
    expect(r.content.length).toBe(Math.floor(MAX_BYTES_CONST / 3))
    expect(r.content[0]).toBe('一')
    expect(r.content[r.content.length - 1]).toBe('一')
  })
})

describe('deleted legacy chapter reader channel', () => {
  it('does not register the deleted P3-2 channel', () => {
    const deletedChannel = ['fs', 'read-chapter'].join(':')
    expect(ipcMainMock.handlers.has(deletedChannel)).toBe(false)
  })
})
