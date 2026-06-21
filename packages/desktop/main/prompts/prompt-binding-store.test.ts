import { afterEach, describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createPromptBindingStore } from './prompt-binding-store'

let tmpDir: string
let storePath: string

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'pbs-test-'))
  storePath = join(tmpDir, 'prompt-bindings.json')
})

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true })
})

describe('createPromptBindingStore', () => {
  it('returns empty list when store file does not exist', () => {
    const store = createPromptBindingStore({ storePath })
    expect(store.list()).toEqual([])
  })

  it('set() creates a binding and list() returns it', () => {
    const store = createPromptBindingStore({ storePath })
    store.set('entry-1', { bookId: 'book-a', enabledPromptIds: ['p1', 'p2'] })
    const all = store.list()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({
      entryId: 'entry-1',
      bookId: 'book-a',
      enabledPromptIds: ['p1', 'p2'],
    })
    expect(typeof all[0]!.updatedAt).toBe('string')
  })

  it('set() updates existing binding in-place, preserving updatedAt change', () => {
    const store = createPromptBindingStore({ storePath })
    store.set('entry-1', { bookId: 'book-a', enabledPromptIds: ['p1'] })
    const first = store.list()[0]!.updatedAt
    store.set('entry-1', { bookId: 'book-a', enabledPromptIds: ['p1', 'p2'] })
    const second = store.list()[0]!
    expect(second.enabledPromptIds).toEqual(['p1', 'p2'])
    // updatedAt must be a valid ISO string (may equal first if same ms)
    expect(typeof second.updatedAt).toBe('string')
    expect(second.updatedAt >= first).toBe(true)
  })

  it('set() with empty enabledPromptIds is valid (use global default)', () => {
    const store = createPromptBindingStore({ storePath })
    store.set('entry-1', { bookId: 'book-a', enabledPromptIds: [] })
    const entry = store.list()[0]!
    expect(entry.enabledPromptIds).toEqual([])
  })

  it('remove() deletes a binding', () => {
    const store = createPromptBindingStore({ storePath })
    store.set('entry-1', { bookId: 'book-a', enabledPromptIds: ['p1'] })
    store.set('entry-2', { bookId: 'book-b', enabledPromptIds: ['p2'] })
    store.remove('entry-1')
    const all = store.list()
    expect(all).toHaveLength(1)
    expect(all[0]!.entryId).toBe('entry-2')
  })

  it('remove() on unknown entryId is a no-op', () => {
    const store = createPromptBindingStore({ storePath })
    expect(() => store.remove('does-not-exist')).not.toThrow()
  })

  it('read() returns the binding or null', () => {
    const store = createPromptBindingStore({ storePath })
    expect(store.read('entry-1')).toBeNull()
    store.set('entry-1', { bookId: 'book-a', enabledPromptIds: ['p1'] })
    expect(store.read('entry-1')).toMatchObject({ entryId: 'entry-1', bookId: 'book-a' })
  })

  it('persists data across store instances (atomic write)', () => {
    const store1 = createPromptBindingStore({ storePath })
    store1.set('entry-1', { bookId: 'book-a', enabledPromptIds: ['p1'] })
    const store2 = createPromptBindingStore({ storePath })
    expect(store2.list()).toHaveLength(1)
    expect(store2.list()[0]!.bookId).toBe('book-a')
  })

  it('tolerates corrupt JSON by starting fresh', async () => {
    const { writeFileSync } = await import('node:fs')
    writeFileSync(storePath, '{ bad json %%%', 'utf-8')
    const store = createPromptBindingStore({ storePath })
    expect(store.list()).toEqual([])
  })

  it('bookId is stored redundantly alongside entryId', () => {
    const store = createPromptBindingStore({ storePath })
    store.set('entry-42', { bookId: 'book-xyz', enabledPromptIds: [] })
    const raw = store.raw()
    expect(raw.bindings['entry-42']?.bookId).toBe('book-xyz')
  })
})
