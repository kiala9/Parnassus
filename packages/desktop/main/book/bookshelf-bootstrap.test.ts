import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBookshelfStore } from './bookshelf-store'
import {
  maybeRestoreActiveBook,
  migrateRecentsToBookshelf,
  type BookStoreLike,
} from './bookshelf-bootstrap'
import type { BookSummary } from '../../shared/ipc-contract'

function recent(path: string, overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    path,
    bookId: 'book-1',
    bookTitle: 'Recent Book',
    genre: '玄幻',
    platform: '起点',
    targetChapters: 300,
    chapterWordCount: 2000,
    brief: 'recent brief',
    lastOpenedAt: '2026-01-01T00:00:00.000Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
    ...overrides,
  }
}

function writeBookJson(root: string, overrides: Record<string, unknown> = {}): void {
  mkdirSync(join(root, '.swarm'), { recursive: true })
  writeFileSync(
    join(root, '.swarm', 'book.json'),
    `${JSON.stringify({
      bookId: 'book-1',
      bookTitle: 'Recent Book',
      genre: '玄幻',
      platform: '起点',
      targetChapters: 300,
      chapterWordCount: 2000,
      synopsis: 'from book json',
      brief: 'from book json brief',
      createdAt: '2025-12-01T00:00:00.000Z',
      ...overrides,
    })}\n`,
    'utf-8',
  )
}

describe('bookshelf boot integration helpers', () => {
  it('migrates existing recents to bookshelf once while preserving lastOpenedAt', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-bookshelf-migrate-'))
    try {
      const root = join(tmp, 'book')
      writeBookJson(root)
      const store = createBookshelfStore({ storePath: join(tmp, 'bookshelf.json') })
      const bookStore: BookStoreLike = {
        listRecent: () => [recent(root)],
        getActivePath: () => null,
        setActivePath: () => undefined,
      }

      migrateRecentsToBookshelf(bookStore, store)
      migrateRecentsToBookshelf(bookStore, store)

      const entries = store.list()
      expect(entries).toHaveLength(1)
      expect(entries[0]).toEqual(expect.objectContaining({
        bookId: 'book-1',
        title: 'Recent Book',
        lastOpenedAt: '2026-01-01T00:00:00.000Z',
      }))
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('migrates missing recents without statting book.json and preserves required metadata', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-bookshelf-missing-'))
    try {
      const missingRoot = join(tmp, 'missing-book')
      const store = createBookshelfStore({ storePath: join(tmp, 'bookshelf.json') })
      const bookStore: BookStoreLike = {
        listRecent: () => [recent(missingRoot, {
          bookId: 'missing-1',
          bookTitle: 'Missing Book',
          genre: '都市',
          platform: '番茄',
          targetChapters: 120,
          chapterWordCount: 1800,
          lastOpenedAt: '2026-01-03T00:00:00.000Z',
        })],
        getActivePath: () => null,
        setActivePath: () => undefined,
      }

      migrateRecentsToBookshelf(bookStore, store)

      expect(store.findByPath(missingRoot)).toEqual(expect.objectContaining({
        bookId: 'missing-1',
        title: 'Missing Book',
        genre: '都市',
        platform: '番茄',
        targetChapters: 120,
        chapterWordCount: 1800,
        status: 'missing',
        createdAt: '2026-01-03T00:00:00.000Z',
        lastModifiedAt: '2026-01-03T00:00:00.000Z',
        lastOpenedAt: '2026-01-03T00:00:00.000Z',
      }))
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('restores active book and records it in the bookshelf store', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-bookshelf-restore-'))
    try {
      const root = join(tmp, 'active')
      writeBookJson(root)
      const store = createBookshelfStore({ storePath: join(tmp, 'bookshelf.json') })
      const bookStore: BookStoreLike = {
        listRecent: () => [],
        getActivePath: () => root,
        setActivePath: () => undefined,
      }

      await maybeRestoreActiveBook({
        bookStore,
        bookshelfStore: store,
        bookManagerOpen: async () => recent(root),
        attachWatcher: () => undefined,
        broadcast: () => undefined,
        warn: () => undefined,
      })

      expect(store.findByPath(root)).toEqual(expect.objectContaining({
        bookId: 'book-1',
        title: 'Recent Book',
      }))
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
