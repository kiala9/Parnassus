import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BookshelfCachedStats } from '@muses/writing-contracts'
import {
  createBookshelfStore,
  discoverBooks,
  importBooks,
  scanBookshelfStats,
} from './bookshelf-store'

let tmpRoot: string

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(tmpdir(), 'bookshelf-store-'))
})

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true })
})

function mkdirp(...parts: string[]): string {
  const dir = path.join(tmpRoot, ...parts)
  mkdirSync(dir, { recursive: true })
  return dir
}

function makeBookRoot(name: string, metadata: Record<string, unknown> = {}): string {
  const bookRoot = mkdirp(name)
  mkdirp(name, '.swarm')
  writeFileSync(
    path.join(bookRoot, '.swarm', 'book.json'),
    `${JSON.stringify({
      bookId: `book-${name}`,
      bookTitle: `Book ${name}`,
      genre: '玄幻',
      platform: '起点',
      targetChapters: 300,
      chapterWordCount: 2000,
      createdAt: '2026-01-01T00:00:00.000Z',
      ...metadata,
    }, null, 2)}\n`,
    'utf-8',
  )
  return bookRoot
}

function makeStats(overrides: Partial<BookshelfCachedStats> = {}): BookshelfCachedStats {
  return {
    totalChapters: 2,
    totalWords: 5000,
    hasBookBible: true,
    hasCodex: false,
    currentChapter: 2,
    ...overrides,
  }
}

async function createStore(storePath = path.join(tmpRoot, 'bookshelf.json')) {
  return createBookshelfStore({ storePath })
}

describe('scanBookshelfStats', () => {
  it('returns null when .swarm does not exist', async () => {

    expect(scanBookshelfStats(tmpRoot)).toBeNull()
  })

  it('counts padded chapter directories and currentChapter without text files', async () => {
    mkdirp('.swarm', 'chapters', '0001')
    mkdirp('.swarm', 'chapters', '0003')

    const stats = scanBookshelfStats(tmpRoot)

    expect(stats).toMatchObject({
      totalChapters: 2,
      totalWords: 0,
      currentChapter: 3,
    })
  })

  it('sums text.md character counts', async () => {
    const ch1 = mkdirp('.swarm', 'chapters', '0001')
    const ch2 = mkdirp('.swarm', 'chapters', '0002')
    writeFileSync(path.join(ch1, 'text.md'), 'abc', 'utf-8')
    writeFileSync(path.join(ch2, 'text.md'), 'de', 'utf-8')

    expect(scanBookshelfStats(tmpRoot)?.totalWords).toBe(5)
  })

  it('detects non-empty bookbible drafts and ignores empty or missing dirs', async () => {
    mkdirp('.swarm')

    expect(scanBookshelfStats(tmpRoot)?.hasBookBible).toBe(false)

    mkdirp('.swarm', 'bookbible-drafts')
    expect(scanBookshelfStats(tmpRoot)?.hasBookBible).toBe(false)

    writeFileSync(
      path.join(tmpRoot, '.swarm', 'bookbible-drafts', 'draft.json'),
      '{}',
      'utf-8',
    )
    expect(scanBookshelfStats(tmpRoot)?.hasBookBible).toBe(true)
  })

  it('detects codex JSON files only', async () => {
    mkdirp('.swarm')

    expect(scanBookshelfStats(tmpRoot)?.hasCodex).toBe(false)

    const codexDir = mkdirp('.swarm', 'codex')
    writeFileSync(path.join(codexDir, 'note.txt'), 'x', 'utf-8')
    expect(scanBookshelfStats(tmpRoot)?.hasCodex).toBe(false)

    writeFileSync(path.join(codexDir, 'entry.json'), '{}', 'utf-8')
    expect(scanBookshelfStats(tmpRoot)?.hasCodex).toBe(true)
  })

  it('uses null currentChapter when no valid chapter directories exist', async () => {
    mkdirp('.swarm', 'chapters')

    expect(scanBookshelfStats(tmpRoot)?.currentChapter).toBeNull()
  })

  it('ignores non-padded chapter directory names', async () => {
    mkdirp('.swarm', 'chapters', 'foo')
    mkdirp('.swarm', 'chapters', '12')
    mkdirp('.swarm', 'chapters', '0004')

    const stats = scanBookshelfStats(tmpRoot)

    expect(stats?.totalChapters).toBe(1)
    expect(stats?.currentChapter).toBe(4)
  })

  it('treats malformed codex and bookbible paths as absent', async () => {
    mkdirp('.swarm')
    writeFileSync(path.join(tmpRoot, '.swarm', 'codex'), 'not a dir', 'utf-8')
    writeFileSync(
      path.join(tmpRoot, '.swarm', 'bookbible-drafts'),
      'not a dir',
      'utf-8',
    )

    const stats = scanBookshelfStats(tmpRoot)

    expect(stats?.hasCodex).toBe(false)
    expect(stats?.hasBookBible).toBe(false)
  })

  it('does not include currentPhase', async () => {
    mkdirp('.swarm')

    const stats = scanBookshelfStats(tmpRoot)

    expect(stats).not.toBeNull()
    expect('currentPhase' in stats!).toBe(false)
  })
})

