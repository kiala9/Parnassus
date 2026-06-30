import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bookBibleDraftStore, type BookBibleDraft } from '../sessions/bookbible-draft-store'
import type { BookBibleDraftContent, BookSummary, MarkerIssue } from '../../shared/ipc-contract'
import { handleRunBookBibleMarker } from './bookbible-marker-handler'

const content: BookBibleDraftContent = {
  storyFrame: '主角发现星门正在崩塌。',
  volumeMap: '第一卷：星门危机。',
  roles: '主角：林澈。',
  bookRules: '星门只能在午夜开启。',
  pendingHooks: '星门钥匙失踪。',
}

function makeDraft(index: number): BookBibleDraft {
  return {
    index,
    architectOutput: content,
    auditReport: {
      passed: false,
      totalScore: 72,
      dimensions: [{ name: '核心冲突', score: 55, feedback: '冲突压力不足。' }],
      overallFeedback: '需要强化核心冲突。',
    },
    status: 'audited',
    createdAt: '2026-06-14T00:00:00Z',
  }
}

function makeSummary(bookId: string, root: string): BookSummary {
  return {
    path: root,
    bookId,
    bookTitle: 'Test Book',
    genre: 'fantasy',
    platform: 'test',
    targetChapters: 120,
    chapterWordCount: 2000,
    lastOpenedAt: '2026-06-14T00:00:00Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
  }
}

describe('handleRunBookBibleMarker', () => {
  let tmp: string
  const bookId = 'book-marker'

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-marker-handler-'))
    bookBibleDraftStore.write(tmp, makeDraft(1))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('runs marker dispatch, stores result on revision, and broadcasts update', async () => {
    const issue: MarkerIssue = {
      id: 'mk-test',
      dimension: '核心冲突',
      severity: 'block',
      section: 'storyFrame',
      evidence: '主角发现星门正在崩塌。',
      description: '压力不足。',
      suggestion: '补倒计时。',
      anchor: { matchQuality: 'exact', line: 1, charStart: 0, charEnd: 11 },
    }
    const dispatchStandalone = vi.fn(async () => [issue])
    const broadcast = vi.fn()

    const result = await handleRunBookBibleMarker({
      bookId,
      draftIndex: 1,
      revision: 1,
    }, {
      requireActiveBook: () => ({
        summary: makeSummary(bookId, tmp),
        pipeline: {
          router: {
            resolve: vi.fn(() => ({
              matched: true,
              provider: 'test-provider',
              model: 'test-model',
              temperature: 0.2,
            })),
          },
          dispatchStandalone,
        },
      }),
      broadcast,
    })

    expect(result).toEqual({ issueCount: 1, markerStatus: 'complete' })
    expect(dispatchStandalone).toHaveBeenCalledWith(expect.objectContaining({
      agent: 'marker',
      stage: 'idle',
      input: expect.objectContaining({
        // dimensions carry the audit score as marker context (mapped from
        // revision.auditReport.dimensions: { name, feedback, score }).
        dimensions: [{ name: '核心冲突', feedback: '冲突压力不足。', score: 55 }],
        sections: content,
      }),
    }))
    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.revisions?.[0]?.markerResult).toMatchObject({
      issues: [issue],
      model: 'test-model',
      provider: 'test-provider',
      markerStatus: 'complete',
      promptRef: 'marker-agent-v1',
    })
    expect(broadcast).toHaveBeenCalledWith(null, 'event:bookbible-marker-updated', {
      bookId,
      draftIndex: 1,
      revision: 1,
      issueCount: 1,
      status: 'complete',
    })
  })

  it('stores failed marker result without changing auditReport', async () => {
    const dispatchStandalone = vi.fn(async () => {
      throw new Error('marker model down')
    })
    const broadcast = vi.fn()

    const result = await handleRunBookBibleMarker({
      bookId,
      draftIndex: 1,
      revision: 1,
    }, {
      requireActiveBook: () => ({
        summary: makeSummary(bookId, tmp),
        pipeline: {
          router: {
            resolve: vi.fn(() => ({
              matched: false,
              provider: 'fallback-provider',
              model: 'fallback-model',
              temperature: 0.2,
            })),
          },
          dispatchStandalone,
        },
      }),
      broadcast,
    })

    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(result).toEqual({ issueCount: 0, markerStatus: 'failed' })
    expect(draft?.auditReport?.totalScore).toBe(72)
    expect(draft?.revisions?.[0]?.markerResult).toMatchObject({
      issues: [],
      markerStatus: 'failed',
      error: 'marker model down',
    })
    expect(broadcast).toHaveBeenCalledWith(null, 'event:bookbible-marker-updated', {
      bookId,
      draftIndex: 1,
      revision: 1,
      issueCount: 0,
      status: 'failed',
    })
  })
})
