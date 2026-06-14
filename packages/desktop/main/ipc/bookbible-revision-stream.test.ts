import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
} from '@muses/writing-core'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import type { BookBibleDraft, MarkerIssue, RendererEvents } from '../../shared/ipc-contract'
import {
  acceptBookBibleRevision,
  startBookBibleBatchRevision,
  startBookBibleRevisionStream,
  stopBookBibleRevisionStream,
  type BookBibleRevisionStreamDeps,
} from './bookbible-revision-stream'

type BroadcastCall<K extends keyof RendererEvents = keyof RendererEvents> = [
  channel: K,
  payload: RendererEvents[K],
]

type TestRevisionStreamDeps = BookBibleRevisionStreamDeps & {
  readonly calls: BroadcastCall[]
}

function content(overrides: Partial<BookBibleDraft['architectOutput']> = {}): BookBibleDraft['architectOutput'] {
  return {
    storyFrame: '故事线第一行\n故事线第二行',
    volumeMap: '卷纲',
    roles: '角色旧文本',
    bookRules: '规则',
    pendingHooks: '伏笔',
    ...overrides,
  }
}

function issue(overrides: Partial<MarkerIssue>): MarkerIssue {
  return {
    id: 'issue-1',
    dimension: '角色区分度',
    severity: 'warn',
    section: 'roles',
    evidence: '角色旧文本',
    description: '角色动机不清楚',
    suggestion: '补足动机',
    anchor: { matchQuality: 'exact', line: 1 },
    ...overrides,
  }
}

function makeDraft(issues: MarkerIssue[]): BookBibleDraft {
  const base = content()
  return {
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
  }
}

function runtimeWithStream(
  stream: (req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks) => Promise<AgentRuntimeResult>,
): AgentRuntime {
  return {
    execute: vi.fn(),
    stream: vi.fn(stream),
  } as unknown as AgentRuntime
}

function makeDeps(root: string, runtime: AgentRuntime): TestRevisionStreamDeps {
  const calls: BroadcastCall[] = []
  return {
    bookRoot: root,
    runtime,
    resolveRoute: vi.fn(() => ({
      matched: true,
      provider: 'test',
      model: 'reviser-model',
      temperature: 0.2,
    })),
    broadcast: vi.fn((channel, payload) => {
      calls.push([channel, payload] as BroadcastCall)
    }),
    genId: vi.fn()
      .mockReturnValueOnce('stream-1')
      .mockReturnValueOnce('stream-2')
      .mockReturnValueOnce('stream-3'),
    nextSaveSeq: vi.fn()
      .mockReturnValueOnce(10)
      .mockReturnValueOnce(11)
      .mockReturnValueOnce(12),
    revisionCandidates: new Map(),
    activeStreams: new Map(),
    activeBatches: new Map(),
    calls,
  }
}

describe('bookbible revision stream runner', () => {
  let tmpRoot: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'bookbible-revision-stream-'))
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('streams a single issue through the reviser route and buffers the completed candidate', async () => {
    bookBibleDraftStore.write(tmpRoot, makeDraft([issue({ id: 'issue-1' })]))
    const capturedRequests: AgentRuntimeRequest[] = []
    const runtime = runtimeWithStream(async (req, callbacks) => {
      capturedRequests.push(req)
      callbacks.onTextDelta?.('新')
      callbacks.onTextDelta?.('角色')
      return { content: '新角色', sessionId: 's1' }
    })
    const deps = makeDeps(tmpRoot, runtime)

    const result = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '更清晰',
    }, deps)
    expect(result.streamId).toBe('stream-1')
    await result.done

    const capturedRequest = capturedRequests[0]
    expect(capturedRequest).toBeDefined()
    expect(capturedRequest).toMatchObject({
      agent: 'reviser',
      stage: 'revising',
      bookId: 'book-1',
      route: expect.objectContaining({ model: 'reviser-model' }),
    })
    expect(capturedRequest!.messages[1]?.content).toContain(
      'Fix this issue in following text:',
    )
    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-delta',
      {
        streamId: 'stream-1',
        issueId: 'issue-1',
        section: 'roles',
        delta: '新',
        charIndex: 0,
      },
    ])
    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      {
        streamId: 'stream-1',
        issueId: 'issue-1',
        section: 'roles',
        status: 'complete',
      },
    ])
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
    expect(deps.revisionCandidates.get('stream-1')?.content).toBe('新角色')

    acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      streamId: 'stream-1',
    }, deps)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.content.roles).toBe('新角色')
  })

  it('runs batch issues sequentially and reuses the buffered section candidate for the next issue', async () => {
    bookBibleDraftStore.write(tmpRoot, makeDraft([
      issue({ id: 'issue-1', description: '第一处' }),
      issue({ id: 'issue-2', description: '第二处' }),
    ]))
    const seenPrompts: string[] = []
    const runtime = runtimeWithStream(async (req, callbacks) => {
      seenPrompts.push(req.messages[1]?.content ?? '')
      const next = seenPrompts.length === 1 ? '第一轮文本' : '第二轮文本'
      callbacks.onTextDelta?.(next)
      return { content: next, sessionId: `s${seenPrompts.length}` }
    })
    const deps = makeDeps(tmpRoot, runtime)

    const result = startBookBibleBatchRevision({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      issueIds: ['issue-1', 'issue-2'],
    }, deps)
    await result.done

    expect(result.batchId).toBe('stream-1')
    expect(seenPrompts).toHaveLength(2)
    expect(seenPrompts[1]).toContain('第一轮文本')
    const doneCalls = deps.calls.filter(([channel]) => channel === 'event:bookbible-revision-done')
    expect(doneCalls).toHaveLength(2)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
    expect(deps.revisionCandidates.get('stream-2')?.content).toBe('第一轮文本')
    expect(deps.revisionCandidates.get('stream-3')?.content).toBe('第二轮文本')

    acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      streamId: 'stream-3',
    }, deps)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.content.roles).toBe('第二轮文本')
  })

  it('aborts an active stream and broadcasts aborted done', async () => {
    bookBibleDraftStore.write(tmpRoot, makeDraft([issue({ id: 'issue-1' })]))
    let streamSignal: AbortSignal | undefined
    const runtime = runtimeWithStream(async (req) => {
      streamSignal = req.signal
      await new Promise<void>((resolve) => {
        req.signal?.addEventListener('abort', () => resolve(), { once: true })
      })
      const error = new Error('Aborted')
      error.name = 'AbortError'
      throw error
    })
    const deps = makeDeps(tmpRoot, runtime)

    const result = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '停止',
    }, deps)
    stopBookBibleRevisionStream({ bookId: 'book-1', streamId: result.streamId }, deps)
    await result.done

    expect(streamSignal?.aborted).toBe(true)
    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      {
        streamId: 'stream-1',
        issueId: 'issue-1',
        section: 'roles',
        status: 'aborted',
      },
    ])
  })
})