describe('discoverBooks and importBooks', () => {
  it('discovers book.json files recursively without mutating the store', async () => {
    const store = await createStore()
    const bookA = makeBookRoot('bookA', { bookId: 'book-a', bookTitle: 'A' })
    const bookBParent = mkdirp('sub')
    const bookB = path.join(bookBParent, 'bookB')
    mkdirSync(bookB, { recursive: true })
    mkdirSync(path.join(bookB, '.swarm'), { recursive: true })
    writeFileSync(
      path.join(bookB, '.swarm', 'book.json'),
      `${JSON.stringify({
        bookId: 'book-b',
        bookTitle: 'B',
        genre: '都市',
        platform: '番茄',
        targetChapters: 100,
        chapterWordCount: 1800,
        createdAt: '2026-02-01T00:00:00.000Z',
      }, null, 2)}\n`,
      'utf-8',
    )
    const before = store.raw()

    const found = await discoverBooks({ rootPath: tmpRoot, maxDepth: 3 }, store)

    expect(found.map((c) => c.bookJsonPath).sort()).toEqual([
      path.join(bookA, '.swarm', 'book.json'),
      path.join(bookB, '.swarm', 'book.json'),
    ].sort())
    expect(found.every((c) => c.status === 'ok')).toBe(true)
    expect(found.every((c) => c.alreadyIndexed === false)).toBe(true)
    expect(store.raw()).toEqual(before)
  })

  it('respects maxDepth while discovering', async () => {
    const store = await createStore()
    makeBookRoot('bookA', { bookId: 'book-a' })
    const nested = path.join(mkdirp('sub'), 'bookB')
    mkdirSync(path.join(nested, '.swarm'), { recursive: true })
    writeFileSync(
      path.join(nested, '.swarm', 'book.json'),
      `${JSON.stringify({
        bookId: 'book-b',
        bookTitle: 'B',
        genre: '都市',
        platform: '番茄',
        targetChapters: 100,
        chapterWordCount: 1800,
      })}\n`,
      'utf-8',
    )

    const found = await discoverBooks({ rootPath: tmpRoot, maxDepth: 1 }, store)

    expect(found.map((c) => c.metadata?.bookId)).toEqual(['book-a'])
  })

  it('reports parse errors without metadata', async () => {
    const store = await createStore()
    const badRoot = mkdirp('bad', '.swarm')
    writeFileSync(path.join(badRoot, 'book.json'), '{bad', 'utf-8')

    const found = await discoverBooks({ rootPath: tmpRoot, maxDepth: 2 }, store)

    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      status: 'parse-error',
      alreadyIndexed: false,
    })
    expect(found[0]?.metadata).toBeUndefined()
    expect(found[0]?.errorDetail).toContain('invalid book.json')
  })

  it('marks indexed candidates by path and duplicate bookId by different path', async () => {
    const store = await createStore()
    const indexedRoot = makeBookRoot('indexed', { bookId: 'book-1' })
    const duplicateRoot = makeBookRoot('duplicate', { bookId: 'book-1' })
    const { entryId } = store.upsert({
      bookId: 'book-1',
      path: indexedRoot,
      metadata: {
        title: 'Indexed',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })

    const found = await discoverBooks({ rootPath: tmpRoot, maxDepth: 2 }, store)

    expect(found.find((c) => c.bookJsonPath.includes('indexed'))).toMatchObject({
      alreadyIndexed: true,
      status: 'ok',
    })
    expect(found.find((c) => c.bookJsonPath.includes('duplicate'))).toMatchObject({
      alreadyIndexed: false,
      status: 'duplicate',
      duplicateOf: entryId,
    })
    expect(duplicateRoot).toContain('duplicate')
  })

  it('skips symlink directories by default and follows them when requested', async () => {
    const store = await createStore()
    const targetRoot = makeBookRoot('target', { bookId: 'book-target' })
    const linkRoot = path.join(tmpRoot, 'linked')
    symlinkSync(targetRoot, linkRoot, 'dir')
    expect(lstatSync(linkRoot).isSymbolicLink()).toBe(true)

    const skipped = await discoverBooks({ rootPath: linkRoot, maxDepth: 2 }, store)
    const followed = await discoverBooks({
      rootPath: linkRoot,
      maxDepth: 2,
      followSymlinks: true,
    }, store)

    expect(skipped).toEqual([])
    expect(followed).toHaveLength(1)
    expect(followed[0]?.metadata?.bookId).toBe('book-target')
  })

  it('returns partial results when the signal is already aborted', async () => {
    const store = await createStore()
    makeBookRoot('bookA', { bookId: 'book-a' })
    const controller = new AbortController()
    controller.abort()

    const found = await discoverBooks({
      rootPath: tmpRoot,
      maxDepth: 3,
      signal: controller.signal,
    }, store)

    expect(found).toEqual([])
  })

  it('imports from book root path and stores cached stats', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', {
      bookId: 'book-1',
      bookTitle: 'One',
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    const ch = mkdirp('one', '.swarm', 'chapters', '0001')
    writeFileSync(path.join(ch, 'text.md'), 'abc', 'utf-8')

    const result = importBooks([bookRoot], store)

    expect(result.skipped).toEqual([])
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({
      bookId: 'book-1',
      title: 'One',
      totalChapters: 1,
      totalWords: 3,
    })
    expect(store.findByPath(bookRoot)?.lastOpenedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('imports directly from a book.json file path', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const bookJsonPath = path.join(bookRoot, '.swarm', 'book.json')

    const result = importBooks([bookJsonPath], store)

    expect(result.imported).toHaveLength(1)
    expect(store.findByPath(bookRoot)?.bookId).toBe('book-1')
  })

  it('skips missing paths, missing book.json, and parse errors during import', async () => {
    const store = await createStore()
    const emptyDir = mkdirp('empty')
    const badRoot = mkdirp('bad', '.swarm')
    writeFileSync(path.join(badRoot, 'book.json'), '{bad', 'utf-8')

    const result = importBooks([
      path.join(tmpRoot, 'missing'),
      emptyDir,
      path.dirname(badRoot),
    ], store)

    expect(result.imported).toEqual([])
    expect(result.skipped).toEqual([
      { path: path.join(tmpRoot, 'missing'), reason: 'not-found' },
      { path: emptyDir, reason: 'missing-book-json' },
      { path: path.dirname(badRoot), reason: 'parse-error' },
    ])
  })

  it('does not mark imported books as opened on repeated import', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', {
      bookId: 'book-1',
      createdAt: '2026-01-01T00:00:00.000Z',
    })

    importBooks([bookRoot], store)
    importBooks([bookRoot], store)

    expect(store.findByPath(bookRoot)?.lastOpenedAt).toBe('2026-01-01T00:00:00.000Z')
  })
})

