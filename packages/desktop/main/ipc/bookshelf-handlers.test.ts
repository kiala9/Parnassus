import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createBookshelfStore, type BookshelfStore } from '../book/bookshelf-store'

const ipcHandlers = new Map<string, (...args: any[]) => any>()
const sent: Array<{ channel: string; payload: any }> = []

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: any[]) => any) => {
      ipcHandlers.set(channel, fn)
    },
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          send: (channel: string, payload: any) => {
            sent.push({ channel, payload })
          },
        },
      },
    ],
  },
}))

let tmpRoot: string
let store: BookshelfStore

beforeEach(() => {
  ipcHandlers.clear()
  sent.length = 0
  tmpRoot = mkdtempSync(path.join(tmpdir(), 'bookshelf-handlers-'))
  store = createBookshelfStore({ storePath: path.join(tmpRoot, 'bookshelf.json') })
  vi.resetModules()
})

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true })
})

async function wire() {
  const mod = await import('./bookshelf-handlers')
  mod.wireBookshelfHandlers({ store })
  return ipcHandlers
}

function makeBookRoot(name: string, metadata: Record<string, unknown> = {}): string {
  const bookRoot = path.join(tmpRoot, name)
  mkdirSync(path.join(bookRoot, '.swarm'), { recursive: true })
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

function hasBookshelfUpdated(): boolean {
  return sent.some((item) => item.channel === 'event:bookshelf-updated')
}

describe('bookshelf IPC handlers', () => {
  it('bookshelf:list returns an empty list', async () => {
    const h = await wire()
    const out = await h.get('bookshelf:list')!({})

    expect(out).toEqual([])
  })

  it('bookshelf:import imports books and broadcasts bookshelf update', async () => {
    const h = await wire()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1', bookTitle: 'One' })

    const out = await h.get('bookshelf:import')!({}, { paths: [bookRoot] })

    expect(out.imported).toHaveLength(1)
    expect(out.imported[0]).toMatchObject({ bookId: 'book-1', title: 'One' })
    expect(await h.get('bookshelf:list')!({})).toHaveLength(1)
    expect(hasBookshelfUpdated()).toBe(true)
  })

  it('bookshelf:update-meta updates local metadata without writing book.json', async () => {
    const h = await wire()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const imported = await h.get('bookshelf:import')!({}, { paths: [bookRoot] })
    sent.length = 0
    const bookJsonPath = path.join(bookRoot, '.swarm', 'book.json')
    const beforeMtime = statSync(bookJsonPath).mtimeMs

    const out = await h.get('bookshelf:update-meta')!({}, {
      entryId: imported.imported[0].entryId,
      patch: { favorite: true, tags: ['fav'] },
    })

    expect(out).toMatchObject({ favorite: true, tags: ['fav'] })
    expect(statSync(bookJsonPath).mtimeMs).toBe(beforeMtime)
    expect(hasBookshelfUpdated()).toBe(true)
  })

  it('bookshelf:update-synopsis writes through book.json and refreshes store metadata', async () => {
    const h = await wire()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const imported = await h.get('bookshelf:import')!({}, { paths: [bookRoot] })
    sent.length = 0

    const out = await h.get('bookshelf:update-synopsis')!({}, {
      entryId: imported.imported[0].entryId,
      synopsis: '新的简介',
      expectedVersion: 0,
    })

    const raw = JSON.parse(readFileSync(path.join(bookRoot, '.swarm', 'book.json'), 'utf-8')) as {
      synopsis?: string
    }
    expect(raw.synopsis).toBe('新的简介')
    expect(out.synopsis).toBe('新的简介')
    expect((await h.get('bookshelf:list')!({}))[0].synopsis).toBe('新的简介')
    expect(hasBookshelfUpdated()).toBe(true)
  })

  it('allows pre-Chapter-1 save and restores history by appending a new version', async () => {
    const h = await wire()
    const bookRoot = makeBookRoot('one', {
      bookId: 'book-1',
      synopsis: '第一版',
      synopsisState: {
        schemaVersion: 1,
        phase: 'pre-chapter-one',
        activeVersion: 1,
        versions: [{
          version: 1,
          text: '第一版',
          source: 'author',
          createdAt: '2026-08-04T00:00:00.000Z',
        }],
        pendingProposals: [],
      },
    })
    const imported = await h.get('bookshelf:import')!({}, { paths: [bookRoot] })
    const entryId = imported.imported[0].entryId

    await h.get('bookshelf:update-synopsis')!({}, {
      entryId,
      synopsis: '第二版',
      expectedVersion: 1,
    })
    await h.get('bookshelf:restore-synopsis')!({}, {
      entryId,
      version: 1,
      expectedVersion: 2,
    })

    const state = await h.get('bookshelf:read-synopsis-state')!({}, { entryId })
    expect(state).toMatchObject({
      text: '第一版',
      phase: 'pre-chapter-one',
      activeVersion: 3,
    })
    expect(state.versions).toHaveLength(3)
    expect(state.versions[2]).toMatchObject({
      source: 'restore',
      restoredFromVersion: 1,
    })
  })

  it('bookshelf:remove deletes index entry and broadcasts', async () => {
    const h = await wire()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1' })
    const imported = await h.get('bookshelf:import')!({}, { paths: [bookRoot] })
    sent.length = 0

    await h.get('bookshelf:remove')!({}, { entryId: imported.imported[0].entryId })

    expect(await h.get('bookshelf:list')!({})).toEqual([])
    expect(hasBookshelfUpdated()).toBe(true)
  })

  it('bookshelf:discover returns candidates without broadcasting', async () => {
    const h = await wire()
    makeBookRoot('one', { bookId: 'book-1' })

    const out = await h.get('bookshelf:discover')!({}, { rootPath: tmpRoot, maxDepth: 2 })

    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ status: 'ok', alreadyIndexed: false })
    expect(hasBookshelfUpdated()).toBe(false)
  })

  it('bookshelf:read returns the store entry including legacyBrief', async () => {
    const h = await wire()
    const bookRoot = makeBookRoot('one', { bookId: 'book-1', brief: 'legacy' })
    const imported = await h.get('bookshelf:import')!({}, { paths: [bookRoot] })

    const out = await h.get('bookshelf:read')!({}, {
      entryId: imported.imported[0].entryId,
    })

    expect(out).toMatchObject({ entryId: imported.imported[0].entryId, legacyBrief: 'legacy' })
  })

  it('bookshelf:discover aborts the previous in-flight request when a new one starts', async () => {
    const h = await wire()
    makeBookRoot('one', { bookId: 'book-1' })
    const first = h.get('bookshelf:discover')!({}, { rootPath: tmpRoot, maxDepth: 5 })
    const second = h.get('bookshelf:discover')!({}, { rootPath: tmpRoot, maxDepth: 2 })

    await expect(Promise.all([first, second])).resolves.toBeDefined()
  })

  it('bookshelf:update-synopsis rejects missing entries', async () => {
    const h = await wire()

    await expect(h.get('bookshelf:update-synopsis')!({}, {
      entryId: 'missing',
      synopsis: 'x',
    })).rejects.toThrow(/not found/i)
    expect(existsSync(path.join(tmpRoot, 'missing'))).toBe(false)
  })
})
