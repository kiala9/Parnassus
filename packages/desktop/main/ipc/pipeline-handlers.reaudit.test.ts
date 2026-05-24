import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Pipeline } from '@muses/writing-core'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import type {
  BookBibleDraft,
  BookBibleReviewResult,
  BookSummary,
} from '../../shared/ipc-contract'
import { registerPipelineHandlers } from './pipeline-handlers'

type RegisteredHandler = (
  event: unknown,
  input: unknown,
) => Promise<unknown> | unknown

const electronState = vi.hoisted(() => ({
  ipcMain: {
    handle: vi.fn(),
  },
  browserWindow: {
    getAllWindows: vi.fn((): unknown[] => []),
    getFocusedWindow: vi.fn((): unknown | null => null),
  },
}))

vi.mock('electron', () => ({
  ipcMain: electronState.ipcMain,
  BrowserWindow: electronState.browserWindow,
}))

vi.mock('../book/book-manager', () => ({
  bookManager: {
    getCurrent: vi.fn(() => null),
    markRunInFlight: vi.fn(),
    isRunInFlight: vi.fn(() => false),
  },
}))

vi.mock('../providers/provider-store', () => ({
  providerStore: {
    getActive: vi.fn(() => null),
  },
}))

const handlers = new Map<string, RegisteredHandler>()
const fakeIpcMain = {
  handle: vi.fn((channel: string, fn: RegisteredHandler): void => {
    handlers.set(channel, fn)
  }),
}

const fakeBroadcast = vi.fn()

function makeFakePipeline(opts: {
  mainResult?: BookBibleReviewResult | Error
  relevanceResult?: { passed: boolean; rationale: string } | Error
}): Pick<Pipeline, 'invokeFoundationReviewer' | 'invokeRevisionRelevanceReviewer'> {
  return {
    invokeFoundationReviewer: vi.fn(async () => {
      if (opts.mainResult instanceof Error) throw opts.mainResult
      return opts.mainResult ?? mockMainResult()
    }),
    invokeRevisionRelevanceReviewer: vi.fn(async () => {
      if (opts.relevanceResult instanceof Error) throw opts.relevanceResult
      return opts.relevanceResult ?? { passed: true, rationale: '切中要害' }
    }),
  }
}

function mockMainResult(): BookBibleReviewResult {
  return {
    passed: true,
    totalScore: 85,
    dimensions: [
      { name: '核心冲突', score: 85, feedback: 'OK' },
      { name: '开篇节奏', score: 90, feedback: 'OK' },
      { name: '世界一致性', score: 80, feedback: 'OK' },
      { name: '角色区分度', score: 85, feedback: 'OK' },
      { name: '节奏可行性', score: 85, feedback: 'OK' },
    ],
    overallFeedback: 'fresh audit OK',
  }
}

