import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDraftEditScratch,
  draftRevision,
  EventBus,
  type AgentRuntime,
} from '@muses/writing-core'
import {
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import type {
  BookBibleDraft,
  BookBibleDraftContentV1,
  MarkerIssue,
} from '../../shared/ipc-contract'
import {
  BookBibleFormatGateError,
  serializeAcceptBookBibleFormatFailure,
} from './bookbible-format-gate.js'
import {
  acceptBookBibleRevisionForIpc,
  type BookBibleRevisionSession,
  type BookBibleRevisionStreamDeps,
} from './bookbible-revision-stream.js'

function validHooks(duplicateId = false): string {
  return serializeHookDocument([
    {
      id: 'H001',
      description: '伏笔描述',
      type: 'mystery',
      status: 'planted',
      startChapter: 0,
      lastAdvancedChapter: 0,
      expectedPayoff: '回收',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    },
    {
      id: duplicateId ? 'H001' : 'H002',
      description: '第二伏笔',
      type: 'mystery',
      status: 'planted',
      startChapter: 0,
      lastAdvancedChapter: 0,
      expectedPayoff: '回收二',
      payoffTiming: 'mid-arc',
      coreHook: false,
      notes: '',
    },
  ])
}

function validVolumeMap(): string {
  return serializeVolumeMapDocument({
    volumes: [{
      id: 'V001',
      title: '第一卷',
      theme: '主题',
      emotionalArc: '压抑 → 反抗',
      objective: '完成目标',
      keyResults: ['结果一'],
      bridgePromise: '进入下一卷',
      irreversibleEvent: '事件不可逆',
    }],
    pacingPrinciples: ['节奏一'],
  })
}

function invalidVolumeMap(): string {
  return validVolumeMap().replace(
    '---OBJECTIVE---\n完成目标',
    '---OBJECTIVE---\n完成目标\n---OBJECTIVE---\n另一个目标',
  )
}

function needsInputVolumeMap(): string {
  return `无法归属的序言\n${validVolumeMap()}`
}

function content(
  overrides: Partial<BookBibleDraftContentV1> = {},
): BookBibleDraftContentV1 {
  return {
    storyFrame: '故事线',
    volumeMap: validVolumeMap(),
    roles: '角色正文',
    bookRules: '规则',
    pendingHooks: validHooks(),
    ...overrides,
  }
}

function volumeIssue(): MarkerIssue {
  return {
    id: 'vol-issue',
    dimension: '长线承载力',
    severity: 'warn',
    section: 'volumeMap',
    evidence: '完成目标',
    description: '卷目标偏软',
    suggestion: '改硬',
    anchor: { matchQuality: 'exact', line: 1 },
  }
}

function seedDraft(root: string, issues: MarkerIssue[] = [volumeIssue()]): void {
  const base = content()
  bookBibleDraftStore.write(root, {
    index: 1,
    architectOutput: base,
    auditReport: null,
    status: 'pending',
    createdAt: '2026-06-14T00:00:00.000Z',
    revisions: [{
      version: 1,
      label: '初稿',
      content: base,
      createdAt: '2026-06-14T00:00:00.000Z',
      source: 'architect',
      markerResult: {
        issues,
        runId: 'marker-1',
        generatedAt: '2026-06-14T00:00:00.000Z',
        model: 'marker',
        provider: 'test',
        promptRef: 'marker',
        markerStatus: 'complete',
      },
    }],
    activeRevision: 1,
  })
}

function makeDeps(root: string): BookBibleRevisionStreamDeps {
  return {
    bookRoot: root,
    runtime: {
      execute: vi.fn(),
      stream: vi.fn(),
    } as unknown as AgentRuntime,
    bus: new EventBus(),
    resolveRoute: vi.fn(() => ({
      matched: true,
      provider: 'test',
      model: 'reviser-model',
      temperature: 0.2,
    })),
    broadcast: vi.fn(),
    genId: vi.fn(() => 'session-unused'),
    nextSaveSeq: vi.fn(() => 10),
    revisionSessions: new Map(),
    activeBatches: new Map(),
  }
}

function plantReviewingVolumeSession(
  deps: BookBibleRevisionStreamDeps,
  proposedVolume: string,
): BookBibleRevisionSession {
  const original = validVolumeMap()
  const scratch = createDraftEditScratch({
    attemptId: 'session-fmt',
    text: original,
  })
  scratch.text = proposedVolume
  const session: BookBibleRevisionSession = {
    sessionId: 'session-fmt',
    bookRoot: deps.bookRoot,
    draftIndex: 1,
    baseRevision: 1,
    markerRunId: 'marker-1',
    issueId: 'vol-issue',
    section: 'volumeMap',
    baselineRevision: draftRevision(original),
    originalText: original,
    scratch,
    descriptors: [],
    controller: new AbortController(),
    status: 'reviewing',
  }
  deps.revisionSessions.set(session.sessionId, session)
  return session
}

describe('serializeAcceptBookBibleFormatFailure', () => {
  it('maps BookBibleFormatGateError and ignores unexpected errors', () => {
    const report = {
      status: 'needs_input' as const,
      pendingHooks: {
        section: 'pending_hooks' as const,
        status: 'valid' as const,
        document: [],
        canonical: '',
        diagnostics: [],
        sourceMap: { contentHash: 'h', entries: [] },
        operations: [],
        beforeHash: 'h',
        afterHash: 'h',
      },
      volumeMap: {
        section: 'volume_map' as const,
        status: 'needs_input' as const,
        originalSource: 'legacy',
        diagnostics: [],
        sourceMap: { contentHash: 'v', entries: [] },
        operations: [],
        beforeHash: 'v',
        afterHash: 'v',
      },
    }
    expect(serializeAcceptBookBibleFormatFailure(
      new BookBibleFormatGateError('needs_input', report),
    )).toMatchObject({ ok: false, code: 'format_needs_input', formatReport: report })
    expect(serializeAcceptBookBibleFormatFailure(
      new BookBibleFormatGateError('invalid', { ...report, status: 'invalid' }),
    )).toMatchObject({ ok: false, code: 'format_invalid' })
    expect(serializeAcceptBookBibleFormatFailure(new Error('disk'))).toBeNull()
  })
})

describe('acceptBookBibleRevisionForIpc', () => {
  let tmpRoot: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'accept-bb-ipc-'))
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('returns typed format_needs_input without writing sidecar or accepting the issue', async () => {
    seedDraft(tmpRoot)
    const deps = makeDeps(tmpRoot)
    const session = plantReviewingVolumeSession(deps, needsInputVolumeMap())

    const result = await acceptBookBibleRevisionForIpc({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: session.sessionId,
    }, deps)

    expect(result).toMatchObject({
      ok: false,
      code: 'format_needs_input',
    })
    if (!result.ok) {
      expect(result.formatReport.status).toBe('needs_input')
      expect(result.formatReport.volumeMap.status).toBe('needs_input')
    }
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisionStates?.[1]?.markerIssueStates?.['vol-issue'])
      .toBeUndefined()
    expect(deps.revisionSessions.get(session.sessionId)?.status).toBe('reviewing')
  })

  it('returns typed format_invalid without mutating sidecar or issue state', async () => {
    seedDraft(tmpRoot)
    const deps = makeDeps(tmpRoot)
    const session = plantReviewingVolumeSession(deps, invalidVolumeMap())

    const result = await acceptBookBibleRevisionForIpc({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: session.sessionId,
    }, deps)

    expect(result).toMatchObject({
      ok: false,
      code: 'format_invalid',
    })
    if (!result.ok) {
      expect(result.formatReport.status).toBe('invalid')
      expect(result.formatReport.volumeMap.status).toBe('invalid')
    }
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisionStates?.[1]?.markerIssueStates?.['vol-issue'])
      .toBeUndefined()
    expect(deps.revisionSessions.get(session.sessionId)?.status).toBe('reviewing')
  })

  it('preserves an existing sidecar on format failure', async () => {
    seedDraft(tmpRoot)
    const existing = {
      baseRevision: 1,
      content: content({ roles: '手工改过的角色' }),
      dirtyFields: ['roles' as const],
      updatedAt: '2026-07-13T00:00:00.000Z',
      clientSessionId: 'manual',
      saveSeq: 3,
    }
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, existing)
    const deps = makeDeps(tmpRoot)
    const session = plantReviewingVolumeSession(deps, needsInputVolumeMap())

    const result = await acceptBookBibleRevisionForIpc({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: session.sessionId,
    }, deps)

    expect(result.ok).toBe(false)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toEqual({
      schemaVersion: 2,
      ...existing,
    })
    expect(deps.revisionSessions.get(session.sessionId)?.status).toBe('reviewing')
  })

  it('rethrows unexpected errors instead of wrapping them', async () => {
    seedDraft(tmpRoot)
    const deps = makeDeps(tmpRoot)

    await expect(acceptBookBibleRevisionForIpc({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: 'missing-session',
    }, deps)).rejects.toThrow(/not found/i)
  })

  it('returns ok:true on a valid accept and marks the issue accepted', async () => {
    seedDraft(tmpRoot)
    const deps = makeDeps(tmpRoot)
    const original = validVolumeMap()
    const next = original.replace('完成目标', '完成更硬的目标')
    const scratch = createDraftEditScratch({ attemptId: 'session-ok', text: original })
    scratch.text = next
    const session: BookBibleRevisionSession = {
      sessionId: 'session-ok',
      bookRoot: tmpRoot,
      draftIndex: 1,
      baseRevision: 1,
      markerRunId: 'marker-1',
      issueId: 'vol-issue',
      section: 'volumeMap',
      baselineRevision: draftRevision(original),
      originalText: original,
      scratch,
      descriptors: [],
      controller: new AbortController(),
      status: 'reviewing',
    }
    deps.revisionSessions.set(session.sessionId, session)

    const result = await acceptBookBibleRevisionForIpc({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: session.sessionId,
    }, deps)

    expect(result).toEqual({ ok: true, content: next, rebased: false, saveSeq: 10 })
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.content.volumeMap).toBe(next)
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisionStates?.[1]?.markerIssueStates?.['vol-issue'])
      .toBe('accepted')
    expect(deps.revisionSessions.has(session.sessionId)).toBe(false)
  })
})
