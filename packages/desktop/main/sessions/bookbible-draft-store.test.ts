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

  describe('BookBibleDraftStore.deletePending (B10)', () => {
    let tmp: string
    let store: BookBibleDraftStore

    beforeEach(() => {
      tmp = mkdtempSync(join(tmpdir(), 'muses-bbds-del-'))
      store = new BookBibleDraftStore()
    })

    afterEach(() => {
      rmSync(tmp, { recursive: true, force: true })
    })

    it('deletes a pending draft + removes from index', () => {
      store.write(tmp, makeDraft(1))
      expect(store.read(tmp, 1)).not.toBeNull()
      store.deletePending(tmp, 1)
      expect(store.read(tmp, 1)).toBeNull()
      const idx = store.list(tmp)
      expect(idx.drafts).toHaveLength(0)
      // nextIndex rewinds if the deleted index was the latest
      expect(idx.nextIndex).toBe(1)
    })

    it('rewinds nextIndex only when deleting the latest pending', () => {
      store.write(tmp, makeDraft(1, { status: 'audited' }))
      store.write(tmp, makeDraft(2))  // pending
      store.deletePending(tmp, 2)
      const idx = store.list(tmp)
      expect(idx.drafts).toHaveLength(1)
      expect(idx.drafts[0]!.index).toBe(1)
      expect(idx.nextIndex).toBe(2)  // rewound from 3 to 2
    })

    it('does not rewind nextIndex when deleting a non-latest pending', () => {
      // Edge case: caller deletes index N when N < nextIndex - 1.
      // (In practice case-b only deletes the latest, but guard the contract.)
      store.write(tmp, makeDraft(1))                     // pending
      store.write(tmp, makeDraft(2, { status: 'audited' }))
      store.write(tmp, makeDraft(3))                     // pending
      // Force-delete draft 1 (pending). nextIndex should NOT rewind below 4.
      store.deletePending(tmp, 1)
      const idx = store.list(tmp)
      expect(idx.nextIndex).toBe(4)  // unchanged
    })

    it('throws when draft does not exist', () => {
      expect(() => store.deletePending(tmp, 99)).toThrow(/not found/)
    })

    it('throws when draft status is not pending (audited)', () => {
      store.write(tmp, makeDraft(1, { status: 'audited' }))
      expect(() => store.deletePending(tmp, 1)).toThrow(/non-pending/)
    })

    it('throws when draft status is final', () => {
      store.write(tmp, makeDraft(1))
      store.markFinal(tmp, 1)
      expect(() => store.deletePending(tmp, 1)).toThrow(/non-pending/)
    })
  })
})

