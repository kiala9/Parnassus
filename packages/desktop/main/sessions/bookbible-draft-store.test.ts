import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BookBibleDraftStore, type BookBibleDraft } from './bookbible-draft-store'

const makeDraft = (i: number, overrides: Partial<BookBibleDraft> = {}): BookBibleDraft => ({
  index: i,
  architectOutput: {
    storyFrame: `frame-${i}`,
    volumeMap: `map-${i}`,
    roles: `roles-${i}`,
    bookRules: `rules-${i}`,
    pendingHooks: `hooks-${i}`,
  },
  auditReport: null,
  status: 'pending',
  createdAt: '2026-05-25T00:00:00.000Z',
  ...overrides,
})

describe('BookBibleDraftStore', () => {
  let tmp: string
  let store: BookBibleDraftStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-bbds-'))
    store = new BookBibleDraftStore()
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('list on empty book returns nextIndex=1, finalIndex=null, no drafts', () => {
    const idx = store.list(tmp)
    expect(idx).toEqual({ drafts: [], finalIndex: null, nextIndex: 1 })
  })

  it('write + read round-trip', () => {
    const d = makeDraft(1)
    store.write(tmp, d)
    expect(store.read(tmp, 1)).toEqual(d)
    const idx = store.list(tmp)
    expect(idx.drafts).toHaveLength(1)
    expect(idx.drafts[0]!.index).toBe(1)
    expect(idx.nextIndex).toBe(2)
  })

  it('write multiple drafts increments nextIndex monotonically', () => {
    store.write(tmp, makeDraft(1))
    store.write(tmp, makeDraft(2))
    store.write(tmp, makeDraft(3))
    expect(store.list(tmp).nextIndex).toBe(4)
    expect(store.list(tmp).drafts).toHaveLength(3)
  })

  it('update merges patch', () => {
    store.write(tmp, makeDraft(1))
    const updated = store.update(tmp, 1, {
      status: 'audited',
      auditReport: {
        passed: true,
        totalScore: 85,
        dimensions: [{ name: '核心冲突', score: 85, feedback: 'ok' }],
        overallFeedback: 'good',
      },
    })
    expect(updated.status).toBe('audited')
    expect(updated.auditReport?.passed).toBe(true)
    const idx = store.list(tmp)
    expect(idx.drafts[0]!.status).toBe('audited')
    expect(idx.drafts[0]!.auditPassed).toBe(true)
    expect(idx.drafts[0]!.auditTotalScore).toBe(85)
  })

  it('markFinal demotes prior final to superseded', () => {
    store.write(tmp, makeDraft(1))
    store.write(tmp, makeDraft(2))
    store.markFinal(tmp, 1)
    expect(store.list(tmp).finalIndex).toBe(1)
    expect(store.read(tmp, 1)?.status).toBe('final')

    store.markFinal(tmp, 2)
    expect(store.list(tmp).finalIndex).toBe(2)
    expect(store.read(tmp, 2)?.status).toBe('final')
    expect(store.read(tmp, 1)?.status).toBe('superseded')
  })

  it('markFinal throws when target draft does not exist', () => {
    store.write(tmp, makeDraft(1))
    expect(() => store.markFinal(tmp, 99)).toThrow(/does not exist/)
  })

  it('parentIndex preserved across update', () => {
    store.write(tmp, makeDraft(1))
    store.write(tmp, makeDraft(2, { status: 'manual-edit', parentIndex: 1 }))
    const updated = store.update(tmp, 2, { status: 'audited' })
    expect(updated.parentIndex).toBe(1)
  })
})
