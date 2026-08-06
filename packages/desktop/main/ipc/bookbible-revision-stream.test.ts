import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolCall } from '@earendil-works/pi-ai'
import {
  EventBus,
  draftRevision,
  type AgentRuntime,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
} from '@muses/writing-core'
import {
  encodeStoryFrameDocumentV2,
  parseArchitectCodexEntries,
  parseHookDocument,
  parseVolumeMapDocument,
  serializeArchitectCodexEntries,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from '@muses/writing-formats'
import { readWorkshopSection } from '../../shared/bookbible-draft-content.js'
import type { StoryFrameDocumentV2 } from '@muses/writing-contracts'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import type {
  BookBibleDraft,
  BookBibleDraftContentV1,
  BookBibleDraftContentV2,
  MarkerIssue,
  RendererEvents,
} from '../../shared/ipc-contract'
import { projectSectionRevisionChanges } from '../../shared/section-revision-diff'
import { enrichMarkerIssuesWithSemanticTargets } from './bookbible-marker-handler'
import {
  acceptBookBibleRevision,
  findActiveBookBibleRevisionSession,
  hasActiveBookBibleRevisionSessionForDraft,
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
  readonly requests: AgentRuntimeRequest[]
}

type ScriptedPayload = { readonly content?: string; readonly toolCalls?: ToolCall[] }
type ScriptedReply =
  | ScriptedPayload
  | ((req: AgentRuntimeRequest) => ScriptedPayload | Promise<ScriptedPayload>)

function validHooks(): string {
  return serializeHookDocument([{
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
  }])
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

function validStoryFrameV2(): string {
  const document: StoryFrameDocumentV2 = {
    schemaVersion: 2,
    cards: [
      {
        id: 'theme_tone',
        theme: '成长',
        tone: '冷峻',
        emotionalPromise: '破局',
        protagonistDirection: '从逃避到直面',
      },
      {
        id: 'conflict_stakes',
        coreConflict: '灭门案',
        stakes: '身家性命',
        protagonistEntryId: 'codex:character:shen',
        opponentEntryIds: ['codex:character:wang', 'codex:character:li'],
      },
      {
        id: 'stage_layers',
        frontstage: '江湖追凶',
        backstage: '朝堂夺权',
      },
      {
        id: 'ending_objective',
        finalImage: '雪落空庭',
        objective: '真相公开且主角存活',
      },
    ],
  }
  return encodeStoryFrameDocumentV2(document)
}

function v2Content(
  overrides: Partial<BookBibleDraftContentV2> = {},
): BookBibleDraftContentV2 {
  return {
    schemaVersion: 2,
    story_frame: validStoryFrameV2(),
    volume_map: validVolumeMap(),
    codex_entries: [],
    pending_hooks: validHooks(),
    ...overrides,
  }
}

function content(
  overrides: Partial<BookBibleDraftContentV1> = {},
): BookBibleDraftContentV1 {
  return {
    storyFrame: '故事线第一行\n故事线第二行',
    volumeMap: validVolumeMap(),
    roles: '开头文本。角色旧文本。结尾文本。',
    bookRules: '规则',
    pendingHooks: validHooks(),
    ...overrides,
  }
}

function issue(overrides: Partial<MarkerIssue> = {}): MarkerIssue {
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

function makeDraft(issues: MarkerIssue[], rolesText?: string): BookBibleDraft {
  const base = content(rolesText !== undefined ? { roles: rolesText } : {})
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

function seedDraft(root: string, issues: MarkerIssue[] = [issue()], rolesText?: string): void {
  bookBibleDraftStore.write(root, makeDraft(issues, rolesText))
}

function replaceCall(
  id: string,
  baselineRevision: string,
  oldText: string,
  newText: string,
  issueId = 'issue-1',
): ToolCall {
  return {
    type: 'toolCall',
    id,
    name: 'replace_range',
    arguments: {
      baselineRevision,
      oldText,
      newText,
      issueIds: [issueId],
      summary: '定点替换',
    },
  } as ToolCall
}

function insertCall(
  id: string,
  baselineRevision: string,
  anchorText: string,
  text: string,
  position: 'before' | 'after' = 'after',
): ToolCall {
  return {
    type: 'toolCall',
    id,
    name: 'insert',
    arguments: {
      baselineRevision,
      anchorText,
      position,
      text,
      issueIds: ['issue-1'],
      summary: '插入补句',
    },
  } as ToolCall
}

function finishCall(
  id: string,
  fixedIssueIds: string[] = ['issue-1'],
  summary = '完成定点修改',
): ToolCall {
  return {
    type: 'toolCall',
    id,
    name: 'finish_revision',
    arguments: { fixedIssueIds, summary },
  } as ToolCall
}

function runtimeWithScript(replies: ScriptedReply[]): {
  runtime: AgentRuntime
  requests: AgentRuntimeRequest[]
} {
  const requests: AgentRuntimeRequest[] = []
  const queue = [...replies]
  const execute = async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
    requests.push(req)
    if (req.signal?.aborted) {
      const error = new Error('Aborted')
      error.name = 'AbortError'
      throw error
    }
    const next = queue.shift()
    if (next === undefined) throw new Error('fake runtime: no scripted reply left')
    const reply = await (typeof next === 'function' ? next(req) : next)
    return {
      content: reply.content ?? '',
      sessionId: `runtime-${requests.length}`,
      ...(reply.toolCalls !== undefined ? { toolCalls: reply.toolCalls } : {}),
    }
  }
  return {
    runtime: {
      execute: vi.fn(execute),
      stream: vi.fn(execute),
    } as unknown as AgentRuntime,
    requests,
  }
}

function makeDeps(root: string, runtime: AgentRuntime, requests: AgentRuntimeRequest[] = []): TestRevisionStreamDeps {
  const calls: BroadcastCall[] = []
  return {
    bookRoot: root,
    runtime,
    bus: new EventBus(),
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
      .mockReturnValueOnce('session-1')
      .mockReturnValueOnce('session-2')
      .mockReturnValueOnce('session-3'),
    nextSaveSeq: vi.fn()
      .mockReturnValueOnce(10)
      .mockReturnValueOnce(11)
      .mockReturnValueOnce(12),
    revisionSessions: new Map(),
    activeBatches: new Map(),
    calls,
    requests,
  }
}

describe('projectSectionRevisionChanges', () => {
  it('projects insert/delete/replace hunks against the baseline', () => {
    expect(projectSectionRevisionChanges('甲乙丙', '甲新乙丙')).toEqual([
      { id: 'change-1', from: 1, to: 1, oldText: '', newText: '新' },
    ])
    expect(projectSectionRevisionChanges('甲旧乙', '甲乙')).toEqual([
      { id: 'change-1', from: 1, to: 2, oldText: '旧', newText: '' },
    ])
    expect(projectSectionRevisionChanges('开头。旧。结尾。', '开头。新。结尾。')).toEqual([
      { id: 'change-1', from: 3, to: 4, oldText: '旧', newText: '新' },
    ])
    expect(projectSectionRevisionChanges('same', 'same')).toEqual([])
  })
})

describe('bookbible native reviser coordinator', () => {
  let tmpRoot: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'bookbible-revision-stream-'))
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('rejects starting a revision stream against an inactive historical revision', () => {
    seedDraft(tmpRoot)
    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    if (!draft) throw new Error('missing seeded draft')
    const currentContent = content({ roles: '当前版本角色文本。' })
    bookBibleDraftStore.update(tmpRoot, 1, {
      architectOutput: currentContent,
      activeRevision: 2,
      revisions: [
        ...(draft.revisions ?? []),
        {
          version: 2,
          label: '修改版',
          content: currentContent,
          createdAt: '2026-06-15T00:00:00.000Z',
          source: 'manual',
        },
      ],
    })
    const { runtime } = runtimeWithScript([{ toolCalls: [finishCall('call-1')] }])

    expect(() => startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, makeDeps(tmpRoot, runtime))).toThrow('inactive revision is read-only')
  })

  it('starts a session with sessionId + baselineRevision and projects validated operations', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    const baselineRevision = draftRevision(roles)
    const { runtime, requests } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)

    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '更清晰',
    }, deps)

    expect(started.sessionId).toBe('session-1')
    expect(started.baselineRevision).toBe(baselineRevision)
    await started.done

    expect(requests[0]?.agent).toBe('reviser')
    expect(requests[0]?.route).toMatchObject({ model: 'reviser-model' })
    const system = requests[0]?.messages.find((message) => message.role === 'system')?.content ?? ''
    const user = requests[0]?.messages.find((message) => message.role === 'user')?.content ?? ''
    expect(system).toContain('文稿')
    expect(user).toContain('设定稿 · 角色')
    expect(user).toContain('## 用户补充指令')
    expect(user).toContain('更清晰')
    expect(user).not.toContain('第 0 章')

    const operations = deps.calls.filter(([channel]) => channel === 'event:bookbible-revision-operation')
    expect(operations).toHaveLength(1)
    expect(operations[0]?.[1]).toMatchObject({
      sessionId: 'session-1',
      issueId: 'issue-1',
      section: 'roles',
      opIndex: 0,
      operation: expect.objectContaining({
        operation: expect.objectContaining({
          tool: 'replace_range',
          oldText: '角色旧文本',
          newText: '角色新文本',
        }),
      }),
    })
    // Display projection is char-diff of baseline→scratch (not the full tool old/new).
    expect(operations[0]?.[1]).toMatchObject({
      changes: projectSectionRevisionChanges(roles, '开头文本。角色新文本。结尾文本。'),
    })

    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      {
        sessionId: 'session-1',
        issueId: 'issue-1',
        section: 'roles',
        baselineRevision,
        status: 'reviewing',
        reason: '完成定点修改',
      },
    ])
    expect(deps.calls.some(([channel]) => channel === 'event:bookbible-revision-delta')).toBe(false)
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()

    const accepted = await acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: 'session-1',
    }, deps)
    expect(accepted).toEqual({
      content: '开头文本。角色新文本。结尾文本。',
      rebased: false,
      saveSeq: 10,
    })
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.content.roles).toBe(
      '开头文本。角色新文本。结尾文本。',
    )
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisionStates?.[1]?.markerIssueStates?.['issue-1'])
      .toBe('accepted')
  })

  it('rejects a reviewing revision if the draft becomes final before accept', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)

    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done
    expect(deps.revisionSessions.get(started.sessionId)?.status).toBe('reviewing')
    expect(hasActiveBookBibleRevisionSessionForDraft(
      { draftIndex: 1 },
      deps,
    )).toBe(true)

    bookBibleDraftStore.update(tmpRoot, 1, {
      status: 'final',
      finalRevision: 1,
    })

    await expect(acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: started.sessionId,
    }, deps)).rejects.toThrow('BookBible draft is locked')
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
    expect(deps.revisionSessions.has(started.sessionId)).toBe(false)
    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      expect.objectContaining({
        sessionId: started.sessionId,
        status: 'conflict',
      }),
    ])
  })

  it('accepts when committedSeq exceeds nextSaveSeq candidate by allocating above floor', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    bookBibleDraftStore.update(tmpRoot, 1, { committedSeq: 100 })
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    // Candidate 10 would be stale vs committedSeq 100 without server-owned allocation.
    vi.mocked(deps.nextSaveSeq).mockReset().mockReturnValue(10)

    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    const accepted = await acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: 'session-1',
    }, deps)
    expect(accepted).toMatchObject({
      content: '开头文本。角色新文本。结尾文本。',
      rebased: false,
    })
    const sidecar = bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)
    expect(sidecar).not.toBeNull()
    expect(accepted.saveSeq).toBe(sidecar!.saveSeq)
    expect(accepted.saveSeq).toBeGreaterThan(100)
    expect(sidecar?.content.roles).toBe('开头文本。角色新文本。结尾文本。')
  })

  it('accepts when existing sidecar saveSeq exceeds candidate by allocating above floor', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    vi.mocked(deps.nextSaveSeq).mockReset().mockReturnValue(10)

    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: content({ roles }),
      dirtyFields: ['roles'],
      updatedAt: '2026-07-13T00:00:00.000Z',
      clientSessionId: 'manual',
      saveSeq: 50,
    })

    await expect(acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: 'session-1',
    }, deps)).resolves.toMatchObject({
      content: '开头文本。角色新文本。结尾文本。',
      rebased: false,
    })
    const sidecar = bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)
    expect(sidecar?.saveSeq).toBeGreaterThan(50)
  })

  it('projects insert operations and accepts via exact-anchor rebase when baseline moved', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [insertCall('call-1', baselineRevision, '角色旧文本', '【补】', 'before')] },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    const op = deps.calls.find(([channel]) => channel === 'event:bookbible-revision-operation')
    expect(op?.[1]).toMatchObject({
      sessionId: 'session-1',
      operation: expect.objectContaining({
        operation: expect.objectContaining({ tool: 'insert', newText: '【补】' }),
      }),
    })

    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: content({ roles: `前缀。${roles}` }),
      dirtyFields: ['roles'],
      updatedAt: '2026-07-13T00:00:00.000Z',
      clientSessionId: 'manual',
      saveSeq: 1,
    })

    const accepted = await acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: 'session-1',
    }, deps)
    expect(accepted.rebased).toBe(true)
    expect(accepted.content).toBe(`前缀。开头文本。【补】角色旧文本。结尾文本。`)
  })

  it('returns conflict when accept cannot uniquely rebase validated descriptors', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    // Two exact matches for the validated oldText → fail closed, no offset guess.
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: content({ roles: '角色旧文本。夹层。角色旧文本。' }),
      dirtyFields: ['roles'],
      updatedAt: '2026-07-13T00:00:00.000Z',
      clientSessionId: 'manual',
      saveSeq: 1,
    })

    await expect(acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: 'session-1',
    }, deps)).rejects.toThrow(/conflict|rebased/i)

    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      {
        sessionId: 'session-1',
        issueId: 'issue-1',
        section: 'roles',
        baselineRevision,
        status: 'conflict',
        reason: '正文已变化；无法唯一重新定位原修改',
      },
    ])
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.content.roles).toBe(
      '角色旧文本。夹层。角色旧文本。',
    )
  })

  it('records every reviser terminal, not just the declines', async () => {
    // The 2026-07-27 investigation died here: two runs, zero disk trace, no way
    // to tell afterwards what the model had done. Every terminal must leave a
    // row carrying issueId, summary, mutation count and whether text moved.
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', draftRevision(roles), '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2', ['issue-1'], '收紧了角色描写')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const events: Array<Record<string, unknown>> = []
    deps.bus.on('degradation', (event) => {
      events.push(event as unknown as Record<string, unknown>)
    })

    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    expect(events).toHaveLength(1)
    const reason = String(events[0]!['reason'])
    expect(events[0]!['source']).toBe('reviser.terminal')
    // Was silently undefined until typecheck caught it: a row that cannot say
    // which book it belongs to is not an audit trail.
    expect(events[0]!['bookId']).toBe('book-1')
    expect(events[0]!['eventId']).toContain('session-1')
    expect(reason).toContain('issue-1')
    expect(reason).toContain('reviewing')
    expect(reason).toContain('mutations=1')
    expect(reason).toContain('netChanged=true')
    expect(reason).toContain('收紧了角色描写')
  })

  it('records a decline with mutations=0 and netChanged=false', async () => {
    seedDraft(tmpRoot)
    const { runtime } = runtimeWithScript([
      { toolCalls: [finishCall('call-1', [], '此处无需修改')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const events: Array<Record<string, unknown>> = []
    deps.bus.on('degradation', (event) => {
      events.push(event as unknown as Record<string, unknown>)
    })

    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    expect(events).toHaveLength(1)
    const reason = String(events[0]!['reason'])
    expect(reason).toContain('no_change')
    expect(reason).toContain('mutations=0')
    expect(reason).toContain('netChanged=false')
    expect(reason).toContain('此处无需修改')
  })

  it('a claimed fix with no applied edit lands on no_change, not reviewing', async () => {
    // draft-14 storyframe (2026-07-27): the model claimed the issue was fixed
    // without editing. Treating that as a reviewable result is what let an
    // empty rewrite be accepted.
    seedDraft(tmpRoot)
    const { runtime } = runtimeWithScript([
      { toolCalls: [finishCall('call-1', ['issue-1'], '原文已足够，无需改动')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    const done = deps.calls.find(([channel]) => channel === 'event:bookbible-revision-done')
    expect(done?.[1]).toEqual(expect.objectContaining({
      status: 'no_change',
      reason: '原文已足够，无需改动',
    }))
  })

  it('leaves a degradation trace when the reviser declines', async () => {
    // The decline used to vanish: no edit on disk, no event, nothing to explain
    // afterwards why the run produced nothing.
    seedDraft(tmpRoot)
    const { runtime } = runtimeWithScript([
      { toolCalls: [finishCall('call-1', [], '此处无需修改：证据已成立')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const degradations: Array<{ source: string; reason: string }> = []
    deps.bus.on('degradation', (event) => {
      degradations.push({ source: event.source, reason: event.reason })
    })

    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    expect(degradations).toHaveLength(1)
    expect(degradations[0]!.source).toBe('reviser.terminal')
    expect(degradations[0]!.reason).toContain('此处无需修改：证据已成立')
    expect(degradations[0]!.reason).toContain('issue-1')
  })

  it('still reports no_change when the decline carries no reason', async () => {
    seedDraft(tmpRoot)
    const { runtime } = runtimeWithScript([
      { toolCalls: [finishCall('call-1', [], '')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    const done = deps.calls.find(([channel]) => channel === 'event:bookbible-revision-done')
    // An empty summary must not fall back to `failed`/invalid_finish — the run
    // did terminate cleanly, it just declined without saying why.
    expect(done?.[1]).toEqual(expect.objectContaining({ status: 'no_change' }))
  })

  it('normalizes finish-with-empty-fix and non-empty summary to no_change', async () => {
    seedDraft(tmpRoot)
    const { runtime } = runtimeWithScript([
      { toolCalls: [finishCall('call-1', [], '此处无需修改：证据已成立')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    expect(deps.calls.some(([channel]) => channel === 'event:bookbible-revision-operation')).toBe(false)
    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      {
        sessionId: 'session-1',
        issueId: 'issue-1',
        section: 'roles',
        baselineRevision: draftRevision(content().roles),
        status: 'no_change',
        reason: '此处无需修改：证据已成立',
      },
    ])
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)).toBeNull()
  })

  it('fails closed on invalid finish claims (changed without target / target without change)', async () => {
    const roles = content().roles
    seedDraft(tmpRoot)
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2', [], '声称没改但已改')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      {
        sessionId: 'session-1',
        issueId: 'issue-1',
        section: 'roles',
        baselineRevision,
        status: 'failed',
        reason: 'invalid_finish',
      },
    ])
  })

  it('returns the existing non-terminal session instead of starting a second one', async () => {
    seedDraft(tmpRoot, [issue(), issue({ id: 'issue-2', description: 'second issue' })])
    let releaseHang: (() => void) | undefined
    const hang = new Promise<void>((resolve) => {
      releaseHang = resolve
    })
    const { runtime } = runtimeWithScript([
      async (req) => {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            const error = new Error('Aborted')
            error.name = 'AbortError'
            reject(error)
          }
          if (req.signal?.aborted) {
            onAbort()
            return
          }
          req.signal?.addEventListener('abort', onAbort, { once: true })
          void hang.then(() => {
            req.signal?.removeEventListener('abort', onAbort)
            resolve()
          })
        })
        return { toolCalls: [finishCall('call-1', [], 'still open')] }
      },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const first = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    expect(first.sessionId).toBe('session-1')
    expect(first.issueId).toBe('issue-1')

    const second = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-2',
      prompt: '第二次应复用',
    }, deps)
    expect(second.sessionId).toBe('session-1')
    expect(second.baselineRevision).toBe(first.baselineRevision)
    expect(second.issueId).toBe('issue-1')
    expect(findActiveBookBibleRevisionSession(
      { draftIndex: 1, section: 'roles' },
      deps,
    )?.sessionId).toBe('session-1')
    expect(deps.genId).toHaveBeenCalledTimes(1)

    const otherRoot = mkdtempSync(join(tmpdir(), 'bookbible-revision-other-book-'))
    try {
      const otherBookDeps = { ...deps, bookRoot: otherRoot }
      expect(findActiveBookBibleRevisionSession(
        { draftIndex: 1, section: 'roles' },
        otherBookDeps,
      )).toBeNull()
      expect(() => stopBookBibleRevisionStream(
        { bookId: 'book-2', sessionId: 'session-1' },
        otherBookDeps,
      )).toThrow('Revision session book mismatch')
    } finally {
      rmSync(otherRoot, { recursive: true, force: true })
    }

    stopBookBibleRevisionStream({ bookId: 'book-1', sessionId: 'session-1' }, deps)
    releaseHang?.()
    await first.done
    await second.done
  })

  it('does not reuse a section session whose owner vanished from the refreshed marker run', async () => {
    seedDraft(tmpRoot, [issue(), issue({ id: 'issue-2', description: 'second issue' })])
    const roles = content().roles
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2')] },
      { toolCalls: [finishCall('call-3', [], '无需修改')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const first = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await first.done

    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    if (!draft?.revisions) throw new Error('missing seeded revisions')
    bookBibleDraftStore.update(tmpRoot, 1, {
      revisions: draft.revisions.map((revision) => revision.version === 1
        ? revision.markerResult
          ? {
            ...revision,
            markerResult: {
              ...revision.markerResult,
              runId: 'marker-2',
              issues: [issue({ id: 'issue-2' })],
            },
          }
          : revision
        : revision),
    })

    const second = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-2',
      prompt: '',
    }, deps)
    expect(second.sessionId).toBe('session-2')
    expect(second.issueId).toBe('issue-2')
    await second.done
  })

  it('removes an aborted running session from active lookup before retry starts', async () => {
    seedDraft(tmpRoot)
    const { runtime } = runtimeWithScript([
      async (req) => {
        await new Promise<void>((_resolve, reject) => {
          const abort = () => {
            const error = new Error('Aborted')
            error.name = 'AbortError'
            reject(error)
          }
          if (req.signal?.aborted) abort()
          else req.signal?.addEventListener('abort', abort, { once: true })
        })
        return { toolCalls: [finishCall('call-1')] }
      },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)

    stopBookBibleRevisionStream({ bookId: 'book-1', sessionId: started.sessionId }, deps)

    expect(findActiveBookBibleRevisionSession(
      { draftIndex: 1, section: 'roles' },
      deps,
    )).toBeNull()
    await started.done
  })

  it('aborts a terminal session controller before removing it', async () => {
    seedDraft(tmpRoot)
    const { runtime } = runtimeWithScript([
      async (req) => {
        await new Promise<void>((_resolve, reject) => {
          const abort = () => {
            const error = new Error('Aborted')
            error.name = 'AbortError'
            reject(error)
          }
          if (req.signal?.aborted) abort()
          else req.signal?.addEventListener('abort', abort, { once: true })
        })
        return { toolCalls: [finishCall('call-1')] }
      },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    const session = deps.revisionSessions.get(started.sessionId)
    if (!session) throw new Error('missing revision session')
    session.status = 'conflict'

    stopBookBibleRevisionStream({
      bookId: 'book-1',
      sessionId: started.sessionId,
    }, deps)

    expect(session.controller.signal.aborted).toBe(true)
    expect(deps.revisionSessions.has(started.sessionId)).toBe(false)
    await started.done
  })

  it('conflicts and removes a reviewing session when the active revision advances', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done

    const draft = bookBibleDraftStore.read(tmpRoot, 1)
    if (!draft) throw new Error('missing seeded draft')
    const currentContent = content({ roles: '第二版角色文本。' })
    bookBibleDraftStore.update(tmpRoot, 1, {
      architectOutput: currentContent,
      activeRevision: 2,
      revisions: [
        ...(draft.revisions ?? []),
        {
          version: 2,
          label: '外部修改',
          content: currentContent,
          createdAt: '2026-06-15T00:00:00.000Z',
          source: 'manual',
        },
      ],
    })

    await expect(acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: started.sessionId,
    }, deps)).rejects.toThrow('active revision changed')
    expect(deps.revisionSessions.has(started.sessionId)).toBe(false)
    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      expect.objectContaining({
        sessionId: started.sessionId,
        status: 'conflict',
      }),
    ])
  })

  it('aborts a running session and broadcasts aborted', async () => {
    seedDraft(tmpRoot)
    let sawAbort = false
    let signalRuntimeEntered: (() => void) | undefined
    const runtimeEntered = new Promise<void>((resolve) => {
      signalRuntimeEntered = resolve
    })
    const { runtime } = runtimeWithScript([
      async (req) => {
        signalRuntimeEntered?.()
        await new Promise<void>((resolve, reject) => {
          req.signal?.addEventListener('abort', () => {
            sawAbort = true
            const error = new Error('Aborted')
            error.name = 'AbortError'
            reject(error)
          }, { once: true })
        })
        return {}
      },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '停止',
    }, deps)

    // The coordinator intentionally defers native invocation until after the
    // IPC start response can carry session identity to the renderer. Wait for
    // that invocation before asserting propagation to the runtime signal.
    await runtimeEntered
    stopBookBibleRevisionStream({ bookId: 'book-1', sessionId: started.sessionId }, deps)
    await started.done

    expect(sawAbort).toBe(true)
    expect(deps.calls).toContainEqual([
      'event:bookbible-revision-done',
      {
        sessionId: 'session-1',
        issueId: 'issue-1',
        section: 'roles',
        baselineRevision: started.baselineRevision,
        status: 'aborted',
        reason: '改写已取消',
      },
    ])
  })

  it('fails closed for batch revision until a native batch host exists', () => {
    seedDraft(tmpRoot)
    const { runtime } = runtimeWithScript([])
    const deps = makeDeps(tmpRoot, runtime)
    expect(() => startBookBibleBatchRevision({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      issueIds: ['issue-1', 'issue-2'],
    }, deps)).toThrow(/批量修改/)
  })

  it('exposes only semantic tools for Hook and rejects unanchored Hook issues before tools', async () => {
    const hooks = validHooks()
    const hookIssue = issue({
      id: 'issue-hook',
      section: 'pendingHooks',
      evidence: '父亲名字旁的红点',
      description: '无唯一映射',
      semanticTargetAvailable: false,
    })
    const base = content({ pendingHooks: hooks })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [hookIssue],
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

    // Read-side filter strips non-actionable Hook issues from the draft.
    expect(
      bookBibleDraftStore.read(tmpRoot, 1)?.revisions?.[0]?.markerResult?.issues,
    ).toEqual([])

    const { runtime, requests } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', draftRevision(hooks), '父亲名字旁的红点', 'x', 'issue-hook')] },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    expect(() => startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'pendingHooks',
      issueId: 'issue-hook',
      prompt: '',
    }, deps)).toThrow(/Marker issue issue-hook not found/)
    expect(requests).toHaveLength(0)
  })

  it('accepts AI revise after enriching a structural Volume Map marker past empty knownMap', async () => {
    const volumeMap = validVolumeMap()
    const volumeParsed = parseVolumeMapDocument(volumeMap)
    const theme = volumeParsed.sourceMap.entries.find(
      (entry) => (
        entry.target.section === 'volume_map'
        && 'field' in entry.target
        && entry.target.field === 'theme'
      ),
    )!
    const rawIssue = issue({
      id: 'mk-volume-theme',
      section: 'volumeMap',
      dimension: '结构',
      evidence: '主题',
      description: '主题偏虚',
      suggestion: '补冲突',
      anchor: {
        matchQuality: 'exact',
        charStart: theme.range.from,
        charEnd: theme.range.to,
      },
    })
    const liveHash = stableContentHash(volumeMap)
    const hooks = validHooks()
    const base = content({ volumeMap })
    const [enrichedIssue] = enrichMarkerIssuesWithSemanticTargets([rawIssue], {
      version: 1,
      label: '初稿',
      content: base,
      createdAt: '2026-06-14T00:00:00.000Z',
      source: 'architect',
      formatReport: {
        status: 'valid',
        pendingHooks: {
          status: 'valid',
          section: 'pending_hooks',
          diagnostics: [],
          sourceMap: { contentHash: stableContentHash(hooks), entries: [] },
          operations: [],
          beforeHash: stableContentHash(hooks),
          afterHash: stableContentHash(hooks),
          document: [],
          canonical: hooks,
        },
        volumeMap: {
          status: 'valid',
          section: 'volume_map',
          diagnostics: [],
          // Matching hash + empty entries — the production fail path before the fix.
          sourceMap: { contentHash: liveHash, entries: [] },
          operations: [],
          beforeHash: liveHash,
          afterHash: liveHash,
          document: volumeParsed.document,
          canonical: volumeMap,
        },
      },
    })
    expect(enrichedIssue).toMatchObject({
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'theme',
      },
      semanticSourceHash: liveHash,
    })

    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [enrichedIssue!],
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

    const { runtime, requests } = runtimeWithScript([
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-1',
          name: 'write_field',
          arguments: {
            baselineRevision: draftRevision(volumeMap),
            contentHash: liveHash,
            target: enrichedIssue!.semanticTarget,
            value: '更硬的主题',
            issueIds: ['mk-volume-theme'],
            summary: '改主题',
          },
        } as ToolCall],
      },
      {
        toolCalls: [finishCall('call-2', ['mk-volume-theme'], '完成卷纲定点修改')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'volumeMap',
      issueId: 'mk-volume-theme',
      prompt: '',
    }, deps)
    await started.done

    expect(requests.length).toBeGreaterThan(0)
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({
        status: 'reviewing',
        section: 'volumeMap',
        issueId: 'mk-volume-theme',
      }),
    ]))
  })

  it('rejects Volume Map markers without a unique semantic target before tools', async () => {
    const volumeMap = validVolumeMap()
    const volumeIssue = issue({
      id: 'mk-volume-none',
      section: 'volumeMap',
      evidence: '不存在的卷纲证据',
      description: '无唯一映射',
      semanticTargetAvailable: false,
      anchor: { matchQuality: 'none' },
    })
    const base = content({ volumeMap })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [volumeIssue],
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

    expect(
      bookBibleDraftStore.read(tmpRoot, 1)?.revisions?.[0]?.markerResult?.issues,
    ).toEqual([])

    const { runtime, requests } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', draftRevision(volumeMap), '主题', 'x', 'mk-volume-none')] },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    expect(() => startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'volumeMap',
      issueId: 'mk-volume-none',
      prompt: '',
    }, deps)).toThrow(/Marker issue mk-volume-none not found/)
    expect(requests).toHaveLength(0)
  })

  it('fails closed for V2 Story Frame without semantic provenance (no range fallback)', async () => {
    const base = v2Content()
    const storyIssue = issue({
      id: 'issue-story-v2-legacy',
      section: 'storyFrame',
      evidence: '成长',
      description: 'legacy V2 Story issue 缺少语义溯源',
      // Deliberately omit semanticTargetAvailable, semanticTarget and source hash.
    })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [storyIssue],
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

    const { runtime, requests } = runtimeWithScript([
      // A range-capable path could apply this; V2 Story must reject before runtime.
      {
        toolCalls: [replaceCall(
          'call-1',
          draftRevision(base.story_frame),
          '成长',
          '复仇',
          storyIssue.id,
        )],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'storyFrame',
      issueId: storyIssue.id,
      prompt: '',
    }, deps)
    await started.done

    expect(requests).toHaveLength(0)
    const done = deps.calls.find(([channel]) => channel === 'event:bookbible-revision-done')
    expect(done?.[1]).toMatchObject({
      issueId: storyIssue.id,
      section: 'storyFrame',
      status: 'conflict',
    })
    expect(String((done?.[1] as { reason?: string })?.reason ?? '')).toMatch(/位置不可用/)
  })

  it('uses semantic tools for Hook with valid target+sourceHash; remints on stale hash when evidence stays unique', async () => {
    const hooks = validHooks()
    const hash = stableContentHash(hooks)
    const hookIssue = issue({
      id: 'issue-hook',
      section: 'pendingHooks',
      evidence: '伏笔描述',
      description: '改描述',
      suggestion: '改',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'description',
      },
      semanticSourceHash: hash,
      anchor: { matchQuality: 'exact', charStart: 194, charEnd: 202 },
    })
    const base = content({ pendingHooks: hooks })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [hookIssue],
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

    const { runtime, requests } = runtimeWithScript([
      (req) => {
        // assert semantic tools only
        const tools = req.tools ?? []
        const names = tools.map((tool) => tool.name)
        expect(names).toEqual(expect.arrayContaining([
          'write_field',
          'insert_list_item',
          'delete_list_item',
          'finish_revision',
        ]))
        expect(names).not.toContain('replace_range')
        expect(names).not.toContain('insert')
        expect(names).not.toContain('delete')
        return {
          toolCalls: [{
            type: 'toolCall',
            id: 'call-write',
            name: 'write_field',
            arguments: {
              baselineRevision: draftRevision(hooks),
              contentHash: hash,
              target: hookIssue.semanticTarget,
              value: '改写后的伏笔',
              issueIds: ['issue-hook'],
              summary: '改描述',
            },
          } as ToolCall],
        }
      },
      {
        toolCalls: [finishCall('call-finish', ['issue-hook'], '完成')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'pendingHooks',
      issueId: 'issue-hook',
      prompt: '',
    }, deps)
    await started.done

    const system = requests[0]?.messages.find((message) => message.role === 'system')?.content ?? ''
    expect(system).toContain('write_field')
    expect(system).not.toContain('replace_range（替换）')
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({ status: 'reviewing', section: 'pendingHooks' }),
    ]))

    // Stale hash + same live text → live re-anchor remints and still authorizes.
    const staleIssue = {
      ...hookIssue,
      id: 'issue-stale',
      semanticSourceHash: 'fnv1a64:deadbeefdeadbeef',
    }
    bookBibleDraftStore.write(tmpRoot, {
      ...bookBibleDraftStore.read(tmpRoot, 1)!,
      revisions: [{
        ...bookBibleDraftStore.read(tmpRoot, 1)!.revisions![0]!,
        markerResult: {
          ...bookBibleDraftStore.read(tmpRoot, 1)!.revisions![0]!.markerResult!,
          issues: [staleIssue],
        },
      }],
    })
    const { runtime: runtime2, requests: req2 } = runtimeWithScript([
      { toolCalls: [finishCall('x', [], '此处无需修改：证据已成立')] },
    ])
    const deps2 = makeDeps(tmpRoot, runtime2, req2)
    const started2 = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'pendingHooks',
      issueId: 'issue-stale',
      prompt: '',
    }, {
      ...deps2,
      genId: vi.fn().mockReturnValue('session-stale'),
    })
    await started2.done
    expect(req2.length).toBeGreaterThan(0)
    expect(deps2.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({ status: 'no_change', section: 'pendingHooks' }),
    ]))
  })

  it('roles section still exposes range tools', async () => {
    seedDraft(tmpRoot, [issue()], content().roles)
    const roles = content().roles
    const baselineRevision = draftRevision(roles)
    const { runtime, requests } = runtimeWithScript([
      (req) => {
        const names = (req.tools ?? []).map((tool) => tool.name)
        expect(names).toEqual(expect.arrayContaining([
          'replace_range',
          'insert',
          'delete',
          'finish_revision',
        ]))
        expect(names).not.toContain('write_field')
        return {
          toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')],
        }
      },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)
    await started.done
    expect(requests.length).toBeGreaterThan(0)
  })

  it('fails closed for legacy Hook issues without semanticSourceHash (no silent remap)', async () => {
    const hooks = validHooks()
    const desc = parseHookDocument(hooks).sourceMap.entries.find(
      (entry) => entry.target.section === 'pending_hooks' && entry.target.field === 'description',
    )!
    const legacyIssue = issue({
      id: 'issue-legacy',
      section: 'pendingHooks',
      evidence: '父亲名字旁的红点',
      description: 'legacy 无 provenance',
      // has target + exact span but no semanticSourceHash — still fail closed
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'description',
      },
      anchor: {
        matchQuality: 'exact',
        charStart: desc.range.from,
        charEnd: desc.range.to,
      },
      // semanticSourceHash intentionally omitted
    })
    const base = content({ pendingHooks: hooks })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [legacyIssue],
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

    const { runtime, requests } = runtimeWithScript([
      { toolCalls: [finishCall('x')] },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'pendingHooks',
      issueId: 'issue-legacy',
      prompt: '',
    }, deps)
    await started.done

    expect(requests).toHaveLength(0)
    const done = deps.calls.find(([channel]) => channel === 'event:bookbible-revision-done')
    expect(done?.[1]).toMatchObject({ status: 'conflict' })
    expect(String((done?.[1] as { reason?: string })?.reason ?? '')).toMatch(
      /semanticSourceHash|溯源|位置不可用/,
    )
  })

  it('reanchors persisted KR target against changed working sidecar before authorizing tools', async () => {
    const original = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['独有证据句', '另一条'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    const shifted = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['插入在前', '独有证据句', '另一条'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    const volIssue = issue({
      id: 'issue-kr',
      section: 'volumeMap',
      evidence: '独有证据句',
      description: '改 KR',
      suggestion: '改',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 0,
      },
      semanticSourceHash: stableContentHash(original),
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
    })
    const base = content({ volumeMap: original })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [volIssue],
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
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: content({ volumeMap: shifted }),
      dirtyFields: ['volumeMap'],
      updatedAt: '2026-07-17T00:00:00.000Z',
      clientSessionId: 'after-accept-a',
      saveSeq: 3,
    })

    const shiftedTarget = {
      section: 'volume_map' as const,
      volumeId: 'V001',
      list: 'keyResults' as const,
      index: 1,
    }
    const { runtime, requests } = runtimeWithScript([
      (req) => {
        const names = (req.tools ?? []).map((tool) => tool.name)
        expect(names).toContain('write_field')
        expect(names).not.toContain('replace_range')
        return {
          toolCalls: [{
            type: 'toolCall',
            id: 'call-write-kr',
            name: 'write_field',
            arguments: {
              // Must use live shifted text — old index:0 would be unauthorized.
              baselineRevision: draftRevision(shifted),
              contentHash: stableContentHash(shifted),
              target: shiftedTarget,
              value: '独有证据句-改写',
              issueIds: ['issue-kr'],
              summary: '重锚后改 KR',
            },
          } as ToolCall],
        }
      },
      {
        toolCalls: [finishCall('call-finish-kr', ['issue-kr'], '完成')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'volumeMap',
      issueId: 'issue-kr',
      prompt: '',
    }, deps)
    await started.done

    expect(requests.length).toBeGreaterThan(0)
    const userPrompt = String(
      requests[0]?.messages.find((message) => message.role === 'user')?.content ?? '',
    )
    // Live re-anchor must authorize index:1 (persisted marker still says index:0).
    expect(userPrompt).toContain(
      'issue.semanticTarget={"section":"volume_map","volumeId":"V001","list":"keyResults","index":1}',
    )
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-operation',
      expect.objectContaining({
        issueId: 'issue-kr',
        section: 'volumeMap',
      }),
    ]))
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({ status: 'reviewing', section: 'volumeMap' }),
    ]))
  })

  it('starts tool loop for unchanged KR sibling with non-exact evidence after sidecar rewrite', async () => {
    const original = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['甲关键结果', '乙关键结果'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    // Sibling KR unchanged; another KR was write_field'd in the working sidecar.
    const drifted = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['甲关键结果-改写', '乙关键结果'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    const siblingTarget = {
      section: 'volume_map' as const,
      volumeId: 'V001',
      list: 'keyResults' as const,
      index: 1,
    }
    const volIssue = issue({
      id: 'issue-kr-sibling',
      section: 'volumeMap',
      evidence: '乙的模糊非exact证据',
      description: '改 sibling KR',
      suggestion: '改',
      semanticTargetAvailable: true,
      semanticTarget: siblingTarget,
      semanticSourceHash: stableContentHash(original),
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
    })
    const base = content({ volumeMap: original })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [volIssue],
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
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: content({ volumeMap: drifted }),
      dirtyFields: ['volumeMap'],
      updatedAt: '2026-07-17T00:00:00.000Z',
      clientSessionId: 'after-accept-b',
      saveSeq: 5,
    })

    const { runtime, requests } = runtimeWithScript([
      (req) => {
        const names = (req.tools ?? []).map((tool) => tool.name)
        expect(names).toContain('write_field')
        expect(names).not.toContain('replace_range')
        return {
          toolCalls: [{
            type: 'toolCall',
            id: 'call-write-sibling',
            name: 'write_field',
            arguments: {
              baselineRevision: draftRevision(drifted),
              contentHash: stableContentHash(drifted),
              target: siblingTarget,
              value: '乙关键结果-再改',
              issueIds: ['issue-kr-sibling'],
              summary: 'sibling remint 后改写',
            },
          } as ToolCall],
        }
      },
      {
        toolCalls: [finishCall('call-finish-sibling', ['issue-kr-sibling'], '完成')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'volumeMap',
      issueId: 'issue-kr-sibling',
      prompt: '',
    }, deps)
    await started.done

    expect(requests.length).toBeGreaterThan(0)
    const userPrompt = String(
      requests[0]?.messages.find((message) => message.role === 'user')?.content ?? '',
    )
    expect(userPrompt).toContain(
      'issue.semanticTarget={"section":"volume_map","volumeId":"V001","list":"keyResults","index":1}',
    )
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-operation',
      expect.objectContaining({
        issueId: 'issue-kr-sibling',
        section: 'volumeMap',
      }),
    ]))
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({ status: 'reviewing', section: 'volumeMap' }),
    ]))
  })

  it('conflicts when working sidecar deletes the target KR (no tool loop)', async () => {
    const original = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['独有证据句', '另一条'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    // Length change / delete target — must fail closed (not an in-place rewrite).
    const gone = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['另一条'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    const volIssue = issue({
      id: 'issue-kr-gone',
      section: 'volumeMap',
      evidence: '独有证据句',
      description: '改 KR',
      suggestion: '改',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 0,
      },
      semanticSourceHash: stableContentHash(original),
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
    })
    const base = content({ volumeMap: original })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [volIssue],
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
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: content({ volumeMap: gone }),
      dirtyFields: ['volumeMap'],
      updatedAt: '2026-07-17T00:00:00.000Z',
      clientSessionId: 'after-accept-a',
      saveSeq: 4,
    })

    const { runtime, requests } = runtimeWithScript([
      { toolCalls: [finishCall('x')] },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'volumeMap',
      issueId: 'issue-kr-gone',
      prompt: '',
    }, deps)
    await started.done

    expect(requests).toHaveLength(0)
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({ status: 'conflict' }),
    ]))
  })

  it('recovers after unauthorized semantic target then finishes reviewing', async () => {
    const hooks = validHooks()
    const hash = stableContentHash(hooks)
    const desc = parseHookDocument(hooks).sourceMap.entries.find(
      (entry) => entry.target.section === 'pending_hooks' && entry.target.field === 'description',
    )!
    const authorized = {
      section: 'pending_hooks' as const,
      recordId: 'H001',
      field: 'description' as const,
    }
    const hookIssue = issue({
      id: 'issue-auth',
      section: 'pendingHooks',
      evidence: '父亲名字旁的红点',
      description: '改描述',
      semanticTargetAvailable: true,
      semanticTarget: authorized,
      semanticSourceHash: hash,
      anchor: {
        matchQuality: 'exact',
        charStart: desc.range.from,
        charEnd: desc.range.to,
      },
    })
    const base = content({ pendingHooks: hooks })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [hookIssue],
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

    const baselineRevision = draftRevision(hooks)
    const { runtime, requests } = runtimeWithScript([
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-sneak',
          name: 'write_field',
          arguments: {
            baselineRevision,
            contentHash: hash,
            target: { section: 'pending_hooks', recordId: 'H001', field: 'notes' },
            value: 'sneak',
            issueIds: ['issue-auth'],
            summary: 'wrong field',
          },
        } as ToolCall],
      },
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-ok',
          name: 'write_field',
          arguments: {
            baselineRevision,
            contentHash: hash,
            target: authorized,
            value: '改写后的伏笔',
            issueIds: ['issue-auth'],
            summary: 'exact target',
          },
        } as ToolCall],
      },
      {
        toolCalls: [finishCall('call-finish-auth', ['issue-auth'], '完成')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'pendingHooks',
      issueId: 'issue-auth',
      prompt: '',
    }, deps)
    await started.done

    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-operation',
      expect.objectContaining({
        issueId: 'issue-auth',
        section: 'pendingHooks',
      }),
    ]))
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({ status: 'reviewing', section: 'pendingHooks' }),
    ]))
    const done = deps.calls.find(([channel]) => channel === 'event:bookbible-revision-done')
    expect(done?.[1]).not.toMatchObject({ status: 'conflict' })
    expect(done?.[1]).not.toMatchObject({ status: 'aborted' })
  })

  it('recovers after invalid Hook value with the unchanged CAS baseline', async () => {
    const hooks = validHooks()
    const hash = stableContentHash(hooks)
    const statusEntry = parseHookDocument(hooks).sourceMap.entries.find(
      (entry) => entry.target.section === 'pending_hooks' && entry.target.field === 'status',
    )!
    const target = {
      section: 'pending_hooks' as const,
      recordId: 'H001',
      field: 'status' as const,
    }
    const hookIssue = issue({
      id: 'issue-hook-status',
      section: 'pendingHooks',
      evidence: 'planted',
      description: '更新状态',
      semanticTargetAvailable: true,
      semanticTarget: target,
      semanticSourceHash: hash,
      anchor: {
        matchQuality: 'exact',
        charStart: statusEntry.range.from,
        charEnd: statusEntry.range.to,
      },
    })
    seedDraft(tmpRoot, [hookIssue])

    const baselineRevision = draftRevision(hooks)
    const { runtime, requests } = runtimeWithScript([
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-invalid-status',
          name: 'write_field',
          arguments: {
            baselineRevision,
            contentHash: hash,
            target,
            value: 'invalid-status',
            issueIds: ['issue-hook-status'],
            summary: 'invalid status',
          },
        } as ToolCall],
      },
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-corrected-status',
          name: 'write_field',
          arguments: {
            baselineRevision,
            contentHash: hash,
            target,
            value: 'progressing',
            issueIds: ['issue-hook-status'],
            summary: 'corrected status',
          },
        } as ToolCall],
      },
      {
        toolCalls: [finishCall('call-finish-status', ['issue-hook-status'], '完成')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'pendingHooks',
      issueId: 'issue-hook-status',
      prompt: '',
    }, deps)
    await started.done

    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({
        status: 'reviewing',
        section: 'pendingHooks',
        issueId: 'issue-hook-status',
      }),
    ]))
    expect(requests).toHaveLength(3)
    expect(deps.calls.filter(([channel]) => (
      channel === 'event:bookbible-revision-operation'
    ))).toHaveLength(1)
    const session = deps.revisionSessions.get(started.sessionId)
    expect(session?.scratch.applied).toHaveLength(1)
    expect(parseHookDocument(session?.scratch.text ?? '').document[0]?.status).toBe('progressing')
  })

  it('reviews volumeMap keyResults write_field in place (list-item target, not conflict)', async () => {
    const volumeMap = validVolumeMap()
    const hash = stableContentHash(volumeMap)
    const krTarget = {
      section: 'volume_map' as const,
      volumeId: 'V001',
      list: 'keyResults' as const,
      index: 0,
    }
    const krIssue = issue({
      id: 'mk-b8a813591fcb',
      section: 'volumeMap',
      dimension: '目标',
      evidence: '结果一',
      description: '改写 KR',
      suggestion: '改',
      semanticTargetAvailable: true,
      semanticTarget: krTarget,
      semanticSourceHash: hash,
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
    })
    const base = content({ volumeMap })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [krIssue],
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

    const { runtime, requests } = runtimeWithScript([
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-kr-write',
          name: 'write_field',
          arguments: {
            baselineRevision: draftRevision(volumeMap),
            contentHash: hash,
            target: krTarget,
            value: '结果一改写',
            issueIds: ['mk-b8a813591fcb'],
            summary: '原地改 KR',
          },
        } as ToolCall],
      },
      {
        toolCalls: [finishCall('call-finish-kr', ['mk-b8a813591fcb'], '完成')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'volumeMap',
      issueId: 'mk-b8a813591fcb',
      prompt: '',
    }, deps)
    await started.done

    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-operation',
      expect.objectContaining({
        issueId: 'mk-b8a813591fcb',
        section: 'volumeMap',
      }),
    ]))
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({ status: 'reviewing', section: 'volumeMap' }),
    ]))
    expect(deps.calls.find(([channel]) => channel === 'event:bookbible-revision-done')?.[1])
      .not.toMatchObject({ status: 'conflict' })
  })

  it('accept rebases semantic write_field via semantic executor when baseline drifted safely', async () => {
    const original = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['独有证据句'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    const volIssue = issue({
      id: 'issue-kr-rebase',
      section: 'volumeMap',
      evidence: '独有证据句',
      description: '改 KR',
      suggestion: '改',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 0,
      },
      semanticSourceHash: stableContentHash(original),
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
    })
    const base = content({ volumeMap: original })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [volIssue],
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

    const { runtime } = runtimeWithScript([
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-write-kr-rebase',
          name: 'write_field',
          arguments: {
            baselineRevision: draftRevision(original),
            contentHash: stableContentHash(original),
            target: volIssue.semanticTarget,
            value: '独有证据句-改写',
            issueIds: ['issue-kr-rebase'],
            summary: '改 KR',
          },
        } as ToolCall],
      },
      {
        toolCalls: [finishCall('call-finish-kr-rebase', ['issue-kr-rebase'], '完成')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'volumeMap',
      issueId: 'issue-kr-rebase',
      prompt: '',
    }, deps)
    await started.done

    // Safe drift: unrelated volume field changed in working sidecar after session.
    const drifted = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题-侧车漂移',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['独有证据句'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: content({ volumeMap: drifted }),
      dirtyFields: ['volumeMap'],
      updatedAt: '2026-07-17T00:00:00.000Z',
      clientSessionId: 'manual-drift',
      saveSeq: 2,
    })

    const accepted = await acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: 'session-1',
    }, deps)

    expect(accepted.rebased).toBe(true)
    const expected = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题-侧车漂移',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['独有证据句-改写'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    expect(accepted.content).toBe(expected)
    const sidecar = bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)
    expect(sidecar?.content.volumeMap).toBe(expected)
    expect(sidecar?.acceptedIssueIds).toEqual(['issue-kr-rebase'])
    expect(bookBibleDraftStore.read(tmpRoot, 1)?.revisionStates?.[1]?.markerIssueStates?.['issue-kr-rebase'])
      .toBe('accepted')
  })

  it('fails closed instead of replaying an absolute insert index after list topology drifts', async () => {
    const original = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['目标 KR'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    const volIssue = issue({
      id: 'issue-insert-rebase',
      section: 'volumeMap',
      evidence: '目标 KR',
      description: '补充相邻 KR',
      suggestion: '补充',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 0,
      },
      semanticSourceHash: stableContentHash(original),
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
    })
    const base = content({ volumeMap: original })
    bookBibleDraftStore.write(tmpRoot, {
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
          issues: [volIssue],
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
    const { runtime } = runtimeWithScript([
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-insert-rebase',
          name: 'insert_list_item',
          arguments: {
            baselineRevision: draftRevision(original),
            contentHash: stableContentHash(original),
            list: { section: 'volume_map', volumeId: 'V001', list: 'keyResults' },
            index: 1,
            value: 'AI 新增 KR',
            issueIds: ['issue-insert-rebase'],
            summary: '补充 KR',
          },
        } as ToolCall],
      },
      { toolCalls: [finishCall('call-finish-insert-rebase', ['issue-insert-rebase'], '完成')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'volumeMap',
      issueId: 'issue-insert-rebase',
      prompt: '',
    }, deps)
    await started.done

    const drifted = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['外部新增 KR', '目标 KR'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    bookBibleDraftStore.writeWorkingSidecar(tmpRoot, 1, {
      baseRevision: 1,
      content: content({ volumeMap: drifted }),
      dirtyFields: ['volumeMap'],
      updatedAt: '2026-07-17T00:00:00.000Z',
      clientSessionId: 'manual-drift',
      saveSeq: 2,
    })

    await expect(acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: 'session-1',
    }, deps)).rejects.toThrow('Revision conflict')
    expect(bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)?.content.volumeMap).toBe(drifted)
  })

  it('returns full session snapshot on start (running) and reuse (reviewing)', async () => {
    const roles = '开头文本。角色旧文本。结尾文本。'
    seedDraft(tmpRoot, [issue()], roles)
    const baselineRevision = draftRevision(roles)
    const { runtime } = runtimeWithScript([
      { toolCalls: [replaceCall('call-1', baselineRevision, '角色旧文本', '角色新文本')] },
      { toolCalls: [finishCall('call-2')] },
    ])
    const deps = makeDeps(tmpRoot, runtime)

    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-1',
      prompt: '',
    }, deps)

    expect(started).toMatchObject({
      sessionId: 'session-1',
      baselineRevision,
      issueId: 'issue-1',
      status: 'running',
      candidate: roles,
      changes: [],
      lastOpIndex: -1,
    })

    await started.done

    const reused = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'issue-other',
      prompt: '应复用 reviewing 快照',
    }, deps)

    expect(reused.sessionId).toBe('session-1')
    expect(reused.issueId).toBe('issue-1')
    expect(reused.status).toBe('reviewing')
    expect(reused.candidate).toBe('开头文本。角色新文本。结尾文本。')
    expect(reused.changes).toEqual(
      projectSectionRevisionChanges(roles, '开头文本。角色新文本。结尾文本。'),
    )
    expect(reused.lastOpIndex).toBe(0)
    expect(reused.done).toBeInstanceOf(Promise)
    await reused.done
  })

  it('V2 codexEntries e2e: exact native JSON target write_field → reviewing → accept only that character field', async () => {
    const codexJson = serializeArchitectCodexEntries([
      {
        id: 'codex:character:shen',
        kind: 'character',
        name: '沈砚',
        data: {
          role: 'protagonist',
          behavioralConstraints: ['不与王长老正面冲突'],
          knownInfo: [],
          unknownInfo: [],
          currentLocation: '山门',
        },
      },
      {
        id: 'codex:glossary:lingmai',
        kind: 'glossary',
        name: '灵脉',
        data: { fields: { definition: '天地灵气运行的通道' } },
      },
    ])
    const base = v2Content({ codex_entries: parseArchitectCodexEntries(codexJson).document })
    const sectionText = readWorkshopSection(base, 'codexEntries')
    const liveHash = stableContentHash(sectionText)
    const map = parseArchitectCodexEntries(sectionText).sourceMap
    const nameEntry = map.entries.find((row) => (
      row.target.section === 'codex_entries'
      && row.target.kind === 'character'
      && row.target.field === 'name'
    ))!
    const codexIssue: MarkerIssue = {
      id: 'mk-codex-name',
      dimension: '角色',
      severity: 'warn',
      section: 'codexEntries',
      evidence: '沈砚',
      description: '角色名可强化',
      suggestion: '加称号',
      anchor: {
        matchQuality: 'exact',
        charStart: nameEntry.range.from,
        charEnd: nameEntry.range.to,
      },
      semanticTargetAvailable: true,
      semanticTarget: nameEntry.target,
      semanticSourceHash: liveHash,
    }

    bookBibleDraftStore.write(tmpRoot, {
      index: 1,
      architectOutput: base,
      auditReport: null,
      status: 'pending',
      createdAt: '2026-06-14T00:00:00.000Z',
      revisions: [{
        version: 1,
        label: 'V2',
        content: base,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
        markerResult: {
          issues: [codexIssue],
          runId: 'marker-codex',
          generatedAt: '2026-06-14T00:00:00.000Z',
          model: 'marker',
          provider: 'test',
          promptRef: 'marker',
          markerStatus: 'complete',
        },
      }],
      activeRevision: 1,
    })

    const { runtime, requests } = runtimeWithScript([
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-1',
          name: 'write_field',
          arguments: {
            baselineRevision: draftRevision(sectionText),
            contentHash: liveHash,
            target: codexIssue.semanticTarget,
            value: '沈砚·观风',
            issueIds: ['mk-codex-name'],
            summary: '改角色名',
          },
        } as ToolCall],
      },
      {
        toolCalls: [finishCall('call-2', ['mk-codex-name'], '完成秘典词条定点修改')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime, requests)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'codexEntries',
      issueId: 'mk-codex-name',
      prompt: '',
    }, deps)
    await started.done

    expect(requests.length).toBeGreaterThan(0)
    const system = requests[0]?.messages.find((m) => m.role === 'system')?.content ?? ''
    expect(system).toMatch(/codex_entries|write_field/)
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({
        status: 'reviewing',
        section: 'codexEntries',
        issueId: 'mk-codex-name',
      }),
    ]))

    const accepted = await acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: started.sessionId,
    }, deps)
    expect(accepted.content).toContain('沈砚·观风')
    expect(accepted.rebased).toBe(false)

    const sidecar = bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)
    expect(sidecar).toBeTruthy()
    expect(sidecar!.content).toMatchObject({ schemaVersion: 2 })
    const nextEntries = (sidecar!.content as BookBibleDraftContentV2).codex_entries
    const shen = nextEntries.find((e) => e.id === 'codex:character:shen')
    expect(shen).toMatchObject({
      kind: 'character',
      name: '沈砚·观风',
      data: expect.objectContaining({
        role: 'protagonist',
        currentLocation: '山门',
        behavioralConstraints: ['不与王长老正面冲突'],
      }),
    })
    const glossary = nextEntries.find((e) => e.id === 'codex:glossary:lingmai')
    expect(glossary).toMatchObject({ kind: 'glossary', name: '灵脉' })

    // Cross-section: codex issue cannot start a V1 roles session
    expect(() => startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'roles',
      issueId: 'mk-codex-name',
      prompt: '',
    }, deps)).toThrow(/belongs to codexEntries|not found/)
  })

  it('V2 codexEntries write_field data.role mutates only role; name and sibling entry survive', async () => {
    const codexJson = serializeArchitectCodexEntries([
      {
        id: 'codex:character:shen',
        kind: 'character',
        name: '沈砚',
        description: '观风者传记',
        notes: '冷静克制',
        data: {
          role: 'protagonist',
          behavioralConstraints: ['不与王长老正面冲突'],
          knownInfo: [],
          unknownInfo: [],
          currentLocation: '山门',
        },
      },
      {
        id: 'codex:character:wang',
        kind: 'character',
        name: '王长老',
        data: {
          role: 'antagonist',
          behavioralConstraints: [],
          knownInfo: [],
          unknownInfo: [],
        },
      },
    ])
    const base = v2Content({ codex_entries: parseArchitectCodexEntries(codexJson).document })
    const sectionText = readWorkshopSection(base, 'codexEntries')
    const liveHash = stableContentHash(sectionText)
    const map = parseArchitectCodexEntries(sectionText).sourceMap
    const roleEntry = map.entries.find((row) => (
      row.target.section === 'codex_entries'
      && row.target.kind === 'character'
      && row.target.entryId === 'codex:character:shen'
      && row.target.field === 'data.role'
    ))!
    expect(roleEntry).toBeDefined()
    const roleIssue: MarkerIssue = {
      id: 'mk-codex-role',
      dimension: '角色',
      severity: 'warn',
      section: 'codexEntries',
      evidence: 'protagonist',
      description: '定位偏主角向',
      suggestion: '改为 ally',
      anchor: {
        matchQuality: 'exact',
        charStart: roleEntry.range.from,
        charEnd: roleEntry.range.to,
      },
      semanticTargetAvailable: true,
      semanticTarget: roleEntry.target,
      semanticSourceHash: liveHash,
    }

    bookBibleDraftStore.write(tmpRoot, {
      index: 1,
      architectOutput: base,
      auditReport: null,
      status: 'pending',
      createdAt: '2026-06-14T00:00:00.000Z',
      revisions: [{
        version: 1,
        label: 'V2',
        content: base,
        createdAt: '2026-06-14T00:00:00.000Z',
        source: 'architect',
        markerResult: {
          issues: [roleIssue],
          runId: 'marker-codex-role',
          generatedAt: '2026-06-14T00:00:00.000Z',
          model: 'marker',
          provider: 'test',
          promptRef: 'marker',
          markerStatus: 'complete',
        },
      }],
      activeRevision: 1,
    })

    const { runtime } = runtimeWithScript([
      {
        toolCalls: [{
          type: 'toolCall',
          id: 'call-role',
          name: 'write_field',
          arguments: {
            baselineRevision: draftRevision(sectionText),
            contentHash: liveHash,
            target: roleIssue.semanticTarget,
            value: 'ally',
            issueIds: ['mk-codex-role'],
            summary: '改定位',
          },
        } as ToolCall],
      },
      {
        toolCalls: [finishCall('call-finish-role', ['mk-codex-role'], '完成定位修改')],
      },
    ])
    const deps = makeDeps(tmpRoot, runtime)
    const started = startBookBibleRevisionStream({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 1,
      section: 'codexEntries',
      issueId: 'mk-codex-role',
      prompt: '',
    }, deps)
    await started.done
    expect(deps.calls).toContainEqual(expect.arrayContaining([
      'event:bookbible-revision-done',
      expect.objectContaining({
        status: 'reviewing',
        section: 'codexEntries',
        issueId: 'mk-codex-role',
      }),
    ]))

    const accepted = await acceptBookBibleRevision({
      bookId: 'book-1',
      draftIndex: 1,
      sessionId: started.sessionId,
    }, deps)
    expect(accepted.rebased).toBe(false)

    const sidecar = bookBibleDraftStore.readWorkingSidecar(tmpRoot, 1)
    const nextEntries = (sidecar!.content as BookBibleDraftContentV2).codex_entries
    const shen = nextEntries.find((e) => e.id === 'codex:character:shen')
    expect(shen).toMatchObject({
      kind: 'character',
      name: '沈砚',
      description: '观风者传记',
      notes: '冷静克制',
      data: expect.objectContaining({
        role: 'ally',
        currentLocation: '山门',
        behavioralConstraints: ['不与王长老正面冲突'],
      }),
    })
    const wang = nextEntries.find((e) => e.id === 'codex:character:wang')
    expect(wang).toMatchObject({
      kind: 'character',
      name: '王长老',
      data: expect.objectContaining({ role: 'antagonist' }),
    })
  })
})
