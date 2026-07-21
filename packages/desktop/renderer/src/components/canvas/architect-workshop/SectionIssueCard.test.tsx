// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import type { DraftAppliedEdit } from '@muses/writing-core'
import { parseArchitectCodexEntries, serializeArchitectCodexEntries, serializeHookDocument, serializeVolumeMapDocument, stableContentHash } from '@muses/writing-formats'
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  useEffect,
  useRef,
  type ReactNode,
} from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  IpcResponse,
  MarkerIssue,
  MarkerResult,
  SectionRevisionChange,
} from '../../../../../shared/ipc-contract'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'
import { MarkerIssueCard } from './MarkerIssueCard'
import { SectionIssueCard } from './SectionIssueCard'
import type { MarkerRevisionState } from './marker-revision-reducer'
import { SEMANTIC_LOCATION_CONTENT_CHANGED } from './semantic-marker-target'

const issue: MarkerIssue = {
  id: 'issue-1',
  dimension: '角色区分度',
  severity: 'warn',
  section: 'roles',
  evidence: 'old role text',
  description: 'needs stronger contrast',
  suggestion: 'rewrite role tags',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 13 },
}

const storyIssue: MarkerIssue = {
  id: 'story-1',
  dimension: '世界一致性',
  severity: 'warn',
  section: 'storyFrame',
  evidence: 'world text',
  description: 'needs firmer world rule',
  suggestion: 'rewrite world rule',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 10 },
}

const codexIssue: MarkerIssue = {
  id: 'codex-1',
  dimension: '角色深度',
  severity: 'warn',
  section: 'codexEntries',
  evidence: '角色动机过浅',
  description: '补充角色深层字段',
  suggestion: '手工补全动机与弱点',
  anchor: { matchQuality: 'none' },
}

const codexRaw = serializeArchitectCodexEntries([
  {
    id: 'codex:character:shen',
    name: '沈白',
    kind: 'character',
    data: {
      role: 'protagonist',
      knownInfo: ['已知'],
      unknownInfo: [],
      behavioralConstraints: [],
      motivation: { surface: '表层', hidden: '里层' },
      weaknesses: [],
      blindSpots: [],
      quirkAllowlist: [],
      signatureTics: [],
      voice: {
        forbiddenWords: [],
        catchphrases: [],
        sentenceLength: 'medium',
        formalityLevel: 3,
      },
      growthArc: {
        initialFlaw: 'flaw',
        currentStage: 'stage',
        milestoneChapters: [],
      },
    },
  },
])

const codexNameRange = parseArchitectCodexEntries(codexRaw).sourceMap.entries.find(
  (entry) => (
    entry.target.section === 'codex_entries'
    && entry.target.entryId === 'codex:character:shen'
    && entry.target.kind === 'character'
    && entry.target.field === 'name'
  ),
)?.range
if (!codexNameRange) {
  throw new Error('expected codex name source-map entry for fixture')
}

const usableCodexIssue: MarkerIssue = {
  id: 'codex-usable',
  dimension: '角色深度',
  severity: 'warn',
  section: 'codexEntries',
  evidence: '沈白',
  description: '名称需更鲜明',
  suggestion: '收束命名',
  anchor: {
    matchQuality: 'exact',
    line: codexNameRange.line,
    charStart: codexNameRange.from,
    charEnd: codexNameRange.to,
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'codex_entries',
    entryId: 'codex:character:shen',
    kind: 'character',
    field: 'name',
  },
  semanticSourceHash: stableContentHash(codexRaw),
}

const hookRaw = serializeHookDocument([
  {
    id: 'H001',
    description: '谁动了玉佩',
    type: 'mystery',
    status: 'planted',
    startChapter: 1,
    lastAdvancedChapter: 1,
    expectedPayoff: '卷末揭晓',
    payoffTiming: 'mid-arc',
    coreHook: true,
    notes: '',
  },
])

const staleHookIssue: MarkerIssue = {
  id: 'hook-1',
  dimension: '伏笔',
  severity: 'warn',
  section: 'pendingHooks',
  evidence: '谁动了玉佩',
  description: '伏笔孤立',
  suggestion: '补回收',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'pending_hooks',
    recordId: 'H001',
    field: 'description',
  },
  semanticSourceHash: stableContentHash(hookRaw),
}

const markerResult: MarkerResult = {
  issues: [issue],
  runId: 'run-1',
  generatedAt: '2026-06-15T00:00:00.000Z',
  model: 'gpt-5.5',
  provider: 'opencode-go',
  promptRef: 'prompt',
  markerStatus: 'complete',
}

const previewChange: SectionRevisionChange = {
  id: 'change-1',
  from: 0,
  to: 10,
  oldText: 'world text',
  newText: 'new world text',
}

const previewOperation: DraftAppliedEdit = {
  beforeRevision: 'rev-a',
  afterRevision: 'rev-b',
  operation: {
    opId: 'op-1',
    toolCallId: 'call-1',
    attemptId: 'attempt-1',
    baselineRevision: 'baseline-1',
    issueIds: ['story-1'],
    summary: 'rewrite world',
    tool: 'replace_range',
    range: { charStart: 0, charEnd: 10 },
    oldText: 'world text',
    newText: 'new world text',
  },
  range: {
    baselineRevision: 'baseline-1',
    charStart: 0,
    charEnd: 10,
    lineStart: 1,
    lineEnd: 1,
  },
  stats: { added: 10, removed: 10 },
}

function revisionSessionFromState(state: MarkerRevisionState) {
  if (state.mode !== 'loaded') return null
  return Object.values(state.revisions).find(Boolean) ?? null
}