describe('BookshelfStore CRUD and duplicate strategy', () => {
  it('lists an empty store', async () => {
    const store = await createStore()

    expect(store.list()).toEqual([])
    expect(store.raw()).toEqual({ schemaVersion: 1, entries: {}, discoveryRoots: [] })
  })

  it('upserts a new book with defaults and cached stats', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1', bookTitle: 'One' })

    const result = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      cachedStats: makeStats(),
    })

    expect(result.action).toBe('created')
    expect(result.entryId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    )
    expect(store.list()).toHaveLength(1)
    expect(store.read(result.entryId)).toMatchObject({
      entryId: result.entryId,
      bookId: 'book-1',
      path: bookRoot,
      title: 'One',
      favorite: false,
      tags: [],
      status: 'available',
      cachedStats: makeStats(),
    })
  })

  it('updates metadata for the same bookId and path while preserving UX fields', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const first = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'Old',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      cachedStats: makeStats(),
    })
    store.updateMeta(first.entryId, { favorite: true, tags: ['hot'] })

    const second = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'New',
        genre: '都市',
        platform: '番茄',
        targetChapters: 120,
        chapterWordCount: 1800,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      cachedStats: makeStats({ totalChapters: 3 }),
    })

    expect(second).toEqual({ entryId: first.entryId, action: 'updated-metadata' })
    expect(store.read(first.entryId)).toMatchObject({
      title: 'New',
      genre: '都市',
      platform: '番茄',
      favorite: true,
      tags: ['hot'],
      cachedStats: makeStats({ totalChapters: 3 }),
    })
  })

  it('creates a second entry for the same bookId at a different path', async () => {
    const store = await createStore()
    const firstRoot = makeBookRoot('one', { bookId: 'book-1' })
    const secondRoot = makeBookRoot('copy', { bookId: 'book-1' })

    const first = store.upsert({
      bookId: 'book-1',
      path: firstRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })
    const second = store.upsert({
      bookId: 'book-1',
      path: secondRoot,
      metadata: {
        title: 'Copy',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })

    expect(second.action).toBe('created')
    expect(second.entryId).not.toBe(first.entryId)
    expect(store.findAllByBookId('book-1')).toHaveLength(2)
  })

  it('updates the existing path entry when bookId changes at the same path', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const first = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })

    const second = store.upsert({
      bookId: 'book-2',
      path: bookRoot,
      metadata: {
        title: 'Two',
        genre: '科幻',
        platform: '起点',
        targetChapters: 200,
        chapterWordCount: 2500,
      },
    })

    expect(second).toEqual({ entryId: first.entryId, action: 'updated-path' })
    expect(store.read(first.entryId)).toMatchObject({
      bookId: 'book-2',
      title: 'Two',
      genre: '科幻',
    })
  })

  it('updates local UX metadata without synopsis', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const { entryId } = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        synopsis: 'book synopsis',
      },
    })

    store.updateMeta(entryId, {
      favorite: true,
      tags: ['a', 'b'],
      coverAccent: '#123456',
      customCoverPath: 'covers/x.png',
      sortOrder: 7,
    })

    expect(store.read(entryId)).toMatchObject({
      synopsis: 'book synopsis',
      favorite: true,
      tags: ['a', 'b'],
      coverAccent: '#123456',
      customCoverPath: 'covers/x.png',
      sortOrder: 7,
    })
  })

  it('markOpened only updates lastOpenedAt', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const { entryId } = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
      lastOpenedAt: '2026-01-01T00:00:00.000Z',
    })

    store.markOpened(entryId)

    const entry = store.read(entryId)
    expect(entry?.title).toBe('One')
    expect(Date.parse(entry?.lastOpenedAt ?? '')).not.toBeNaN()
    expect(entry?.lastOpenedAt).not.toBe('2026-01-01T00:00:00.000Z')
  })

  it('removes entries by entryId', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const { entryId } = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })

    store.remove(entryId)

    expect(store.read(entryId)).toBeNull()
    expect(store.list()).toEqual([])
  })

  it('marks missing paths without deleting UX metadata', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const { entryId } = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })
    store.updateMeta(entryId, { favorite: true, tags: ['keep'] })
    rmSync(bookRoot, { recursive: true, force: true })

    store.markMissing()

    expect(store.read(entryId)).toMatchObject({
      status: 'missing',
      favorite: true,
      tags: ['keep'],
    })
    expect(store.list()).toHaveLength(1)
  })

  it('upsertMissing creates a missing entry from recent metadata without statting book.json', async () => {
    const store = await createStore()
    const missingPath = path.join(tmpRoot, 'gone')

    const { entryId } = store.upsertMissing({
      bookId: 'book-1',
      path: missingPath,
      lastOpenedAt: '2026-01-01T00:00:00.000Z',
      bookTitle: '旧书',
      genre: '玄幻',
      platform: '起点',
      targetChapters: 300,
      chapterWordCount: 2000,
      brief: 'legacy',
    })

    expect(existsSync(path.join(missingPath, '.swarm', 'book.json'))).toBe(false)
    expect(store.read(entryId)).toMatchObject({
      status: 'missing',
      title: '旧书',
      lastOpenedAt: '2026-01-01T00:00:00.000Z',
      lastModifiedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      legacyBrief: 'legacy',
      cachedStats: {
        totalChapters: 0,
        totalWords: 0,
        hasBookBible: false,
        hasCodex: false,
        currentChapter: null,
      },
    })
    expect(Date.parse(store.read(entryId)?.lastScannedAt ?? '')).not.toBeNaN()

    const again = store.upsertMissing({
      bookId: 'book-1',
      path: missingPath,
      lastOpenedAt: '2026-02-01T00:00:00.000Z',
      bookTitle: '覆盖',
      genre: '都市',
      platform: '番茄',
      targetChapters: 100,
      chapterWordCount: 1000,
    })
    expect(again.entryId).toBe(entryId)
    expect(store.read(entryId)?.title).toBe('旧书')
  })

  it('finds by entryId, path, and all matching bookId entries', async () => {
    const store = await createStore()
    const firstRoot = makeBookRoot('one', { bookId: 'book-1' })
    const secondRoot = makeBookRoot('copy', { bookId: 'book-1' })
    const first = store.upsert({
      bookId: 'book-1',
      path: firstRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        legacyBrief: 'legacy',
      },
    })
    store.upsert({
      bookId: 'book-1',
      path: secondRoot,
      metadata: {
        title: 'Copy',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })

    expect(store.read(first.entryId)?.legacyBrief).toBe('legacy')
    expect(store.findByPath(firstRoot)?.entryId).toBe(first.entryId)
    expect(store.findAllByBookId('book-1')).toHaveLength(2)
    expect(store.findAllByBookId('missing')).toEqual([])
  })

  it('preserves import lastOpenedAt until markOpened is called', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const first = store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
      lastOpenedAt: '2026-01-01T00:00:00.000Z',
    })

    store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One Updated',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })

    expect(store.read(first.entryId)?.lastOpenedAt).toBe('2026-01-01T00:00:00.000Z')
    store.markOpened(first.entryId)
    expect(store.read(first.entryId)?.lastOpenedAt).not.toBe('2026-01-01T00:00:00.000Z')
  })

  it('falls back to an empty store for bad JSON', async () => {
    const storePath = path.join(tmpRoot, 'bookshelf.json')
    writeFileSync(storePath, '{bad json', 'utf-8')
    const store = await createStore(storePath)

    expect(store.raw()).toEqual({ schemaVersion: 1, entries: {}, discoveryRoots: [] })
    expect(store.list()).toEqual([])
  })

  it('projects list entries without legacyBrief and with cached stat defaults', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        legacyBrief: 'legacy',
      },
    })

    const [entry] = store.list()

    expect(entry).toBeDefined()
    expect('legacyBrief' in entry!).toBe(false)
    expect(entry).toMatchObject({
      totalChapters: 0,
      totalWords: 0,
      hasBookBible: false,
      hasCodex: false,
      currentChapter: null,
    })
  })

  it('derives a safe synopsis phase and legacy version for old indexed books', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('legacy', {
      bookId: 'book-legacy',
      synopsis: '旧书已有简介，但尚无 synopsisState。',
    })
    store.upsert({
      bookId: 'book-legacy',
      path: bookRoot,
      metadata: {
        title: 'Legacy',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        synopsis: '旧书已有简介，但尚无 synopsisState。',
      },
      cachedStats: makeStats({
        totalChapters: 0,
        currentChapter: null,
        hasBookBible: true,
      }),
    })

    expect(store.list()[0]).toMatchObject({
      synopsisPhase: 'pre-chapter-one',
      synopsisVersion: 1,
      synopsisSource: 'legacy',
    })
  })

  it('never projects a synopsis phase earlier than the saved chapter lifecycle', async () => {
    const store = await createStore()
    const bookRoot = makeBookRoot('started', { bookId: 'book-started' })
    store.upsert({
      bookId: 'book-started',
      path: bookRoot,
      metadata: {
        title: 'Started',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        synopsis: '已经开始连载的作品简介。',
        synopsisPhase: 'pre-bible',
        synopsisVersion: 1,
        synopsisSource: 'author',
      },
      cachedStats: makeStats({ currentChapter: 2 }),
    })

    expect(store.list()[0]?.synopsisPhase).toBe('canonical')
  })

  it('writes atomically without leaving tmp files', async () => {
    const storePath = path.join(tmpRoot, 'nested', 'bookshelf.json')
    const store = await createStore(storePath)
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })

    store.upsert({
      bookId: 'book-1',
      path: bookRoot,
      metadata: {
        title: 'One',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })

    expect(existsSync(storePath)).toBe(true)
    expect(existsSync(`${storePath}.tmp`)).toBe(false)
    expect(JSON.parse(readFileSync(storePath, 'utf-8'))).toMatchObject({
      schemaVersion: 1,
    })
  })
})