function makeDraft(overrides: Partial<BookBibleDraft>): BookBibleDraft {
  return {
    index: 1,
    architectOutput: {
      storyFrame: '原稿',
      volumeMap: '原稿',
      roles: '原稿',
      bookRules: '原稿',
      pendingHooks: '原稿',
    },
    auditReport: null,
    status: 'pending',
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

function registerWithBook(
  bookId: string,
  root: string,
  pipeline: Pick<Pipeline, 'invokeFoundationReviewer' | 'invokeRevisionRelevanceReviewer'>,
): void {
  registerPipelineHandlers(fakeIpcMain, {
    requireActiveBook: () => ({
      pipeline: pipeline as unknown as Pipeline,
      summary: makeBookSummary(bookId, root),
    }),
    broadcast: fakeBroadcast,
  })
}

function makeBookSummary(bookId: string, root: string): BookSummary {
  return {
    path: root,
    bookId,
    bookTitle: 'Test Book',
    genre: 'fantasy',
    platform: 'test',
    targetChapters: 120,
    chapterWordCount: 2000,
    lastOpenedAt: '2026-05-25T00:00:00.000Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
  }
}

describe('pipeline:request-revision-reaudit handler', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'p2-8-test-'))
    bookId = 'test-book-1'
    handlers.clear()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockClear()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('throws Not-a-manual-edit-child if child has no parentIndex', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({ index: 2, status: 'pending' })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Not a manual-edit child/)
  })

  it('throws Parent-not-found if parentIndex points to missing draft', async () => {
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 999,
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Parent draft not found/)
  })

  it('throws Parent-unaudited if parent.auditReport is null', async () => {
    const parent = makeDraft({ index: 1, status: 'pending', auditReport: null })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: {
        storyFrame: '原稿',
        volumeMap: '原稿',
        roles: '修订后大幅改动'.repeat(20),
        bookRules: '原稿',
        pendingHooks: '原稿',
      },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Parent draft is unaudited/)
  })

  it('throws HarnessViolationError when diff too small', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '原稿改' },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/单字段最大改动/)
  })

  it('happy path: both calls succeed -> writes audited + revisionRelevance + broadcasts', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: {
        ...parent.architectOutput,
        roles: '大幅修订角色'.repeat(50),
      },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await handler({}, { bookId, childDraftIndex: 2 })

    const updated = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(updated.status).toBe('audited')
    const auditReport = updated.auditReport as BookBibleReviewResult | null
    expect(auditReport).toBeTruthy()
    expect(auditReport!.revisionRelevance).toBeTruthy()
    expect(auditReport!.revisionRelevance!.passed).toBe(true)
    expect(auditReport!.revisionRelevance!.rationale).toBe('切中要害')
    expect(auditReport!.revisionRelevance!.diffStats.length).toBe(5)

    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-draft-audited',
      expect.objectContaining({
        bookId,
        index: 2,
        passed: true,
        totalScore: 85,
        revisionRelevancePassed: true,
      }),
    )
  })

  it('Call B fails -> main score still written + relevance marked failed', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: {
        ...parent.architectOutput,
        roles: '大幅修订角色'.repeat(50),
      },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({
      relevanceResult: new Error('LLM JSON parse failed'),
    })
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await handler({}, { bookId, childDraftIndex: 2 })

    const updated = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(updated.status).toBe('audited')
    const auditReport = updated.auditReport as BookBibleReviewResult | null
    expect(auditReport!.revisionRelevance!.passed).toBe(false)
    expect(auditReport!.revisionRelevance!.rationale).toBe(
      '审核失败，未生成针对性评估',
    )

    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-draft-audited',
      expect.objectContaining({ revisionRelevancePassed: false }),
    )
  })

  it('Call A fails -> throws, nothing written', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: {
        ...parent.architectOutput,
        roles: '大幅修订角色'.repeat(50),
      },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({
      mainResult: new Error('Foundation reviewer crashed'),
    })
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Foundation reviewer crashed/)

    const unchanged = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(unchanged.status).toBe('manual-edit')
    expect(unchanged.auditReport).toBeNull()
  })
})

describe('pipeline:read-bookbible-draft response augmentation', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'p2-8-test-'))
    bookId = 'test-book-2'
    handlers.clear()
    fakeIpcMain.handle.mockClear()
    fakeBroadcast.mockClear()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('child draft response includes diffAgainstParent', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '修订'.repeat(40) },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:read-bookbible-draft')!
    const result = await handler({}, { bookId, draftIndex: 2 })
    expect(isDiffResponse(result)).toBe(true)
    if (!isDiffResponse(result)) throw new Error('missing diff response')
    expect(Array.isArray(result.diffAgainstParent)).toBe(true)
    expect(result.diffAgainstParent.length).toBe(5)
  })

  it('original (non-child) draft response has no diffAgainstParent', async () => {
    const parent = makeDraft({
      index: 1,
      status: 'audited',
      auditReport: mockMainResult(),
    })
    bookBibleDraftStore.write(tmpRoot, parent)

    const pipeline = makeFakePipeline({})
    registerWithBook(bookId, tmpRoot, pipeline)

    const handler = handlers.get('pipeline:read-bookbible-draft')!
    const result = await handler({}, { bookId, draftIndex: 1 })
    expect(hasDiffAgainstParent(result)).toBe(false)
  })
})

function isDiffResponse(value: unknown): value is {
  diffAgainstParent: unknown[]
} {
  return hasDiffAgainstParent(value)
    && Array.isArray(value.diffAgainstParent)
}

function hasDiffAgainstParent(value: unknown): value is {
  diffAgainstParent: unknown
} {
  return typeof value === 'object'
    && value !== null
    && 'diffAgainstParent' in value
}
