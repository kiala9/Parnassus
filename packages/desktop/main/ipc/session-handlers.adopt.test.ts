import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '@muses/writing-core'
import { SessionStore } from '../sessions/session-store'
import { SessionHandlers } from './session-handlers'
import { createBookshelfStore, type BookshelfStore } from '../book/bookshelf-store'
import { createFoundationBriefV3, createFoundationInterview } from '../sessions/foundation-interview'
import {
  foundationBriefBasisFingerprint,
  foundationContentHash,
  foundationStructuredHash,
} from '../sessions/foundation-evidence'
import { withFoundationBriefLifecycle } from '../sessions/foundation-brief-lifecycle'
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
        const selectedDecision = {
          label: prepared.anchors[key].label,
          status: prepared.anchors[key].status,
          option: prepared.anchors[key].option,
          customText: prepared.anchors[key].customText,
          fusion: prepared.anchors[key].fusion,
        }
        const commentResolution = unresolved
          ? {
              commentId: 'anchor:premise_hook',
              commentHash: foundationContentHash('第九张里的主教'),
              decisionHash: foundationStructuredHash(selectedDecision),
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
              decisionHash: foundationStructuredHash(selectedDecision),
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

  function adoptGuard(session: Session, interview: FoundationInterviewV1) {
    const migrated = withFoundationBriefLifecycle({ ...session, foundationInterview: interview })
    const lifecycle = migrated.foundationInterview!.briefLifecycle!
    const confirmation = lifecycle.view.activeConfirmation!
    return {
      expectedBriefId: confirmation.briefRef.briefId,
      basisFingerprint: lifecycle.liveBasis.fingerprint,
      expectedBasisRevision: lifecycle.liveBasis.revision,
      expectedConfirmationId: confirmation.confirmationId,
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

  it('deduplicates concurrent Adopt requests for the same session even with different idempotency keys', async () => {
    const scratch = await handlers.createScratch({ title: 'idempotent-adopt' })
    const request = {
      sessionId: scratch.id,
      bookCreate: {
        path: '',
        bookTitle: 'One Book',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    }

    const [first, second] = await Promise.all([
      handlers.adoptToBook({ ...request, idempotencyKey: 'adopt-request-1' }),
      handlers.adoptToBook({ ...request, idempotencyKey: 'adopt-request-2' }),
    ])

    expect(first).toEqual(second)
    expect(bookManagerCreate).toHaveBeenCalledTimes(1)
  })

  it('blocks basis mutations while Adopt owns the session lock', async () => {
    const scratch = await handlers.createScratch({ title: 'locked-adopt' })
    const defaultCreate = bookManagerCreate.getMockImplementation()!
    let releaseCreate!: () => void
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve
    })
    bookManagerCreate.mockImplementationOnce(async (input) => {
      await createGate
      return defaultCreate(input)
    })
    const pending = handlers.adoptToBook({
      sessionId: scratch.id,
      idempotencyKey: 'locked-adopt-request',
      bookCreate: {
        path: '',
        bookTitle: 'Locked Book',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })
    await vi.waitFor(() => expect(bookManagerCreate).toHaveBeenCalledTimes(1))

    await expect(handlers.appendMessage({
      sessionId: scratch.id,
      text: '建书途中改变依据',
    })).rejects.toThrow(/正在转为新书/)
    await expect(handlers.delete({ id: scratch.id })).rejects.toThrow(/正在转为新书/)

    releaseCreate()
    await expect(pending).resolves.toMatchObject({ sessionId: scratch.id })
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

    const guard = adoptGuard(session, interview)
    await handlers.adoptToBook({
      sessionId: scratch.id,
      ...guard,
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
      foundationBriefRef: expect.objectContaining({
        sessionId: scratch.id,
        interviewId: interview.id,
        briefId: 'brief-v2',
        revision: 1,
        basisFingerprint: interview.confirmedBrief!.basisFingerprint,
        confirmationId: guard.expectedConfirmationId,
      }),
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
    const guard = adoptGuard(session, ready)
    await expect(handlers.adoptToBook({
      sessionId: scratch.id,
      expectedBriefId: 'another-brief',
      basisFingerprint: guard.basisFingerprint,
      expectedBasisRevision: guard.expectedBasisRevision,
      expectedConfirmationId: guard.expectedConfirmationId,
      bookCreate: {
        path: '', bookTitle: 'Blocked', genre: '玄幻', platform: '起点',
        targetChapters: 300, chapterWordCount: 2000,
      },
    })).rejects.toThrow(/身份或依据/)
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

  it('rejects Main-side Adopt when corrupt Foundation data was isolated', async () => {
    const scratch = await handlers.createScratch({ title: 'corrupt-foundation' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    store.setFoundationInterview({
      id: scratch.id,
      scope: 'scratch',
      interview: createFoundationInterview({
        messages: session.messages,
        providerId: 'provider-1',
        modelSlug: 'gpt',
      }),
    })
    const path = join(tmp, 'scratch-sessions', `${scratch.id}.json`)
    const raw = JSON.parse(readFileSync(path, 'utf8')) as {
      foundationInterview: { sourceSnapshot: unknown }
    }
    raw.foundationInterview.sourceSnapshot = []
    writeFileSync(path, JSON.stringify(raw), 'utf8')

    await expect(handlers.adoptToBook({
      sessionId: scratch.id,
      bookCreate: {
        path: '',
        bookTitle: 'Must Not Adopt',
        genre: '玄幻',
        platform: '起点',
        targetChapters: 300,
        chapterWordCount: 2000,
      },
    })).rejects.toThrow(/已隔离/)
    expect(bookManagerCreate).not.toHaveBeenCalled()
    expect(existsSync(path)).toBe(true)
  })

  it('carries a stale confirmed Brief forward without model usage and survives a store reload', async () => {
    const scratch = await handlers.createScratch({ title: 'carry-forward' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    const interview = confirmedV2(session)
    store.setFoundationInterview({ id: scratch.id, scope: 'scratch', interview })
    store.appendMessages({
      id: scratch.id,
      scope: 'scratch',
      userText: '书名再讨论一下',
      assistantText: '提供了几个书名方向。',
    })

    const stale = await handlers.read({ id: scratch.id })
    const lifecycle = stale.foundationInterview!.briefLifecycle!
    expect(lifecycle.view.freshness).toBe('stale')
    const usageBefore = stale.foundationInterview!.usage
    const confirmation = lifecycle.view.activeConfirmation!

    const carried = await handlers.foundationCommand({
      sessionId: scratch.id,
      command: {
        kind: 'carry-forward-brief',
        expectedBasisRevision: lifecycle.liveBasis.revision,
        expectedBasisFingerprint: lifecycle.liveBasis.fingerprint,
        expectedBriefRef: confirmation.briefRef,
        expectedConfirmationId: confirmation.confirmationId,
        operationId: 'carry-operation-1',
      },
    })

    expect(carried.foundationInterview?.briefLifecycle?.view.freshness).toBe('fresh')
    expect(carried.foundationInterview?.briefLifecycle?.view.activeConfirmation?.mode)
      .toBe('carry_forward')
    expect(carried.foundationInterview?.briefLifecycle?.view.displayBriefRef)
      .toEqual(confirmation.briefRef)
    expect(carried.foundationInterview?.usage).toEqual(usageBefore)

    const reloadedStore = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    const reloaded = reloadedStore.read({ id: scratch.id, scope: 'scratch' })
    expect(reloaded?.foundationInterview?.version).toBe(3)
    expect(reloaded?.foundationInterview?.briefLifecycle?.view.freshness).toBe('fresh')
    expect(reloaded?.foundationInterview?.briefLifecycle?.view.activeConfirmation?.mode)
      .toBe('carry_forward')
  })

  it('rejects carry-forward when a distinct ready Brief candidate is awaiting review', async () => {
    const scratch = await handlers.createScratch({ title: 'carry-forward-candidate' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    store.setFoundationInterview({
      id: scratch.id,
      scope: 'scratch',
      interview: confirmedV2(session),
    })
    store.appendMessages({
      id: scratch.id,
      scope: 'scratch',
      userText: '作者补充了一条需要复核的材料',
      assistantText: '模型记录了这条材料。',
    })
    const stale = await handlers.read({ id: scratch.id })
    const staleInterview = stale.foundationInterview!
    const staleLifecycle = staleInterview.briefLifecycle!
    const sourceRef = { kind: 'anchor' as const, key: 'premise_hook' as const }
    const claim = (text: string) => ({ text, decisionRefs: [sourceRef] })
    const readyCandidate = createFoundationBriefV3(staleInterview, {
      synthesis: {
        projectDefinition: claim('当前决定构成一个可复核的项目定义。'),
        coherenceClaims: [],
        serializationLogic: {
          repeatableLoop: claim('主角持续推进当前的明确决定。'),
          escalationPath: claim('每次推进都会把决定推向更高风险。'),
        },
        terminalPromise: claim('终局兑现当前决定的代价。'),
        weakLinks: [],
      },
    }, [], staleLifecycle.liveBasis.fingerprint)
    const staged = withFoundationBriefLifecycle({
      ...stale,
      foundationInterview: {
        ...staleInterview,
        briefDraft: readyCandidate,
        status: 'ready',
      },
    })
    const lifecycle = staged.foundationInterview!.briefLifecycle!
    const confirmation = lifecycle.view.activeConfirmation!
    expect(lifecycle.view.candidateState).toBe('ready')
    expect(lifecycle.view.displayBriefRef).not.toEqual(confirmation.briefRef)
    const readEitherSpy = vi.spyOn(
      handlers as unknown as { readEither(id: string): Session | null },
      'readEither',
    ).mockReturnValue(staged)

    try {
      await expect(handlers.foundationCommand({
        sessionId: scratch.id,
        command: {
          kind: 'carry-forward-brief',
          expectedBasisRevision: lifecycle.liveBasis.revision,
          expectedBasisFingerprint: lifecycle.liveBasis.fingerprint,
          expectedBriefRef: lifecycle.view.displayBriefRef!,
          expectedConfirmationId: confirmation.confirmationId,
          operationId: 'carry-operation-ready-candidate',
        },
      })).rejects.toThrow(/待复核的新 Foundation Brief/)
    } finally {
      readEitherSpy.mockRestore()
    }
  })

  it('rejects an unsafe weak-link note before it can poison the persisted Foundation lifecycle', async () => {
    const scratch = await handlers.createScratch({ title: 'unsafe-weak-link-note' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    const prepared = confirmedV2(session)
    const { confirmedBrief: _confirmedBrief, ...withoutConfirmation } = prepared
    void _confirmedBrief
    const sourceRef = { kind: 'anchor' as const, key: 'premise_hook' as const }
    const claim = (text: string) => ({ text, decisionRefs: [sourceRef] })
    const candidate = createFoundationBriefV3(withoutConfirmation, {
      synthesis: {
        projectDefinition: claim('当前决定构成一个可复核的项目定义。'),
        coherenceClaims: [],
        serializationLogic: {
          repeatableLoop: claim('主角持续推进当前的明确决定。'),
          escalationPath: claim('每次推进都会把决定推向更高风险。'),
        },
        terminalPromise: claim('终局兑现当前决定的代价。'),
        weakLinks: [{
          id: 'weak-link-note-limit',
          kind: 'unsupported_bridge',
          statement: '当前决定缺少可验证的桥接压力。',
          decisionRefs: [sourceRef],
          severity: 'watch',
        }],
      },
    }, [], foundationBriefBasisFingerprint(withoutConfirmation, session.messages))
    const staged = withFoundationBriefLifecycle({
      ...session,
      foundationInterview: {
        ...withoutConfirmation,
        status: 'ready',
        briefDraft: candidate,
      },
    })
    store.setFoundationInterview({
      id: scratch.id,
      scope: 'scratch',
      interview: staged.foundationInterview!,
    })
    const live = await handlers.read({ id: scratch.id })
    const lifecycle = live.foundationInterview!.briefLifecycle!

    await expect(handlers.foundationCommand({
      sessionId: scratch.id,
      command: {
        kind: 'dispose-weak-link',
        weakLinkId: 'weak-link-note-limit',
        disposition: 'accept_risk',
        note: 'x'.repeat(64 * 1024 + 1),
        expectedBasisRevision: lifecycle.liveBasis.revision,
        expectedBasisFingerprint: lifecycle.liveBasis.fingerprint,
        expectedBriefRef: lifecycle.view.displayBriefRef!,
        expectedConfirmationId: lifecycle.view.activeConfirmation?.confirmationId ?? null,
        operationId: 'unsafe-weak-link-note-op',
      },
    })).rejects.toThrow(/弱链处置说明格式无效/)
    expect(store.read({ id: scratch.id, scope: 'scratch' })?.foundationInterview).toBeDefined()
  })

  it('confirms a candidate exactly once when the same operation is replayed', async () => {
    const scratch = await handlers.createScratch({ title: 'confirm-idempotent' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    const prepared = confirmedV2(session)
    const { confirmedBrief: _confirmedBrief, ...withoutConfirmed } = prepared
    void _confirmedBrief
    store.setFoundationInterview({
      id: scratch.id,
      scope: 'scratch',
      interview: { ...withoutConfirmed, status: 'ready' },
    })
    const candidate = await handlers.read({ id: scratch.id })
    const lifecycle = candidate.foundationInterview!.briefLifecycle!
    const command = {
      kind: 'confirm-brief' as const,
      expectedBasisRevision: lifecycle.liveBasis.revision,
      expectedBasisFingerprint: lifecycle.liveBasis.fingerprint,
      expectedBriefRef: lifecycle.candidateRef!,
      expectedConfirmationId: null,
      operationId: 'confirm-operation-1',
    }

    const first = await handlers.foundationCommand({ sessionId: scratch.id, command })
    const replay = await handlers.foundationCommand({ sessionId: scratch.id, command })

    expect(first.foundationInterview?.briefLifecycle?.confirmations).toHaveLength(1)
    expect(replay.foundationInterview?.briefLifecycle?.confirmations).toHaveLength(1)
    expect(replay.foundationInterview?.briefLifecycle?.lastConfirmationOperation?.operationId)
      .toBe('confirm-operation-1')
  })

  it('rejects a confirm request that omits the reviewed artifact identity', async () => {
    const scratch = await handlers.createScratch({ title: 'confirm-cas' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    const prepared = confirmedV2(session)
    const { confirmedBrief: _confirmedBrief, ...withoutConfirmed } = prepared
    void _confirmedBrief
    store.setFoundationInterview({
      id: scratch.id,
      scope: 'scratch',
      interview: { ...withoutConfirmed, status: 'ready' },
    })

    await expect(handlers.foundationCommand({
      sessionId: scratch.id,
      command: {
        kind: 'confirm-brief',
        operationId: 'confirm-incomplete',
      } as never,
    })).rejects.toThrow(/缺少完整的复核依据/)
  })

  it('rejects a stale carry-forward command when the live basis changes after review', async () => {
    const scratch = await handlers.createScratch({ title: 'carry-conflict' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    store.setFoundationInterview({
      id: scratch.id,
      scope: 'scratch',
      interview: confirmedV2(session),
    })
    store.appendMessages({
      id: scratch.id,
      scope: 'scratch',
      userText: '第一次变化',
      assistantText: '第一次回复',
    })
    const reviewed = await handlers.read({ id: scratch.id })
    const reviewedLifecycle = reviewed.foundationInterview!.briefLifecycle!
    const confirmation = reviewedLifecycle.view.activeConfirmation!

    store.appendMessages({
      id: scratch.id,
      scope: 'scratch',
      userText: '复核后又发生变化',
      assistantText: '新的回复',
    })

    await expect(handlers.foundationCommand({
      sessionId: scratch.id,
      command: {
        kind: 'carry-forward-brief',
        expectedBasisRevision: reviewedLifecycle.liveBasis.revision,
        expectedBasisFingerprint: reviewedLifecycle.liveBasis.fingerprint,
        expectedBriefRef: confirmation.briefRef,
        expectedConfirmationId: confirmation.confirmationId,
        operationId: 'carry-operation-stale',
      },
    })).rejects.toThrow(/FOUNDATION_CONFLICT/)
  })

  it('recovers a persisted generating Brief operation as failed after a handler restart', async () => {
    const scratch = await handlers.createScratch({ title: 'interrupted-brief' })
    const session = store.read({ id: scratch.id, scope: 'scratch' })!
    const migrated = withFoundationBriefLifecycle({
      ...session,
      foundationInterview: confirmedV2(session),
    })
    const interview = migrated.foundationInterview!
    store.setFoundationInterview({
      id: scratch.id,
      scope: 'scratch',
      interview: {
        ...interview,
        status: 'active',
        briefLifecycle: {
          ...interview.briefLifecycle!,
          operation: {
            kind: 'generating',
            operationId: 'interrupted-operation',
            expectedBasisFingerprint: interview.briefLifecycle!.liveBasis.fingerprint,
            startedAt: '2026-08-02T00:05:00.000Z',
          },
        },
      },
    })
    const restartedHandlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      bus,
      broadcast,
      bookManagerCreate,
      bookshelfStore,
    })

    const recovered = await restartedHandlers.read({ id: scratch.id })

    expect(recovered.foundationInterview?.status).toBe('ready')
    expect(recovered.foundationInterview?.briefLifecycle?.operation.kind).toBe('failed')
    expect(recovered.foundationInterview?.briefLifecycle?.view.displayBriefRef?.briefId).toBe('brief-v2')
    expect(store.read({ id: scratch.id, scope: 'scratch' })
      ?.foundationInterview?.briefLifecycle?.operation.kind).toBe('failed')
  })
})
