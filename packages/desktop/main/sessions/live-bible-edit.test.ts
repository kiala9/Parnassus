import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bookBibleDraftStore, type BookBibleDraft, type BookBibleDraftContent } from './bookbible-draft-store'
import { commitLiveBibleEdit } from './live-bible-edit'

const content = (overrides: Partial<BookBibleDraftContent> = {}): BookBibleDraftContent => ({
  storyFrame: '故事',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '伏笔',
  ...overrides,
})

const draft = (architectOutput = content()): BookBibleDraft => ({
  index: 1,
  status: 'final',
  createdAt: '2026-06-19T00:00:00.000Z',
  architectOutput,
  auditReport: {
    totalScore: 90,
    passed: true,
    dimensions: [],
    overallFeedback: '',
  },
  activeRevision: 1,
  finalRevision: 1,
  revisions: [
    {
      version: 1,
      label: 'final',
      source: 'architect',
      createdAt: '2026-06-19T00:00:00.000Z',
      content: architectOutput,
    },
  ],
})

describe('commitLiveBibleEdit', () => {
  let tmp: string

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), 'muses-live-bible-edit-'))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('commits one user-live-edit revision, clears stale sidecar, applies runtime edit, and uses nextSaveSeq', () => {
    const base = content({ roles: '旧角色' })
    bookBibleDraftStore.write(tmp, draft(base))
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 1)
    bookBibleDraftStore.writeWorkingSidecar(tmp, 1, {
      baseRevision: 1,
      content: content({ roles: '残留' }),
      dirtyFields: ['roles'],
      updatedAt: '2026-06-19T00:01:00.000Z',
      clientSessionId: 'stale',
      saveSeq: 1,
    })
    const pipeline = { applyLiveBibleEdit: vi.fn() }
    const edited = content({ roles: '新角色' })

    const result = commitLiveBibleEdit({
      bookRoot: tmp,
      pipeline,
      edited,
      label: '编辑提案 p1',
      baseRevision: 1,
      clientSessionId: 'edit-proposal:p1',
      nextSaveSeq: () => 42,
    })

    expect(result).toEqual({ revision: 2 })
    const updated = bookBibleDraftStore.read(tmp, 1)!
    expect(updated.revisions?.[1]).toMatchObject({
      version: 2,
      label: '编辑提案 p1',
      source: 'user-live-edit',
      baseRevision: 1,
      content: edited,
    })
    expect(updated.committedSeq).toBe(42)
    expect(bookBibleDraftStore.readWorkingSidecar(tmp, 1)).toBeNull()
    expect(pipeline.applyLiveBibleEdit).toHaveBeenCalledWith(edited)
  })

  it('rejects stale baseRevision before appending or applying runtime edit', () => {
    bookBibleDraftStore.write(tmp, draft())
    bookBibleDraftStore.markRevisionFinal(tmp, 1, 1)
    const pipeline = { applyLiveBibleEdit: vi.fn() }

    expect(() => commitLiveBibleEdit({
      bookRoot: tmp,
      pipeline,
      edited: content({ roles: '新角色' }),
      label: 'stale',
      baseRevision: 0,
      nextSaveSeq: () => 42,
    })).toThrow(/Revision 0 not found|baseRevision mismatch/)

    expect(bookBibleDraftStore.read(tmp, 1)?.revisions).toHaveLength(1)
    expect(pipeline.applyLiveBibleEdit).not.toHaveBeenCalled()
  })
})