function StateProbe() {
  const ctx = useMarkerRevision()
  if (ctx.state.mode !== 'loaded') return null
  const session = revisionSessionFromState(ctx.state)
  return (
    <output data-testid="marker-state">
      {JSON.stringify({
        selectedIssueId: ctx.state.selectedIssueId,
        sessionIssueId: session?.issueId ?? null,
        sessionId: session?.sessionId ?? null,
        sessionStatus: session?.status ?? null,
        baselineRevision: session?.baselineRevision ?? null,
        sessionChangeCount: session?.changes.length ?? 0,
        sessionLastOpIndex: session?.lastOpIndex ?? null,
        batchId: ctx.state.batch?.batchId ?? null,
        issueState:
          ctx.state.issueStates['story-1']
          ?? ctx.state.issueStates['issue-1']
          ?? 'open',
      })}
    </output>
  )
}

function MarkersLoader({
  children,
  issues = [issue],
  issueStates,
}: {
  children: ReactNode
  issues?: readonly MarkerIssue[]
  issueStates?: Record<string, 'open' | 'accepted' | 'dismissed'>
}) {
  const { dispatch } = useMarkerRevision()
  const loadedRef = useRef(false)
  useEffect(() => {
    if (loadedRef.current) return
    loadedRef.current = true
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 0,
      revision: 1,
      markerResult: { ...markerResult, issues: [...issues] },
      issueStates:
        issueStates
        ?? Object.fromEntries(issues.map((entry) => [entry.id, 'open' as const])),
    })
  }, [dispatch, issues, issueStates])
  return <>{children}</>
}

function withMarkers(
  ui: ReactNode,
  opts?: {
    issues?: readonly MarkerIssue[]
    issueStates?: Record<string, 'open' | 'accepted' | 'dismissed'>
  },
) {
  return (
    <MarkerRevisionProvider>
      <MarkersLoader
        {...(opts?.issues ? { issues: opts.issues } : {})}
        {...(opts?.issueStates ? { issueStates: opts.issueStates } : {})}
      >
        {ui}
        <StateProbe />
      </MarkersLoader>
    </MarkerRevisionProvider>
  )
}

function readState(): {
  selectedIssueId: string | null
  sessionIssueId: string | null
  sessionId: string | null
  sessionStatus: string | null
  baselineRevision: string | null
  sessionChangeCount: number
  sessionLastOpIndex: number | null
  batchId: string | null
  issueState: string
} {
  return JSON.parse(screen.getByTestId('marker-state').textContent ?? '{}')
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.stubGlobal('muses', {
    pipeline: {
      startBookBibleRevisionStream: vi.fn(async () => ({
        sessionId: 'session-1',
        baselineRevision: 'baseline-1',
        issueId: 'story-1',
        status: 'running' as const,
        candidate: '',
        changes: [],
        lastOpIndex: -1,
      })),
      acceptBookBibleRevision: vi.fn(async () => ({
        ok: true as const,
        content: 'accepted body',
        rebased: false,
        saveSeq: 10,
      })),
      setBookBibleMarkerIssueState: vi.fn(async () => undefined),
      stopBookBibleRevisionStream: vi.fn(async () => undefined),
    },
  })
})

function renderInlineCard() {
  return render(
    withMarkers(
      <SectionIssueCard
        issue={issue}
        status="open"
        variant="inline"
        field="roles"
        bookId="book-1"
        onManualEdit={vi.fn()}
      />,
    ),
  )
}

