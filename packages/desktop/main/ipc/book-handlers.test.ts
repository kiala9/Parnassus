import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { createBookshelfStore, type BookshelfStore } from '../book/bookshelf-store'

type Handler = (event: unknown, input: unknown) => unknown | Promise<unknown>

const bookManagerMock = vi.hoisted(() => ({
  open: vi.fn(async (path: string) => ({
    path,
    bookId: 'book-1',
    bookTitle: 'Opened Book',
    genre: '玄幻',
    platform: '起点',
    targetChapters: 300,
    chapterWordCount: 2000,
    brief: 'old brief',
    lastOpenedAt: '2026-01-02T03:04:05.000Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
  })),
  create: vi.fn(async (input: { path: string; bookTitle: string }) => ({
    path: input.path,
    bookId: 'book-created',
    bookTitle: input.bookTitle,
    genre: '玄幻',
    platform: '起点',
    targetChapters: 300,
    chapterWordCount: 2000,
    brief: 'old brief',
    lastOpenedAt: '2026-01-02T03:04:05.000Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
  })),
  getCurrent: vi.fn(() => null),
  close: vi.fn(),
}))

const bookStoreMock = vi.hoisted(() => ({
  listRecent: vi.fn(() => []),
  upsertRecent: vi.fn(),
  setActivePath: vi.fn(),
}))

const watcherMock = vi.hoisted(() => ({
  attach: vi.fn(),
  detach: vi.fn(async () => undefined),
}))

const ipcMainMock = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  handle(channel: string, fn: Handler): void { this.handlers.set(channel, fn) },
  reset(): void { this.handlers.clear() },
  async invoke(channel: string, input?: unknown): Promise<unknown> {
    const fn = this.handlers.get(channel)
    if (!fn) throw new Error('no handler: ' + channel)
    return fn({}, input)
  },
}))

const browserWindowMock = vi.hoisted(() => ({ getAllWindows: () => [] }))

vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: Handler) => ipcMainMock.handle(c, fn) },
  BrowserWindow: browserWindowMock,
}))

vi.mock('../book/book-manager', () => ({ bookManager: bookManagerMock }))
vi.mock('../book/book-store', () => ({ bookStore: bookStoreMock }))

import { recordOpenedBook, wireBookHandlers } from './book-handlers'

function bookSummary(path: string, bookId: string, bookTitle: string) {
  return {
    path,
    bookId,
    bookTitle,
    genre: '玄幻',
    platform: '起点',
    targetChapters: 300,
    chapterWordCount: 2000,
    brief: 'old brief',
    lastOpenedAt: '2026-01-02T03:04:05.000Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
  }
}

function writeBookJson(root: string, overrides: Record<string, unknown> = {}): void {
  mkdirSync(join(root, '.swarm', 'chapters', '0001'), { recursive: true })
  writeFileSync(join(root, '.swarm', 'chapters', '0001', 'text.md'), 'chapter words', 'utf-8')
  writeFileSync(
    join(root, '.swarm', 'book.json'),
    `${JSON.stringify({
      bookId: 'book-1',
      bookTitle: 'Opened Book',
      genre: '玄幻',
      platform: '起点',
      targetChapters: 300,
      chapterWordCount: 2000,
      synopsis: 'parsed synopsis',
      brief: 'parsed brief',
      createdAt: '2025-12-31T00:00:00.000Z',
      ...overrides,
    })}\n`,
    'utf-8',
  )
}

beforeEach(() => {
  ipcMainMock.reset()
  for (const m of [bookManagerMock.open, bookManagerMock.create, bookManagerMock.close, watcherMock.attach, watcherMock.detach]) {
    m.mockClear()
  }
  bookStoreMock.upsertRecent.mockClear()
  bookStoreMock.setActivePath.mockClear()
  wireBookHandlers({ bookWatcher: watcherMock as never })
})

describe('book-handlers watcher lifecycle', () => {
  it('book:open attaches the watcher to the opened book root', async () => {
    const summary = await ipcMainMock.invoke('book:open', { path: '/tmp/some-book' })
    expect(watcherMock.attach).toHaveBeenCalledTimes(1)
    expect(watcherMock.attach).toHaveBeenCalledWith(
      'book-1',
      '/tmp/some-book',
      expect.any(Function),
    )
    expect((summary as { bookId: string }).bookId).toBe('book-1')
  })

  // SP-K T2 ordering flip: close() now throws RunInFlightError while a run
  // executes. Detaching the watcher first would leak a still-active book with
  // no watcher when that throw fires — so close() goes first, detach after it
  // succeeds.
  it('book:close closes the book BEFORE detaching the watcher (SP-K T2)', async () => {
    const calls: string[] = []
    watcherMock.detach.mockImplementationOnce(async () => { calls.push('detach') })
    bookManagerMock.close.mockImplementationOnce(() => { calls.push('close') })
    await ipcMainMock.invoke('book:close')
    expect(calls).toEqual(['close', 'detach'])
  })

  it('book:close leaves the watcher attached when close() throws (run in flight)', async () => {
    bookManagerMock.close.mockImplementationOnce(() => {
      throw new Error('BookManager: run in flight')
    })
    await expect(ipcMainMock.invoke('book:close')).rejects.toThrow('run in flight')
    expect(watcherMock.detach).not.toHaveBeenCalled()
  })
})

describe('book-handlers bookshelf indexing', () => {
  let tmp: string
  let store: BookshelfStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-book-handlers-'))
    store = createBookshelfStore({ storePath: join(tmp, 'bookshelf.json') })
    ipcMainMock.reset()
    wireBookHandlers({ bookWatcher: watcherMock as never, bookshelfStore: store })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('book:open records the opened book once with parsed metadata and fresh stats', async () => {
    const root = join(tmp, 'opened')
    writeBookJson(root)
    const upsertSpy = vi.spyOn(store, 'upsert')

    await ipcMainMock.invoke('book:open', { path: root })

    const entry = store.findByPath(root)
    expect(entry).toEqual(expect.objectContaining({
      bookId: 'book-1',
      title: 'Opened Book',
      synopsis: 'parsed synopsis',
      legacyBrief: 'parsed brief',
    }))
    expect(typeof entry?.lastOpenedAt).toBe('string')
    expect(entry?.cachedStats?.totalChapters).toBe(1)
    expect(entry?.cachedStats?.totalWords).toBe('chapter words'.length)
    expect(upsertSpy).toHaveBeenCalledTimes(1)
  })

  it('book:create records the created book', async () => {
    const root = join(tmp, 'created')
    writeBookJson(root, { bookId: 'book-created', bookTitle: 'Created Book' })

    await ipcMainMock.invoke('book:create', { path: root, bookTitle: 'Created Book' })

    expect(store.findByPath(root)).toEqual(expect.objectContaining({
      bookId: 'book-created',
      title: 'Created Book',
    }))
  })

  it('recordOpenedBook skips cleanly when no bookshelf store is injected', () => {
    const root = join(tmp, 'no-store')
    writeBookJson(root)

    expect(() => recordOpenedBook(bookSummary(root, 'book-1', 'Opened Book'), null, root)).not.toThrow()
  })
})
