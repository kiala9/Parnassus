import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, afterEach } from 'vitest'
import { FsDraftStore } from '@muses/writing-core'
import { handleDraftsReadAttempt } from './drafts-handlers.js'

let root: string | undefined

afterEach(() => {
  if (root !== undefined) {
    rmSync(root, { recursive: true, force: true })
    root = undefined
  }
})

function bookRoot(): string {
  root = mkdtempSync(path.join(tmpdir(), 'drafts-ipc-'))
  return root
}

describe('drafts handlers', () => {
  it('drafts:read-attempt returns attempt id, revision, and text', () => {
    const rootDir = bookRoot()
    const store = new FsDraftStore({
      rootDir,
      now: () => '2026-06-10T00:00:00.000Z',
      nextId: () => 'attempt-000001',
    })
    const pinned = store.createWriterAttempt({
      runId: 'run-1',
      chapter: 12,
      text: '正文',
    })

    expect(handleDraftsReadAttempt(rootDir, 'book-1', {
      bookId: 'book-1',
      chapter: 12,
      attemptId: pinned.attemptId,
    })).toEqual({
      attemptId: pinned.attemptId,
      revision: pinned.revision,
      text: '正文',
    })
  })

  it('drafts:read-attempt throws when the attempt is missing', () => {
    const rootDir = bookRoot()
    const store = new FsDraftStore({
      rootDir,
      now: () => '2026-06-10T00:00:00.000Z',
      nextId: () => 'attempt-000001',
    })
    store.createWriterAttempt({ runId: 'run-1', chapter: 12, text: '正文' })

    expect(() => handleDraftsReadAttempt(rootDir, 'book-1', {
      bookId: 'book-1',
      chapter: 12,
      attemptId: 'attempt-999999',
    })).toThrow(/no attempt attempt-999999/)
  })

  it('drafts:read-attempt rejects unsafe attempt ids before reading disk', () => {
    const rootDir = bookRoot()

    expect(() => handleDraftsReadAttempt(rootDir, 'book-1', {
      bookId: 'book-1',
      chapter: 12,
      attemptId: '../attempt-000001',
    })).toThrow(/unsafe attemptId/)
  })

  it('drafts:read-attempt rejects a bookId that does not match the active book', () => {
    const rootDir = bookRoot()
    const store = new FsDraftStore({
      rootDir,
      now: () => '2026-06-10T00:00:00.000Z',
      nextId: () => 'attempt-000001',
    })
    const pinned = store.createWriterAttempt({
      runId: 'run-1',
      chapter: 12,
      text: '正文',
    })

    expect(() => handleDraftsReadAttempt(rootDir, 'book-1', {
      bookId: 'other-book',
      chapter: 12,
      attemptId: pinned.attemptId,
    }, store)).toThrow(/no active book matching other-book/)
  })
})