describe('SectionIssueCard shared controller', () => {
  it('inline meta row: severity badge is text-only, no section tag in the INLINE DOM', () => {
    renderInlineCard()
    const badge = document.querySelector('.aw-marker-badge')!
    expect(badge.querySelector('svg')).toBeNull()
    expect(badge.textContent).toContain('建议')
    expect(document.querySelector('.aw-marker-section-tag')).toBeNull()
  })

  it('non-empty suggestion is visible with zero toggle interaction', () => {
    renderInlineCard()
    expect(screen.getByText(issue.suggestion)).toBeVisible()
    expect(document.querySelector('.aw-marker-sugg-toggle')).toBeNull()
  })

  it('preserved controls survive the reskin', () => {
    renderInlineCard()
    expect(screen.getByRole('button', { name: /手动改/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /AI 改|AI 辅助/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /忽略/ })).toBeInTheDocument()
  })

  it('fail-closed for structured sections: shows adapt note and disables AI start', async () => {
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="open"
          variant="rail"
          field="roles"
          onManualEdit={vi.fn()}
        />,
      ),
    )

    expect(screen.getByText('该板块改写适配中')).toBeInTheDocument()
    const aiButton = screen.getByRole('button', { name: 'AI 改' })
    expect(aiButton).toBeDisabled()
    const callsBefore = start.mock.calls.length
    await userEvent.click(aiButton)
    expect(start.mock.calls.length).toBe(callsBefore)
  })

  it('fail-closes V2 Codex without provenance: no range jump and no AI start', async () => {
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    const onManualEdit = vi.fn()
    const onEnsureInline = vi.fn()
    render(
      withMarkers(
        <SectionIssueCard
          issue={codexIssue}
          status="open"
          variant="rail"
          field="codexEntries"
          bookId="book-1"
          sectionRaw={codexRaw}
          onManualEdit={onManualEdit}
          onEnsureInline={onEnsureInline}
        />,
        { issues: [codexIssue] },
      ),
    )

    const card = screen.getByRole('article')
    expect(within(card).queryByText('Codex 草稿仅支持手动编辑')).toBeNull()
    expect(card.querySelector('.aw-marker-location-unavailable')).not.toBeNull()
    const aiButton = screen.getByRole('button', { name: 'AI 改' })
    expect(aiButton).toBeDisabled()
    await userEvent.click(aiButton)
    expect(start).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '手动改' }))
    expect(onEnsureInline).toHaveBeenCalled()
    expect(onManualEdit).toHaveBeenCalledTimes(1)
  })

  it('starts Codex AI revise with section:codexEntries when semantic target is hash-aligned', async () => {
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    render(
      withMarkers(
        <SectionIssueCard
          issue={usableCodexIssue}
          status="open"
          variant="rail"
          field="codexEntries"
          bookId="book-1"
          sectionRaw={codexRaw}
          onManualEdit={vi.fn()}
        />,
        { issues: [usableCodexIssue] },
      ),
    )

    const aiButton = screen.getByRole('button', { name: 'AI 改' })
    await waitFor(() => expect(aiButton).toBeEnabled())
    await userEvent.click(aiButton)

    await waitFor(() => {
      expect(start).toHaveBeenCalledWith({
        bookId: 'book-1',
        draftIndex: 0,
        baseRevision: 1,
        section: 'codexEntries',
        issueId: 'codex-usable',
      })
    })
  })

  it('keeps floating pointer actions live without adding controls to Tab order', async () => {
    const onManualEdit = vi.fn()
    const onAIRevise = vi.fn()
    const onDismiss = vi.fn()
    render(
      <MarkerIssueCard
        issue={issue}
        status="open"
        variant="floating"
        onManualEdit={onManualEdit}
        onAIRevise={onAIRevise}
        onDismiss={onDismiss}
      />,
    )

    const card = document.querySelector('.aw-marker-card-floating')
    expect(card).not.toBeNull()
    expect(card).toHaveAttribute('data-floating', 'true')
    for (const control of within(card as HTMLElement).getAllByRole('button')) {
      expect(control).toHaveAttribute('tabindex', '-1')
    }

    await userEvent.click(screen.getByRole('button', { name: '手动改' }))
    await userEvent.click(screen.getByRole('button', { name: '忽略' }))
    await userEvent.click(screen.getByRole('button', { name: 'AI 改' }))
    expect(onManualEdit).toHaveBeenCalledTimes(1)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onAIRevise).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: '开始改写' })).toBeNull()
  })

  it('§4.5.10 floating running state replaces the action row with a spinner progress row', () => {
    render(
      <MarkerIssueCard
        issue={issue}
        status="open"
        variant="floating"
        aiActive
        onManualEdit={vi.fn()}
        onAIRevise={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    const card = document.querySelector('.aw-marker-card-floating') as HTMLElement
    expect(card).not.toBeNull()
    expect(card).toHaveAttribute('data-ai-active', 'true')

    const progress = within(card).getByRole('status')
    expect(progress).toHaveAttribute('data-ai-progress', 'true')
    expect(progress.querySelector('.aw-spinner')).not.toBeNull()
    expect(progress).toHaveTextContent('AI 正在定位并修改')

    expect(within(card).queryByRole('button', { name: '手动改' })).toBeNull()
    expect(within(card).queryByRole('button', { name: 'AI 改' })).toBeNull()
    expect(within(card).queryByRole('button', { name: '忽略' })).toBeNull()
    expect(card.querySelector('.aw-marker-actions')).toBeNull()
    expect(card.querySelector('.aw-marker-revision-status')).toBeNull()
  })

  it('§4.5.10 floating terminal retry keeps the three-button action row', () => {
    render(
      <MarkerIssueCard
        issue={issue}
        status="open"
        variant="floating"
        revisionStatus={{ phase: 'conflict', reason: '内容已变更，请保存并重审后重新定位' }}
        onManualEdit={vi.fn()}
        onAIRetry={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    const card = document.querySelector('.aw-marker-card-floating') as HTMLElement
    expect(within(card).queryByRole('status')).toBeNull()
    expect(card.querySelector('.aw-marker-ai-progress')).toBeNull()
    expect(within(card).getByText('正文已变化')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '手动改' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '重试' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '忽略' })).toBeInTheDocument()
  })

  it('Rail running state replaces the action row with the shared spinner progress row', () => {
    render(
      <MarkerIssueCard
        issue={issue}
        status="open"
        variant="rail"
        aiActive
        onSelect={vi.fn()}
        onManualEdit={vi.fn()}
        onAIRevise={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    const rail = document.querySelector('.aw-marker-card-rail') as HTMLElement
    const progress = within(rail).getByRole('status')
    expect(progress).toHaveAttribute('data-ai-progress', 'true')
    expect(progress.querySelector('.aw-spinner')).not.toBeNull()
    expect(progress).toHaveTextContent('AI 正在定位并修改')

    expect(rail.querySelector('.aw-marker-revision-status.is-active')).toBeNull()
    expect(rail.querySelector('.aw-marker-rail-actions')).toBeNull()
    expect(within(rail).queryByRole('button', { name: '手动改' })).toBeNull()
    expect(within(rail).queryByRole('button', { name: 'AI 改' })).toBeNull()
    expect(within(rail).queryByRole('button', { name: '忽略' })).toBeNull()
  })

  it('starts the shared revision stream from one floating-card AI click', async () => {
    const onEnsureInline = vi.fn()
    render(
      withMarkers(
        <SectionIssueCard
          issue={storyIssue}
          status="open"
          variant="floating"
          field="storyFrame"
          bookId="book-1"
          onManualEdit={vi.fn()}
          onEnsureInline={onEnsureInline}
        />,
        { issues: [storyIssue] },
      ),
    )

    const aiButton = screen.getByRole('button', { name: 'AI 改' })
    await waitFor(() => expect(aiButton).toBeEnabled())
    await userEvent.click(aiButton)

    await waitFor(() => {
      expect(window.muses?.pipeline.startBookBibleRevisionStream).toHaveBeenCalledWith({
        bookId: 'book-1',
        draftIndex: 0,
        baseRevision: 1,
        section: storyIssue.section,
        issueId: storyIssue.id,
      })
    })
    expect(onEnsureInline).toHaveBeenCalledTimes(1)
    expect(readState()).toMatchObject({
      selectedIssueId: storyIssue.id,
      sessionIssueId: storyIssue.id,
      sessionId: 'session-1',
      baselineRevision: 'baseline-1',
      sessionStatus: 'running',
    })
  })

  it('CompactCard retains section-tag DOM', () => {
    render(
      <MarkerIssueCard
        issue={issue}
        status="open"
        variant="compact"
        onSelect={vi.fn()}
      />,
    )
    const tag = document.querySelector('.aw-marker-section-tag')
    expect(tag).not.toBeNull()
    expect(tag?.textContent).toBe('角色')
  })

  it('renders rail severity, dimension, description, suggestion, and actions', () => {
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="open"
          variant="rail"
          field="roles"
          bookId="book-1"
          onManualEdit={vi.fn()}
        />,
      ),
    )

    const card = screen.getByRole('article')
    expect(within(card).getByText('建议')).toBeInTheDocument()
    expect(within(card).getByText('角色区分度')).toBeInTheDocument()
    expect(within(card).getByText('needs stronger contrast')).toBeInTheDocument()
    expect(within(card).getByText('rewrite role tags')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '手动改' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'AI 改' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '忽略' })).toBeInTheDocument()
  })

  it('shows a stale semantic location reason once and keeps AI revise disabled', () => {
    const goneHooks = serializeHookDocument([{
      id: 'H002',
      description: '另一条伏笔',
      type: 'mystery',
      status: 'planted',
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: '卷末揭晓',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }])
    render(
      withMarkers(
        <SectionIssueCard
          issue={staleHookIssue}
          status="open"
          variant="rail"
          field="pendingHooks"
          sectionRaw={goneHooks}
          bookId="book-1"
          onManualEdit={vi.fn()}
        />,
        { issues: [staleHookIssue] },
      ),
    )

    const card = screen.getByRole('article')
    expect(within(card).getAllByText(SEMANTIC_LOCATION_CONTENT_CHANGED)).toHaveLength(1)
    expect(card.querySelectorAll('.aw-marker-location-unavailable')).toHaveLength(1)
    expect(card.querySelector('.aw-marker-revision-note')).toBeNull()
    expect(within(card).getByRole('button', { name: 'AI 改' }))
      .toBeDisabled()
    expect(within(card).getByRole('button', { name: 'AI 改' }))
      .toHaveAttribute('title', SEMANTIC_LOCATION_CONTENT_CHANGED)
  })

  it('terminal retry discards the old session before starting a new one', async () => {
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    const stop = vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream)
    let resolveStop: (() => void) | undefined
    stop.mockImplementationOnce(() => new Promise<void>((resolve) => {
      resolveStop = resolve
    }))
    start
      .mockResolvedValueOnce({
        sessionId: 'session-1',
        baselineRevision: 'baseline-1',
        issueId: 'story-1',
        status: 'running',
        candidate: '',
        changes: [],
        lastOpIndex: -1,
      })
      .mockResolvedValueOnce({
        sessionId: 'session-2',
        baselineRevision: 'baseline-2',
        issueId: 'story-1',
        status: 'running',
        candidate: '',
        changes: [],
        lastOpIndex: -1,
      })

    function ConflictDriver({ children }: { children: ReactNode }) {
      const { dispatch, state } = useMarkerRevision()
      const doneRef = useRef(false)
      useEffect(() => {
        if (doneRef.current) return
        const session = revisionSessionFromState(state)
        if (!session || session.status !== 'running') return
        doneRef.current = true
        dispatch({
          type: 'AI_REVISE_DONE',
          sessionId: session.sessionId,
          status: 'conflict',
          reason: '内容已变更，请保存并重审后重新定位',
        })
      }, [dispatch, state])
      return <>{children}</>
    }

    render(
      <MarkerRevisionProvider>
        <MarkersLoader issues={[storyIssue]}>
          <ConflictDriver>
            <SectionIssueCard
              issue={storyIssue}
              status="open"
              variant="rail"
              field="storyFrame"
              bookId="book-1"
              onManualEdit={vi.fn()}
            />
          </ConflictDriver>
          <StateProbe />
        </MarkersLoader>
      </MarkerRevisionProvider>,
    )

    await userEvent.click(screen.getByRole('button', { name: 'AI 改' }))
    await waitFor(() => {
      expect(readState().sessionStatus).toBe('conflict')
      expect(screen.getByText('内容已变更，请保存并重审后重新定位')).toBeInTheDocument()
    })
    expect(screen.queryByText('基于当前正文重新定位并修改')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => {
      expect(stop).toHaveBeenCalledWith({
        bookId: 'book-1',
        sessionId: 'session-1',
      })
    })
    expect(start).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveStop?.()
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(2)
      expect(readState().sessionId).toBe('session-2')
      expect(readState().sessionStatus).toBe('running')
    })
  })

  it('keeps unchanged KR sibling AI-enabled after accept-like rewrite with markerSourceText', () => {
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
    const rewritten = serializeVolumeMapDocument({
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
    const sibling: MarkerIssue = {
      id: 'kr-sibling',
      dimension: '卷纲',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '乙的模糊非exact证据',
      description: 'sibling kr',
      suggestion: 'fix',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 1,
      },
      semanticSourceHash: stableContentHash(original),
    }

    render(
      withMarkers(
        <SectionIssueCard
          issue={sibling}
          status="open"
          variant="rail"
          field="volumeMap"
          sectionRaw={rewritten}
          markerSourceText={original}
          bookId="book-1"
          onManualEdit={vi.fn()}
        />,
        { issues: [sibling] },
      ),
    )

    const card = screen.getByRole('article')
    expect(within(card).queryByText(SEMANTIC_LOCATION_CONTENT_CHANGED)).toBeNull()
    expect(within(card).getByRole('button', { name: 'AI 改' })).not.toBeDisabled()
  })

  it('selects the issue and ensures inline when the rail body is clicked', async () => {
    const onEnsureInline = vi.fn()
    const onLocatePresentation = vi.fn()
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="open"
          variant="rail"
          field="roles"
          onManualEdit={vi.fn()}
          onEnsureInline={onEnsureInline}
          onLocatePresentation={onLocatePresentation}
        />,
      ),
    )

    await userEvent.click(screen.getByRole('button', { name: /needs stronger contrast/i }))
    expect(onEnsureInline).toHaveBeenCalledTimes(1)
    expect(onLocatePresentation).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(readState().selectedIssueId).toBe('issue-1')
    })
  })

  it('does not treat a Rail mutation action as a floating-panel locate trigger', async () => {
    const onLocatePresentation = vi.fn()
    const onManualEdit = vi.fn()
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="open"
          variant="rail"
          field="roles"
          onManualEdit={onManualEdit}
          onLocatePresentation={onLocatePresentation}
        />,
      ),
    )

    await userEvent.click(screen.getByRole('button', { name: '手动改' }))
    expect(onManualEdit).toHaveBeenCalledTimes(1)
    expect(onLocatePresentation).not.toHaveBeenCalled()
  })

  it('starts AI revise from rail and marks both variants active', async () => {
    const onEnsureInline = vi.fn()
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    render(
      withMarkers(
        <>
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
            onEnsureInline={onEnsureInline}
          />
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="inline"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
        </>,
        { issues: [storyIssue] },
      ),
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
    expect(onEnsureInline).toHaveBeenCalled()
    await waitFor(() => {
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({
          bookId: 'book-1',
          draftIndex: 0,
          baseRevision: 1,
          section: 'storyFrame',
          issueId: 'story-1',
        }),
      )
    })
    await waitFor(() => {
      expect(readState().sessionIssueId).toBe('story-1')
      expect(readState().selectedIssueId).toBe('story-1')
      expect(readState().sessionStatus).toBe('running')
    })
    const railCard = document.querySelector('.aw-marker-card-rail')
    const inlineCard = document.querySelector('.aw-marker-card')
    expect(railCard?.getAttribute('data-ai-active')).toBe('true')
    expect(inlineCard?.getAttribute('data-ai-active')).toBe('true')
  })

  it('reviewing slot projects AI-active to both cards without candidate DOM', async () => {
    function ReviewingDriver({ children }: { children: ReactNode }) {
      const { dispatch, state } = useMarkerRevision()
      const doneRef = useRef(false)
      useEffect(() => {
        if (doneRef.current) return
        const session = revisionSessionFromState(state)
        if (!session || session.status !== 'running') return
        doneRef.current = true
        dispatch({
          type: 'AI_REVISE_OPERATION',
          sessionId: session.sessionId,
          opIndex: 0,
          operation: previewOperation,
          changes: [previewChange],
        })
        dispatch({
          type: 'AI_REVISE_DONE',
          sessionId: session.sessionId,
          status: 'reviewing',
        })
      }, [dispatch, state])
      return <>{children}</>
    }

    render(
      <MarkerRevisionProvider>
        <MarkersLoader issues={[storyIssue]}>
          <ReviewingDriver>
            <SectionIssueCard
              issue={storyIssue}
              status="open"
              variant="rail"
              field="storyFrame"
              bookId="book-1"
              onManualEdit={vi.fn()}
            />
            <SectionIssueCard
              issue={storyIssue}
              status="open"
              variant="inline"
              field="storyFrame"
              bookId="book-1"
              onManualEdit={vi.fn()}
            />
          </ReviewingDriver>
          <StateProbe />
        </MarkersLoader>
      </MarkerRevisionProvider>,
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
    await waitFor(() => {
      expect(readState().sessionStatus).toBe('reviewing')
    })
    const rail = document.querySelector('.aw-marker-card-rail')
    const inline = document.querySelector('.aw-marker-card')
    expect(rail?.getAttribute('data-ai-active')).toBe('true')
    expect(inline?.getAttribute('data-ai-active')).toBe('true')
    expect(document.body.textContent).not.toContain('new world text')
    expect(document.querySelector('.aw-marker-stream')).toBeNull()
    expect(screen.queryByRole('button', { name: '采纳' })).toBeNull()
    expect(screen.queryByRole('button', { name: '拒绝' })).toBeNull()
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  })

  it('active Inline hides its initiation and prompt rows', async () => {
    render(
      withMarkers(
        <>
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="inline"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
        </>,
        { issues: [storyIssue] },
      ),
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
    await waitFor(() => {
      expect(readState().sessionIssueId).toBe('story-1')
      expect(readState().sessionStatus).toBe('running')
    })
    const inline = document.querySelector('.aw-marker-card') as HTMLElement
    expect(inline.getAttribute('data-ai-active')).toBe('true')
    expect(within(inline).queryByRole('button', { name: '手动改' })).toBeNull()
    expect(within(inline).queryByRole('button', { name: 'AI 改' })).toBeNull()
    expect(within(inline).queryByRole('button', { name: '忽略' })).toBeNull()
    expect(inline.querySelector('.aw-marker-prompt')).toBeNull()
    expect(inline.querySelector('.aw-marker-stream')).toBeNull()
  })

  it('dismiss clears selection through the shared reducer', async () => {
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="open"
          variant="rail"
          field="roles"
          bookId="book-1"
          onManualEdit={vi.fn()}
          onEnsureInline={vi.fn()}
        />,
      ),
    )

    await userEvent.click(screen.getByRole('button', { name: /needs stronger contrast/i }))
    await waitFor(() => expect(readState().selectedIssueId).toBe('issue-1'))
    await userEvent.click(screen.getByRole('button', { name: '忽略' }))
    await waitFor(() => {
      expect(readState().issueState).toBe('dismissed')
      expect(readState().selectedIssueId).toBeNull()
    })
    expect(window.muses!.pipeline.setBookBibleMarkerIssueState).toHaveBeenCalledWith({
      bookId: 'book-1',
      draftIndex: 0,
      revision: 1,
      issueId: 'issue-1',
      state: 'dismissed',
    })
  })

  it('disables stateful rail controls when marker context is absent', () => {
    render(
      <SectionIssueCard
        issue={issue}
        status="open"
        variant="rail"
        field="roles"
        onManualEdit={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: /needs stronger contrast/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: '手动改' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'AI 改' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '忽略' })).toBeDisabled()
  })

  it.each(['reviewing', 'failed', 'aborted'] as const)(
    'locks rail mutations while session is terminal %s; selection stays open; no second start IPC',
    async (terminal) => {
      function TerminalDriver({ children }: { children: ReactNode }) {
        const { dispatch, state } = useMarkerRevision()
        const doneRef = useRef(false)
        useEffect(() => {
          if (doneRef.current) return
          const session = revisionSessionFromState(state)
          if (!session || session.status !== 'running') return
          doneRef.current = true
          const { sessionId } = session
          if (terminal === 'reviewing') {
            dispatch({
              type: 'AI_REVISE_OPERATION',
              sessionId,
              opIndex: 0,
              operation: previewOperation,
              changes: [previewChange],
            })
          }
          dispatch({
            type: 'AI_REVISE_DONE',
            sessionId,
            status: terminal,
            ...(terminal === 'failed' ? { reason: 'boom' } : {}),
          })
        }, [dispatch, state])
        return <>{children}</>
      }

      const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
      render(
        <MarkerRevisionProvider>
          <MarkersLoader issues={[storyIssue]}>
            <TerminalDriver>
              <SectionIssueCard
                issue={storyIssue}
                status="open"
                variant="rail"
                field="storyFrame"
                bookId="book-1"
                onManualEdit={vi.fn()}
              />
              <SectionIssueCard
                issue={storyIssue}
                status="open"
                variant="inline"
                field="storyFrame"
                bookId="book-1"
                onManualEdit={vi.fn()}
              />
            </TerminalDriver>
            <StateProbe />
          </MarkersLoader>
        </MarkerRevisionProvider>,
      )

      await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
      await waitFor(() => {
        expect(readState().sessionIssueId).toBe('story-1')
      })
      await waitFor(() => {
        const rail = document.querySelector('.aw-marker-card-rail')
        const inline = document.querySelector('.aw-marker-card')
        if (terminal === 'reviewing') {
          expect(rail?.getAttribute('data-ai-active')).toBe('true')
          expect(inline?.getAttribute('data-ai-active')).toBe('true')
          const progress = within(rail as HTMLElement).getByRole('status')
          expect(progress).toHaveAttribute('data-ai-progress', 'true')
          expect(progress).toHaveTextContent('AI 正在定位并修改')
          expect(within(rail as HTMLElement).queryByRole('button', { name: '手动改' })).toBeNull()
          expect(within(rail as HTMLElement).queryByRole('button', { name: 'AI 改' })).toBeNull()
          expect(within(rail as HTMLElement).queryByRole('button', { name: '忽略' })).toBeNull()
          expect(document.body.textContent).not.toContain('new world text')
        } else {
          expect(rail?.getAttribute('data-ai-active')).toBe('false')
          expect(inline?.getAttribute('data-ai-active')).toBe('false')
          const label = terminal === 'failed' ? '改写失败' : '改写已取消'
          expect(within(rail as HTMLElement).getByText(label)).toBeInTheDocument()
        }
        const select = rail?.querySelector<HTMLButtonElement>('[data-rail-entry]')
        expect(select).not.toBeNull()
        expect(select).not.toBeDisabled()
        expect(document.querySelector('.aw-marker-stream')).toBeNull()
        expect(screen.queryByRole('button', { name: '采纳' })).toBeNull()
        expect(screen.queryByRole('button', { name: '拒绝' })).toBeNull()
        expect(screen.queryByRole('button', { name: '取消' })).toBeNull()
      })

      const callsBefore = start.mock.calls.length
      const rail = document.querySelector('.aw-marker-card-rail') as HTMLElement
      if (terminal === 'reviewing') {
        expect(within(rail).queryByRole('button', { name: 'AI 改' })).toBeNull()
        expect(start.mock.calls.length).toBe(callsBefore)
      } else {
        expect(within(rail).getByRole('button', { name: '重试' })).toBeInTheDocument()
      }
    },
  )

  it.each(['no_change', 'conflict'] as const)(
    'shows RevisionStatusLine for terminal %s',
    async (terminal) => {
      function TerminalDriver({ children }: { children: ReactNode }) {
        const { dispatch, state } = useMarkerRevision()
        const doneRef = useRef(false)
        useEffect(() => {
          if (doneRef.current) return
          const session = revisionSessionFromState(state)
          if (!session || session.status !== 'running') return
          doneRef.current = true
          dispatch({
            type: 'AI_REVISE_DONE',
            sessionId: session.sessionId,
            status: terminal,
          })
        }, [dispatch, state])
        return <>{children}</>
      }

      const label = terminal === 'no_change' ? '无改动' : '正文已变化'
      render(
        <MarkerRevisionProvider>
          <MarkersLoader issues={[storyIssue]}>
            <TerminalDriver>
              <SectionIssueCard
                issue={storyIssue}
                status="open"
                variant="rail"
                field="storyFrame"
                bookId="book-1"
                onManualEdit={vi.fn()}
              />
            </TerminalDriver>
            <StateProbe />
          </MarkersLoader>
        </MarkerRevisionProvider>,
      )

      await userEvent.click(screen.getByRole('button', { name: 'AI 改' }))
      await waitFor(() => {
        expect(readState().sessionStatus).toBe(terminal)
        expect(screen.getByText(label)).toBeInTheDocument()
      })
    },
  )

  it('blocks a second start IPC while any session slot is live (two-issue)', async () => {
    const storyIssueB: MarkerIssue = {
      ...storyIssue,
      id: 'story-2',
      description: 'second story issue',
      suggestion: 'other story suggestion',
    }

    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    render(
      withMarkers(
        <>
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <SectionIssueCard
            issue={storyIssueB}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
        </>,
        { issues: [storyIssue, storyIssueB] },
      ),
    )

    const aiButtons = screen.getAllByRole('button', { name: 'AI 改' })
    expect(aiButtons).toHaveLength(2)
    await userEvent.click(aiButtons[0]!)
    await waitFor(() => {
      expect(readState().sessionIssueId).toBe('story-1')
      expect(readState().sessionStatus).toBe('running')
    })

    const rails = document.querySelectorAll('.aw-marker-card-rail')
    expect(rails[0]?.getAttribute('data-ai-active')).toBe('true')
    expect(rails[1]?.getAttribute('data-ai-active')).toBe('false')

    const calls = start.mock.calls.length
    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[1]!)
    expect(start.mock.calls.length).toBe(calls)
  })

  it('binds a reused section session to the backend owner and focuses that issue', async () => {
    const storyIssueB: MarkerIssue = {
      ...storyIssue,
      id: 'story-2',
      description: 'second story issue',
      suggestion: 'other story suggestion',
    }
    vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream).mockResolvedValueOnce({
      sessionId: 'session-existing',
      baselineRevision: 'baseline-existing',
      issueId: storyIssue.id,
      status: 'reviewing',
      candidate: 'new world text',
      changes: [previewChange],
      lastOpIndex: 0,
    })

    render(
      withMarkers(
        <>
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <SectionIssueCard
            issue={storyIssueB}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
        </>,
        { issues: [storyIssue, storyIssueB] },
      ),
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[1]!)
    await waitFor(() => {
      expect(readState().sessionId).toBe('session-existing')
    })
    expect(readState().sessionIssueId).toBe(storyIssue.id)
    expect(readState().selectedIssueId).toBe(storyIssue.id)
    expect(readState().sessionStatus).toBe('reviewing')
    expect(readState().sessionChangeCount).toBe(1)
    expect(readState().sessionLastOpIndex).toBe(0)
    const rails = document.querySelectorAll('.aw-marker-card-rail')
    expect(rails[0]?.getAttribute('data-ai-active')).toBe('true')
    expect(rails[1]?.getAttribute('data-ai-active')).toBe('false')
  })

  it('keeps the newer local section session focused when an older start resolves late', async () => {
    const storyIssueB: MarkerIssue = {
      ...storyIssue,
      id: 'story-2',
      description: 'second story issue',
      suggestion: 'other story suggestion',
    }
    let resolveStart: ((value: IpcResponse['pipeline:start-bookbible-revision-stream']) => void) | undefined
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    start.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStart = resolve
    }))

    let activateCurrentSession: (() => void) | null = null
    function CurrentSessionDriver() {
      const { dispatch } = useMarkerRevision()
      activateCurrentSession = () => {
        dispatch({
          type: 'START_AI_REVISE',
          issueId: storyIssue.id,
          section: 'storyFrame',
          sessionId: 'session-current',
          baselineRevision: 'baseline-current',
        })
        dispatch({ type: 'SCROLL_TO_ISSUE', issueId: storyIssue.id })
      }
      return null
    }

    render(
      withMarkers(
        <>
          <CurrentSessionDriver />
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <SectionIssueCard
            issue={storyIssueB}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
        </>,
        { issues: [storyIssue, storyIssueB] },
      ),
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[1]!)
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    act(() => activateCurrentSession?.())
    await waitFor(() => {
      expect(readState().sessionId).toBe('session-current')
      expect(readState().selectedIssueId).toBe(storyIssue.id)
    })

    await act(async () => {
      resolveStart?.({
        sessionId: 'session-stale',
        baselineRevision: 'baseline-stale',
        issueId: storyIssueB.id,
        status: 'running',
        candidate: '',
        changes: [],
        lastOpIndex: -1,
      })
      await Promise.resolve()
    })
    expect(readState().selectedIssueId).toBe(storyIssue.id)
    expect(readState().sessionId).toBe('session-current')
    expect(window.muses!.pipeline.stopBookBibleRevisionStream).toHaveBeenCalledWith({
      bookId: 'book-1',
      sessionId: 'session-stale',
    })
  })

  it('stops a reused owner session when its marker owner vanished during start', async () => {
    const storyIssueB: MarkerIssue = {
      ...storyIssue,
      id: 'story-2',
      description: 'second story issue',
      suggestion: 'other story suggestion',
    }
    let resolveStart: ((value: IpcResponse['pipeline:start-bookbible-revision-stream']) => void) | undefined
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    start.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStart = resolve
    }))

    let refreshMarkers: (() => void) | null = null
    function MarkerRefreshDriver() {
      const { dispatch } = useMarkerRevision()
      refreshMarkers = () => dispatch({
        type: 'MARKERS_LOADED',
        draftIndex: 0,
        revision: 2,
        markerResult: { ...markerResult, issues: [storyIssueB] },
        issueStates: { [storyIssueB.id]: 'open' },
      })
      return null
    }

    render(
      withMarkers(
        <>
          <MarkerRefreshDriver />
          <SectionIssueCard
            issue={storyIssueB}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
        </>,
        { issues: [storyIssue, storyIssueB] },
      ),
    )

    await userEvent.click(screen.getByRole('button', { name: 'AI 改' }))
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    act(() => refreshMarkers?.())
    await waitFor(() => expect(readState().sessionId).toBeNull())

    await act(async () => {
      resolveStart?.({
        sessionId: 'session-existing',
        baselineRevision: 'baseline-existing',
        issueId: storyIssue.id,
        status: 'running',
        candidate: '',
        changes: [],
        lastOpIndex: -1,
      })
      await Promise.resolve()
    })

    expect(window.muses!.pipeline.stopBookBibleRevisionStream).toHaveBeenCalledWith({
      bookId: 'book-1',
      sessionId: 'session-existing',
    })
    expect(readState().sessionId).toBeNull()
  })

  it('disables AI start outside a live batch and never fires start IPC', async () => {
    function LoadWithRolesBatch({ children }: { children: ReactNode }) {
      const { dispatch } = useMarkerRevision()
      const loadedRef = useRef(false)
      useEffect(() => {
        if (loadedRef.current) return
        loadedRef.current = true
        dispatch({
          type: 'MARKERS_LOADED',
          draftIndex: 0,
          revision: 1,
          markerResult: {
            ...markerResult,
            issues: [issue, storyIssue],
          },
          issueStates: { 'issue-1': 'open', 'story-1': 'open' },
        })
        dispatch({
          type: 'START_BATCH',
          batchId: 'batch-roles',
          issueIds: ['issue-1'],
          sections: ['roles'],
        })
      }, [dispatch])
      return <>{children}</>
    }

    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    render(
      <MarkerRevisionProvider>
        <LoadWithRolesBatch>
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <StateProbe />
        </LoadWithRolesBatch>
      </MarkerRevisionProvider>,
    )

    await waitFor(() => {
      expect(readState().batchId).toBe('batch-roles')
    })
    const ai = screen.getByRole('button', { name: 'AI 改' })
    expect(ai).toBeDisabled()
    const calls = start.mock.calls.length
    await userEvent.click(ai)
    expect(start.mock.calls.length).toBe(calls)
  })
})

