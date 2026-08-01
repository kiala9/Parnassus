import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '@muses/writing-core'
import { SessionStore } from '../sessions/session-store'
import { SessionHandlers } from './session-handlers'
import { createBookshelfStore, type BookshelfStore } from '../book/bookshelf-store'
import { createFoundationInterview } from '../sessions/foundation-interview'
import { foundationBriefBasisFingerprint, foundationContentHash } from '../sessions/foundation-evidence'
import { FOUNDATION_ANCHOR_KEYS } from '../../shared/session'
import type { FoundationBriefV2, FoundationInterviewV1, Session } from '../../shared/session'

describe('SessionHandlers.adoptToBook', () => {
  let tmp: string
  let store: SessionStore
  let bus: EventBus
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let providerStore: { getActive: () => { id: string; defaultModel: string; temperature: number } | null }
  let pipelineHost: { buildAgentRuntime: () => never }
  let bookManagerCreate: ReturnType<typeof vi.fn>
  let bookshelfStore: BookshelfStore
  let broadcast: ReturnType<typeof vi.fn>
  let handlers: SessionHandlers

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-adopt-test-'))
    store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    bookshelfStore = createBookshelfStore({ storePath: join(tmp, 'bookshelf.json') })
    bus = new EventBus()
    bookManager = { getCurrent: () => null }
    providerStore = { getActive: () => ({ id: 'provider-1', defaultModel: 'gpt', temperature: 0.7 }) }
    pipelineHost = {
      buildAgentRuntime: () => {
        throw new Error('not used in adopt tests')
      },
    }
    broadcast = vi.fn()
    bookManagerCreate = vi.fn().mockImplementation(async (input: { bookTitle: string }) => {
      const bookRoot = join(tmp, `book-${input.bookTitle.replace(/\s+/g, '-')}`)
      mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
      writeFileSync(
        join(bookRoot, '.swarm', 'book.json'),
        `${JSON.stringify({
          bookId: 'newbook-1',
          bookTitle: input.bookTitle,
          genre: '玄幻',
          platform: '起点',
          targetChapters: 300,
          chapterWordCount: 2000,
          synopsis: 'adopted synopsis',
          brief: 'adopted brief',
          createdAt: '2026-01-01T00:00:00.000Z',
        })}\n`,
        'utf-8',
      )
      return {
        path: bookRoot,
        bookId: 'newbook-1',
        bookTitle: input.bookTitle,
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        lastOpenedAt: '2026-01-02T00:00:00.000Z',
        currentChapter: null,
        currentPhase: 'idle',
        totalChapters: 0,
        hasBookBible: false,
      }
    })
    handlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
      bookManagerCreate,
      bookshelfStore,
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  function confirmedV2(session: Session, unresolved = false): FoundationInterviewV1 {
    const base = createFoundationInterview({
      messages: session.messages,
      providerId: 'provider-1',
      modelSlug: 'gpt',
    })
    const anchors = Object.fromEntries(FOUNDATION_ANCHOR_KEYS.map((key, index) => [key, {
      ...base.anchors[key],
      status: 'custom' as const,
      customText: `完整决定 ${index + 1}`,
      ...(key === 'premise_hook'
        ? { reason: unresolved ? '第九张里的主教' : '主教来自之前聊天' }
        : {}),
    }])) as FoundationInterviewV1['anchors']
    const prepared: FoundationInterviewV1 = { ...base, anchors }
    const basisFingerprint = foundationBriefBasisFingerprint(prepared, session.messages)
    const brief: FoundationBriefV2 = {
      version: 2 as const,
      briefId: 'brief-v2',
      revision: 1,
      basisFingerprint,
      reviewState: unresolved ? 'needs_review' as const : 'ready' as const,
      unresolvedCommentIds: unresolved ? ['anchor:premise_hook'] : [],
      createdAt: '2026-08-02T00:00:00.000Z',
      sourceSummary: '完整来源摘要。',
      narrativeSummary: '完整连贯摘要。',
      anchors: FOUNDATION_ANCHOR_KEYS.map((key, index) => {
        const commentResolution = unresolved
          ? {
              commentId: 'anchor:premise_hook',
              commentHash: foundationContentHash('第九张里的主教'),
              authorCommentRaw: '第九张里的主教',
              status: 'unresolved' as const,
              evidenceRefs: [],
              unresolvedReason: '没有第九张证据。',
              resolvedAt: '2026-08-02T00:00:01.000Z',
              model: {
                providerId: 'provider-1',
                modelSlug: 'gpt',
                cacheLineageId: prepared.cacheLineageId,
              },
            }
          : {
              commentId: 'anchor:premise_hook',
              commentHash: foundationContentHash('主教来自之前聊天'),
              authorCommentRaw: '主教来自之前聊天',
              status: 'self_contained' as const,
              interpretation: '作者指定了角色来源。',
              canonicalSupplement: '旧主教负责保管神籍档案。',
              evidenceRefs: [],
              resolvedAt: '2026-08-02T00:00:01.000Z',
              model: {
                providerId: 'provider-1',
                modelSlug: 'gpt',
                cacheLineageId: prepared.cacheLineageId,
              },
            }
        return {
          key,
          label: prepared.anchors[key].label,
          status: 'custom' as const,
          value: `完整决定 ${index + 1}`,
          ...(key === 'premise_hook'
            ? {
                reason: unresolved ? '第九张里的主教' : '主教来自之前聊天',
                commentResolution,
              }
            : {}),
        }
      }),
      negativePreferences: [],
      unresolved: [],
    }
    return {
      ...prepared,
      status: 'confirmed',
      briefDraft: brief,
      confirmedBrief: brief,
      interactionMode: {
        kind: 'brief_review',
        briefCreatedAt: brief.createdAt,
        pendingAnchorKeys: [],
      },
    }
  }

  it('happy path: moves scratch session file to book + updates scope', async () => {
    const scratch = await handlers.createScratch({ title: 'idea' })
    broadcast.mockClear()
    const result = await handlers.adoptToBook({
      sessionId: scratch.id,
      bookCreate: { path: '', bookTitle: 'New Book', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
    })
    expect(result.book.bookId).toBe('newbook-1')
    expect(result.sessionId).toBe(scratch.id)
    expect(existsSync(join(tmp, 'scratch-sessions', `${scratch.id}.json`))).toBe(false)
    expect(existsSync(join(result.book.path, '.swarm', 'sessions', `${scratch.id}.json`))).toBe(true)
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-deleted',
      expect.objectContaining({ id: scratch.id, scope: 'scratch' }),
    )
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-created',
      expect.objectContaining({ ref: expect.objectContaining({ scope: 'book' }) }),
    )
    expect(result.book.path).toBe(join(tmp, 'book-New-Book'))
    expect(result.book.bookId).toBe('newbook-1')
    const indexed = bookshelfStore.findByPath(result.book.path)
    expect(indexed).toEqual(expect.objectContaining({
      bookId: 'newbook-1',
      title: 'New Book',
      synopsis: 'adopted synopsis',
      legacyBrief: 'adopted brief',
    }))
    expect(typeof indexed?.lastOpenedAt).toBe('string')
  })

  it('rolls back when book creation fails: scratch session unchanged', async () => {
    bookManagerCreate.mockRejectedValueOnce(new Error('book create failed'))
    const scratch = await handlers.createScratch({})
    await expect(
      handlers.adoptToBook({
        sessionId: scratch.id,
        bookCreate: { path: '', bookTitle: 'X', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
      }),
    ).rejects.toThrow(/book create failed/)
    expect(existsSync(join(tmp, 'scratch-sessions', `${scratch.id}.json`))).toBe(true)
  })

  it('rejects when sessionId is not a scratch session', async () => {
    await expect(
      handlers.adoptToBook({
        sessionId: 'session-notexisting-x',
        bookCreate: { path: '', bookTitle: 'X', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
      }),
    ).rejects.toThrow(/scratch session not found/i)
  })

  it('rebuilds a canonical V2 handoff in Main and saves the immutable Brief reference', async () => {
    const scratch = await handlers.createScratch({ title: 'grounded' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    const interview = confirmedV2(session)
    store.setFoundationInterview({ id: scratch.id, scope: 'scratch', interview })

    await handlers.adoptToBook({
      sessionId: scratch.id,
      expectedBriefId: 'brief-v2',
      basisFingerprint: interview.confirmedBrief!.basisFingerprint!,
      bookCreate: {
        path: '',
        bookTitle: 'Grounded Book',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        brief: 'Renderer forged brief',
      },
    })

    expect(bookManagerCreate).toHaveBeenCalledWith(expect.objectContaining({
      brief: expect.stringContaining('作者补充决定：旧主教负责保管神籍档案。'),
      foundationBriefRef: {
        sessionId: scratch.id,
        interviewId: interview.id,
        briefId: 'brief-v2',
        revision: 1,
        basisFingerprint: interview.confirmedBrief!.basisFingerprint,
      },
    }))
    expect(bookManagerCreate.mock.calls[0]?.[0].brief).not.toContain('Renderer forged brief')
  })

  it('rejects unresolved, stale, or renderer-mismatched V2 Briefs before book creation', async () => {
    const scratch = await handlers.createScratch({ title: 'blocked' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    const unresolved = confirmedV2(session, true)
    store.setFoundationInterview({ id: scratch.id, scope: 'scratch', interview: unresolved })
    await expect(handlers.adoptToBook({
      sessionId: scratch.id,
      expectedBriefId: 'brief-v2',
      basisFingerprint: unresolved.confirmedBrief!.basisFingerprint!,
      bookCreate: {
        path: '', bookTitle: 'Blocked', genre: '玄幻', platform: '起点',
        targetChapters: 300, chapterWordCount: 2000,
      },
    })).rejects.toThrow(/未落证|尚未完成确认/)

    const ready = confirmedV2(session)
    store.setFoundationInterview({ id: scratch.id, scope: 'scratch', interview: ready })
    await expect(handlers.adoptToBook({
      sessionId: scratch.id,
      expectedBriefId: 'another-brief',
      basisFingerprint: ready.confirmedBrief!.basisFingerprint!,
      bookCreate: {
        path: '', bookTitle: 'Blocked', genre: '玄幻', platform: '起点',
        targetChapters: 300, chapterWordCount: 2000,
      },
    })).rejects.toThrow(/身份或依据不匹配/)
    expect(bookManagerCreate).not.toHaveBeenCalled()
  })

  it('rejects adopting any Foundation interview before its Brief is confirmed', async () => {
    const scratch = await handlers.createScratch({ title: 'unconfirmed-foundation' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    const unconfirmed = confirmedV2(session)
    const { confirmedBrief: _confirmedBrief, ...withoutConfirmedBrief } = unconfirmed
    void _confirmedBrief
    store.setFoundationInterview({
      id: scratch.id,
      scope: 'scratch',
      interview: {
        ...withoutConfirmedBrief,
        status: 'ready',
      },
    })

    await expect(handlers.adoptToBook({
      sessionId: scratch.id,
      bookCreate: {
        path: '',
        bookTitle: 'Must Not Exist',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
        brief: 'Renderer bypass',
      },
    })).rejects.toThrow(/必须先确认/)
    expect(bookManagerCreate).not.toHaveBeenCalled()
  })
})
