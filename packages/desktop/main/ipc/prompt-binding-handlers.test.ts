import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createPromptBindingStore } from '../prompts/prompt-binding-store'
import type { PromptBindingStore } from '../prompts/prompt-binding-store'
import type { BookshelfStore } from '../book/bookshelf-store'

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
      handlers.set(channel, handler)
    },
  },
}))

import { wirePromptBindingHandlers } from './prompt-binding-handlers'

let tmpDir: string
let store: PromptBindingStore
let bookshelfStore: BookshelfStore

beforeEach(() => {
  handlers.clear()
  tmpDir = mkdtempSync(join(tmpdir(), 'pbh-test-'))
  store = createPromptBindingStore({ storePath: join(tmpDir, 'pb.json') })
  bookshelfStore = {
    read: vi.fn().mockReturnValue(null),
    list: vi.fn().mockReturnValue([]),
    findByPath: vi.fn().mockReturnValue(null),
    findAllByBookId: vi.fn().mockReturnValue([]),
    upsert: vi.fn(),
    markOpened: vi.fn(),
    updateMeta: vi.fn(),
    remove: vi.fn(),
    markMissing: vi.fn(),
    upsertMissing: vi.fn(),
    raw: vi.fn(),
  } as unknown as BookshelfStore
  wirePromptBindingHandlers({ store, bookshelfStore })
})

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true })
})

async function invoke(channel: string, input?: unknown) {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}`)
  return handler({}, input)
}

describe('wirePromptBindingHandlers', () => {
  it('registers prompt-binding:list/set/remove channels', () => {
    expect(handlers.has('prompt-binding:list')).toBe(true)
    expect(handlers.has('prompt-binding:set')).toBe(true)
    expect(handlers.has('prompt-binding:remove')).toBe(true)
  })

  it('prompt-binding:list returns empty initially', async () => {
    expect(await invoke('prompt-binding:list')).toEqual([])
  })

  it('prompt-binding:set creates binding and returns it', async () => {
    ;(bookshelfStore.read as ReturnType<typeof vi.fn>).mockReturnValue({ entryId: 'entry-1' })
    const result = await invoke('prompt-binding:set', {
      entryId: 'entry-1',
      bookId: 'book-a',
      enabledPromptIds: ['pa', 'pb'],
    })
    expect(result).toMatchObject({
      entryId: 'entry-1',
      bookId: 'book-a',
      enabledPromptIds: ['pa', 'pb'],
    })
    const all = await invoke('prompt-binding:list')
    expect(all).toHaveLength(1)
  })

  it('prompt-binding:remove deletes binding', async () => {
    store.set('entry-1', { bookId: 'book-a', enabledPromptIds: ['pa'] })
    await invoke('prompt-binding:remove', { entryId: 'entry-1' })
    expect(await invoke('prompt-binding:list')).toHaveLength(0)
  })

  it('prompt-binding:set warns but does not throw when entryId absent from bookshelf (warn-not-crash)', async () => {
    ;(bookshelfStore.read as ReturnType<typeof vi.fn>).mockReturnValue(null)
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await invoke('prompt-binding:set', {
      entryId: 'entry-unknown',
      bookId: 'book-x',
      enabledPromptIds: [],
    })
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('not found in bookshelf index'),
    )
    expect(result).toMatchObject({ entryId: 'entry-unknown', bookId: 'book-x' })
    expect(store.read('entry-unknown')).not.toBeNull()
    warnSpy.mockRestore()
  })

  it('enabledPromptIds empty is valid (use global default)', async () => {
    ;(bookshelfStore.read as ReturnType<typeof vi.fn>).mockReturnValue({ entryId: 'entry-1' })
    const result = await invoke('prompt-binding:set', {
      entryId: 'entry-1',
      bookId: 'book-a',
      enabledPromptIds: [],
    })
    expect(result).toMatchObject({ enabledPromptIds: [] })
  })
})