describe('D2 Task5 card film / dual-root integration lock', () => {
  it('T5-card-10. start IPC reject leaves RevisionStatusLine 改写失败; both roots not AI-active', async () => {
    vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream).mockRejectedValueOnce(
      new Error('start-boom'),
    )
    render(
      withMarkers(
        <>
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="inline"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
        </>,
        { issues: [storyIssue] },
      ),
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
    await waitFor(() => {
      expect(readState().sessionStatus).toBe('failed')
    })
    const rail = document.querySelector('.aw-marker-card-rail') as HTMLElement
    expect(within(rail).getByText('改写失败')).toBeInTheDocument()
    expect(document.querySelector('.aw-marker-stream')).toBeNull()
    expect(screen.queryByRole('button', { name: '采纳' })).toBeNull()
    expect(screen.queryByRole('button', { name: '拒绝' })).toBeNull()
    expect(document.querySelector('.aw-marker-card-rail')?.getAttribute('data-ai-active')).toBe(
      'false',
    )
    expect(document.querySelector('.aw-marker-card')?.getAttribute('data-ai-active')).toBe('false')
  })

  it('T5-card-7. dual roots keep data-ai-active while reviewing; no candidate DOM in cards', async () => {
    function ReviewingDriver({ children }: { children: ReactNode }) {
      const { dispatch, state } = useMarkerRevision()
      const doneRef = useRef(false)
      useEffect(() => {
        if (doneRef.current) return
        const session = revisionSessionFromState(state)
        if (!session || session.status !== 'running') return
        doneRef.current = true
        dispatch({
          type: 'AI_REVISE_OPERATION',
          sessionId: session.sessionId,
          opIndex: 0,
          operation: previewOperation,
          changes: [{
            ...previewChange,
            newText: 'card-candidate-leak',
          }],
        })
        dispatch({
          type: 'AI_REVISE_DONE',
          sessionId: session.sessionId,
          status: 'reviewing',
        })
      }, [dispatch, state])
      return <>{children}</>
    }

    render(
      <MarkerRevisionProvider>
        <MarkersLoader issues={[storyIssue]}>
          <ReviewingDriver>
            <SectionIssueCard
              issue={storyIssue}
              status="open"
              variant="rail"
              field="storyFrame"
              bookId="book-1"
              onManualEdit={vi.fn()}
            />
            <SectionIssueCard
              issue={storyIssue}
              status="open"
              variant="inline"
              field="storyFrame"
              bookId="book-1"
              onManualEdit={vi.fn()}
            />
          </ReviewingDriver>
          <StateProbe />
        </MarkersLoader>
      </MarkerRevisionProvider>,
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
    await waitFor(() => {
      expect(readState().sessionStatus).toBe('reviewing')
    })
    const rail = document.querySelector('.aw-marker-card-rail')!
    const inline = document.querySelector('.aw-marker-card')!
    expect(rail.getAttribute('data-ai-active')).toBe('true')
    expect(inline.getAttribute('data-ai-active')).toBe('true')
    expect(rail.getAttribute('data-selected')).toBeTruthy()
    expect(document.body.textContent).not.toContain('card-candidate-leak')
    expect(document.querySelector('.aw-marker-stream')).toBeNull()
  })

  it('closed accepted rail cards stay read-only and do not locate', async () => {
    const onLocatePresentation = vi.fn()
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="accepted"
          variant="rail"
          field="roles"
          bookId="book-1"
          onManualEdit={vi.fn()}
          onEnsureInline={vi.fn()}
          onLocatePresentation={onLocatePresentation}
        />,
        { issueStates: { 'issue-1': 'accepted' } },
      ),
    )

    expect(screen.getByText('已采纳')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重新打开' })).toBeNull()
    const select = screen.getByRole('button', { name: /needs stronger contrast/i })
    expect(select).toBeDisabled()
    await userEvent.click(select)
    expect(onLocatePresentation).not.toHaveBeenCalled()
    expect(readState().selectedIssueId).toBeNull()
  })

  it('closed dismissed rail cards may reopen without locating', async () => {
    const onLocatePresentation = vi.fn()
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="dismissed"
          variant="rail"
          field="roles"
          bookId="book-1"
          onManualEdit={vi.fn()}
          onEnsureInline={vi.fn()}
          onLocatePresentation={onLocatePresentation}
        />,
        { issueStates: { 'issue-1': 'dismissed' } },
      ),
    )

    expect(screen.getByText('已忽略')).toBeInTheDocument()
    const select = screen.getByRole('button', { name: /needs stronger contrast/i })
    expect(select).toBeDisabled()
    await userEvent.click(select)
    expect(onLocatePresentation).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: '重新打开' }))
    await waitFor(() => {
      expect(readState().issueState).toBe('open')
    })
    expect(window.muses!.pipeline.setBookBibleMarkerIssueState).toHaveBeenCalledWith({
      bookId: 'book-1',
      draftIndex: 0,
      revision: 1,
      issueId: 'issue-1',
      state: 'open',
    })
  })
})
