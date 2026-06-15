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
  executeRevisionReadTool,
  extractAnchorContext,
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

describe('bookbible revision targeted context helpers', () => {
  it('extracts anchor context at section start and end', () => {
    const startText = '锚点文本。后文第一句。后文第二句。'
    const start = extractAnchorContext(startText, 0, '锚点文本'.length, 300)
    expect(start.before).toBe('')
    expect(start.anchor).toBe('锚点文本')
    expect(start.after).toContain('后文第一句')
    expect(start.contextStart).toBe(0)

    const endText = '前文第一句。前文第二句。锚点文本'
    const anchorStart = endText.indexOf('锚点文本')
    const end = extractAnchorContext(endText, anchorStart, endText.length, 300)
    expect(end.before).toContain('前文第二句')
    expect(end.anchor).toBe('锚点文本')
    expect(end.after).toBe('')
    expect(end.contextEnd).toBe(endText.length)
  })

  it('keeps short sections whole when the context window exceeds the section', () => {
    const text = '前文。锚点文本。后文。'
    const anchorStart = text.indexOf('锚点文本')
    const anchorEnd = anchorStart + '锚点文本'.length
    const context = extractAnchorContext(text, anchorStart, anchorEnd, 300)

    expect(context.contextStart).toBe(0)
    expect(context.contextEnd).toBe(text.length)
    expect(context.before).toBe('前文。')
    expect(context.after).toBe('。后文。')
  })

  it('clips context on sentence boundaries inside the requested window', () => {
    const farBefore = '前'.repeat(80)
    const farAfter = '后'.repeat(80)
    const text = `${farBefore}。近前句。锚点文本。近后句。${farAfter}`
    const anchorStart = text.indexOf('锚点文本')
    const anchorEnd = anchorStart + '锚点文本'.length
    const context = extractAnchorContext(text, anchorStart, anchorEnd, 30)

    expect(context.before).toBe('近前句。')
    expect(context.anchor).toBe('锚点文本')
    expect(context.after).toBe('。近后句。')
  })

  it('read_full_section returns the full short section with a single anchored region', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const text = '前文。锚点文本。后文。'
    const anchorStart = text.indexOf('锚点文本')
    const anchorEnd = anchorStart + '锚点文本'.length

    const result = executeRevisionReadTool('read_full_section', {}, {
      sectionText: text,
      anchorRange: { start: anchorStart, end: anchorEnd },
    })

    expect(result).toContain('前文。')
    expect(result).toContain('锚点文本')
    expect(result).toContain('。后文。')
    expect((result.match(/<<<ANCHOR_START>>>/g) ?? [])).toHaveLength(1)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})

describe('bookbible revision stream runner', () => {
  let tmpRoot: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'bookbible-revision-stream-'))
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('streams a single issue through the reviser route and buffers the completed candidate', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    bookBibleDraftStore.write(tmpRoot, makeDraft([
      issue({
        id: 'issue-1',
        evidence: '角色旧文本',
        anchor: {
          matchQuality: 'exact',
          charStart: roles.indexOf('角色旧文本'),
          charEnd: roles.indexOf('角色旧文本') + '角色旧文本'.length,
        },
      }),
    ]))
    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    if (!draft?.revisions?.[0]) throw new Error('draft setup failed')
    bookBibleDraftStore.write(tmpRoot, {
      ...draft,
      architectOutput: content({ roles }),
      revisions: [{ ...draft.revisions[0], content: content({ roles }) }],
    })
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
      '<<<ANCHOR_START>>>',
    )
    expect(capturedRequest!.messages[1]?.content).not.toContain('Fix this issue in following text:')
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
    expect(deps.revisionCandidates.get('stream-1')?.content).toBe('开头文本。新角色。结尾文本。')

    acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      streamId: 'stream-1',
    }, deps)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.content.roles).toBe('开头文本。新角色。结尾文本。')
  })

  it('anchors roles revisions inside CONTENT when the same evidence appears in metadata', async () => {
    const evidence = '低信任，观察癖，证据洁癖，冷幽默，抗压型善意'
    const roles = [
      '---ROLE---',
      'name: 米可',
      `traits: ${evidence}`,
      '---CONTENT---',
      `核心标签：${evidence}。`,
    ].join('\n')
    const metaStart = roles.indexOf(evidence)
    bookBibleDraftStore.write(tmpRoot, makeDraft([
      issue({
        id: 'issue-1',
        evidence,
        anchor: {
          matchQuality: 'exact',
          charStart: metaStart,
          charEnd: metaStart + evidence.length,
        },
      }),
    ]))
    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    if (!draft?.revisions?.[0]) throw new Error('draft setup failed')
    bookBibleDraftStore.write(tmpRoot, {
      ...draft,
      architectOutput: content({ roles }),
      revisions: [{ ...draft.revisions[0], content: content({ roles }) }],
    })
    const capturedRequests: AgentRuntimeRequest[] = []
    const runtime = runtimeWithStream(async (req, callbacks) => {
      capturedRequests.push(req)
      callbacks.onTextDelta?.('低信任但愿意校准证据链')
      return { content: '低信任但愿意校准证据链', sessionId: 's1' }
    })
    const deps = makeDeps(tmpRoot, runtime)

    const result = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '改写正文标签',
    }, deps)
    await result.done

    const prompt = capturedRequests[0]?.messages[1]?.content ?? ''
    const anchored = prompt.match(/<<<ANCHOR_START>>>\n([\s\S]*?)\n<<<ANCHOR_END>>>/)?.[1]
    expect(anchored).toBe(evidence)
    const candidate = deps.revisionCandidates.get('stream-1')?.content ?? ''
    expect(candidate).toContain(`traits: ${evidence}`)
    expect(candidate).toContain('---ROLE---\nname: 米可')
    expect(candidate).toContain('---CONTENT---')
    expect(candidate).toContain('核心标签：低信任但愿意校准证据链。')
    expect(candidate).not.toContain(`核心标签：${evidence}。`)
  })

  it('continues length-truncated replacement text before buffering the candidate', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    bookBibleDraftStore.write(tmpRoot, makeDraft([
      issue({
        id: 'issue-1',
        evidence: '角色旧文本',
        anchor: {
          matchQuality: 'exact',
          charStart: roles.indexOf('角色旧文本'),
          charEnd: roles.indexOf('角色旧文本') + '角色旧文本'.length,
        },
      }),
    ]))
    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    if (!draft?.revisions?.[0]) throw new Error('draft setup failed')
    bookBibleDraftStore.write(tmpRoot, {
      ...draft,
      architectOutput: content({ roles }),
      revisions: [{ ...draft.revisions[0], content: content({ roles }) }],
    })
    const capturedRequests: AgentRuntimeRequest[] = []
    let calls = 0
    const runtime = runtimeWithStream(async (req, callbacks) => {
      calls += 1
      capturedRequests.push(req)
      if (calls === 1) {
        callbacks.onTextDelta?.('新')
        return { content: '新', sessionId: 's1', stopReason: 'length' }
      }
      callbacks.onTextDelta?.('角色')
      return { content: '角色', sessionId: 's2' }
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
    await result.done

    expect(capturedRequests).toHaveLength(2)
    expect(capturedRequests[1]?.messages.at(-1)?.content).toContain(
      '你的输出被截断了，请从截断处继续输出替换文本。',
    )
    expect(deps.revisionCandidates.get('stream-1')?.content).toBe('开头文本。新角色。结尾文本。')
    expect(deps.calls.filter(([channel]) => channel === 'event:bookbible-revision-delta')).toEqual([
      [
        'event:bookbible-revision-delta',
        {
          streamId: 'stream-1',
          issueId: 'issue-1',
          section: 'roles',
          delta: '新角色',
          charIndex: 0,
        },
      ],
    ])
  })

  it('continues length-truncated tool-call rounds without executing partial tool calls', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    const anchorStart = roles.indexOf('角色旧文本')
    const anchorEnd = anchorStart + '角色旧文本'.length
    bookBibleDraftStore.write(tmpRoot, makeDraft([
      issue({
        id: 'issue-1',
        evidence: '角色旧文本',
        anchor: { matchQuality: 'exact', charStart: anchorStart, charEnd: anchorEnd },
      }),
    ]))
    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    if (!draft?.revisions?.[0]) throw new Error('draft setup failed')
    bookBibleDraftStore.write(tmpRoot, {
      ...draft,
      architectOutput: content({ roles }),
      revisions: [{ ...draft.revisions[0], content: content({ roles }) }],
    })
    const capturedRequests: AgentRuntimeRequest[] = []
    let calls = 0
    const runtime = runtimeWithStream(async (req, callbacks) => {
      calls += 1
      capturedRequests.push(req)
      if (calls === 1) {
        callbacks.onTextDelta?.('我需要')
        return {
          content: '我需要',
          sessionId: 's1',
          stopReason: 'length',
          toolCalls: [{
            type: 'toolCall',
            id: 'tool-1',
            name: 'read_surrounding',
            arguments: { direction: 'both', chars: 40 },
          }],
        }
      }
      callbacks.onTextDelta?.('新角色')
      return { content: '新角色', sessionId: 's2' }
    })
    const deps = makeDeps(tmpRoot, runtime)

    const result = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await result.done

    expect(capturedRequests).toHaveLength(2)
    const continuationMessage = capturedRequests[1]?.messages.at(-1)?.content ?? ''
    expect(continuationMessage).toContain('你的输出被截断了，请从截断处继续输出替换文本。')
    expect(continuationMessage).not.toContain('[tool read_surrounding result]')
    expect(deps.revisionCandidates.get('stream-1')?.content).toBe('开头文本。新角色。结尾文本。')
  })

  it('lets the model read surrounding context before streaming the final replacement', async () => {
    const farBefore = '前'.repeat(420)
    const farAfter = '后'.repeat(420)
    const roles = `${farBefore}。近前句。角色旧文本。近后句。${farAfter}`
    const anchorStart = roles.indexOf('角色旧文本')
    const anchorEnd = anchorStart + '角色旧文本'.length
    bookBibleDraftStore.write(tmpRoot, makeDraft([
      issue({
        id: 'issue-1',
        evidence: '角色旧文本',
        anchor: { matchQuality: 'exact', charStart: anchorStart, charEnd: anchorEnd },
      }),
    ]))
    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    if (!draft?.revisions?.[0]) throw new Error('draft setup failed')
    bookBibleDraftStore.write(tmpRoot, {
      ...draft,
      architectOutput: content({ roles }),
      revisions: [{ ...draft.revisions[0], content: content({ roles }) }],
    })
    const capturedRequests: AgentRuntimeRequest[] = []
    let calls = 0
    const runtime = runtimeWithStream(async (req, callbacks) => {
      calls += 1
      capturedRequests.push(req)
      if (calls === 1) {
        callbacks.onTextDelta?.('需要更多上下文')
        return {
          content: '',
          sessionId: 's1',
          toolCalls: [{
            type: 'toolCall',
            id: 'tool-1',
            name: 'read_surrounding',
            arguments: { direction: 'both', chars: 40 },
          }],
        }
      }
      callbacks.onTextDelta?.('新角色')
      return { content: '新角色', sessionId: 's2' }
    })
    const deps = makeDeps(tmpRoot, runtime)

    const result = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await result.done

    expect(capturedRequests).toHaveLength(2)
    expect(capturedRequests[0]!.tools?.map((tool) => tool.name)).toEqual([
      'read_surrounding',
      'read_full_section',
    ])
    const initialPrompt = capturedRequests[0]!.messages[1]?.content ?? ''
    expect(initialPrompt).toContain('<<<ANCHOR_START>>>')
    expect(initialPrompt).toContain('近前句')
    expect(initialPrompt).toContain('近后句')
    expect(initialPrompt).not.toContain(farBefore)
    expect(initialPrompt).not.toContain(farAfter)
    const secondPrompt = capturedRequests[1]!.messages.at(-1)?.content ?? ''
    expect(secondPrompt).toContain('[tool read_surrounding result]')
    expect(secondPrompt).toContain('<<<ANCHOR_START>>>')
    expect(deps.calls.filter(([channel]) => channel === 'event:bookbible-revision-delta')).toEqual([
      [
        'event:bookbible-revision-delta',
        {
          streamId: 'stream-1',
          issueId: 'issue-1',
          section: 'roles',
          delta: '新角色',
          charIndex: 0,
        },
      ],
    ])
    expect(deps.revisionCandidates.get('stream-1')?.content).toBe(
      `${farBefore}。近前句。新角色。近后句。${farAfter}`,
    )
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
