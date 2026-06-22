// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup, act, waitFor } from '@testing-library/react'
import { WorkshopScreen, __testing } from './WorkshopScreen.js'
import { OutlinerRunProvider } from './OutlinerRunContext.js'
import type {
  OutlineDocument,
  OutlineNode,
  OutlinerProposal,
} from '@muses/writing-contracts'

const { isRootEmpty } = __testing

const now = '2026-01-01T00:00:00Z'

// Mock the hooks so we control doc + running state without spinning up
// the real useOutline/useScratchpad/useOutlinerRun IPC chains.
const mockUseOutline = vi.fn()
const mockUseScratchpad = vi.fn()
const mockUseOutlinerRun = vi.fn()

vi.mock('./hooks/useOutline.js', () => ({
  useOutline: (bookId: string) => mockUseOutline(bookId),
}))
vi.mock('./hooks/useScratchpad.js', () => ({
  useScratchpad: () => mockUseScratchpad(),
}))
vi.mock('./hooks/useOutlinerRun.js', () => ({
  useOutlinerRun: (bookId: string, version: number) => mockUseOutlinerRun(bookId, version),
}))

// Mock TimelineView + KanbanView to keep jsdom happy (ResizeObserver etc.)
// and to let us assert what props WorkshopScreen threads through.
// Typing mockTimelineView with a props arg so mock.calls[N][0] is typed.
type TimelineViewProps = {
  onOpenReview?: (id: string) => void
  onExpandVolumeWithAI?: (volumeId: string) => void
  onAddChapterAI?: () => void
  // Fix 3 — in-place abort handler threaded to the running spinners.
  onAbort?: () => void
}
const mockTimelineView = vi.fn<(props: TimelineViewProps) => null>(() => null)
vi.mock('./timeline/TimelineView.js', () => ({
  TimelineView: (props: TimelineViewProps) => mockTimelineView(props),
}))
vi.mock('./kanban/KanbanView.js', () => ({
  KanbanView: () => <div data-testid="kanban-view" />,
}))
vi.mock('./scratchpad/ScratchpadDrawer.js', () => ({
  ScratchpadDrawer: () => null,
}))
vi.mock('./workshop-dirty-registry.js', () => ({
  runWorkshopDirtyGuard: vi.fn(async () => true),
  registerWorkshopDirtyGuard: vi.fn(() => vi.fn()),
}))

function makeRoot(overrides: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id: 'root',
    type: 'book',
    version: 0,
    title: 'Book',
    synopsis: {
      synopsisTemplate: 'book-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as OutlineNode
}

function makeDoc(
  rootChildren: string[] = [],
  rest: { nodes?: Record<string, OutlineNode>; proposals?: Record<string, OutlinerProposal> } = {},
): OutlineDocument {
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version: 0,
    rootId: 'root',
    nodes: {
      root: makeRoot({ children: rootChildren }),
      ...rest.nodes,
    },
    plans: {},
    certifications: {},
    proposals: rest.proposals ?? {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  } as OutlineDocument
}

function makeRunHandlers(overrides: { isRunning?: boolean; error?: string | null } = {}) {
  return {
    isRunning: overrides.isRunning ?? false,
    runId: overrides.isRunning ? 'run-1' : null,
    error: overrides.error ?? null,
    startRun: vi.fn(),
    cancelRun: vi.fn(),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseOutline.mockReturnValue({
    doc: makeDoc(),
    loading: false,
    error: null,
    reload: vi.fn(),
  })
  mockUseScratchpad.mockReturnValue({
    notes: '',
    loading: false,
    setNotes: vi.fn(),
  })
  mockUseOutlinerRun.mockReturnValue(makeRunHandlers())
})

afterEach(() => {
  cleanup()
})

describe('WorkshopScreen T6 — wiring', () => {
  it('empty outline (root.children.length === 0) renders SeedPanel, not 大纲为空', () => {
    mockUseOutline.mockReturnValue({
      doc: makeDoc([]), // root has no children
      loading: false,
      error: null,
      reload: vi.fn(),
    })
    render(
      <OutlinerRunProvider bookId="b1">
        <WorkshopScreen
          bookId="b1"
          bookTitle="Test"
          genre="玄幻"
          hasStoryFrame={false}
        />
      </OutlinerRunProvider>,
    )
    expect(screen.getByTestId('ow-seed-panel')).toBeTruthy()
    // Old dead-end message is gone.
    expect(screen.queryByText('大纲为空')).toBeNull()
  })

  it('non-empty outline does NOT render SeedPanel (B2 fix — cold-start produces volumes)', () => {
    // A doc with a volume but no chapters is NOT empty — SeedPanel
    // must hide once the first volume lands, or it re-shows after
    // cold-start completes.
    const doc = makeDoc(['vol1'], {
      nodes: {
        vol1: {
          id: 'vol1',
          type: 'volume',
          version: 0,
          title: 'Vol 1',
          synopsis: {
            synopsisTemplate: 'volume-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: [],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(
      <OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>,
    )
    expect(screen.queryByTestId('ow-seed-panel')).toBeNull()
  })

  it('pending proposal in doc -> TimelineView receives onOpenReview prop (ghost click opens panel)', () => {
    const proposal: OutlinerProposal = {
      id: 'prop-1',
      status: 'pending',
      mode: 'restructure',
      baseDocumentVersion: 0,
      items: [
        {
          id: 'i1',
          kind: 'update',
          targetNodeId: 'ch1',
          patch: {},
          reason: 'r',
          destructive: false,
          canApply: true,
          status: 'pending',
          dependsOn: [],
        },
      ],
      usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
      createdAt: now,
    } as OutlinerProposal
    const doc = makeDoc(['ch1'], {
      nodes: {
        ch1: {
          id: 'ch1',
          type: 'chapter',
          version: 0,
          title: 'Ch 1',
          synopsis: {
            synopsisTemplate: 'chapter-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: [],
          pipelineChapter: 1,
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
      },
      proposals: { 'prop-1': proposal },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(
      <OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>,
    )
    // TimelineView was rendered with onOpenReview wired (not undefined).
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0]
    expect(typeof lastCall?.onOpenReview).toBe('function')
    // Simulate a ghost click -> activeProposalId set -> StagedReviewPanel opens.
    act(() => {
      lastCall?.onOpenReview?.('prop-1')
    })
    expect(screen.getByTestId('ow-staged-review')).toBeTruthy()
  })

  // ── Fix ①: auto-open the review panel whenever a NEW pending proposal
  // appears, for ALL modes (not just cold-start). The old logic only
  // auto-opened on cold-start and was coupled to the isRunning flip, so
  // volume-expand / chapter-create completions silently produced nothing
  // unless the author was already sitting in timeline+edit mode.
  const chapterNode = (id: string): OutlineNode => ({
    id,
    type: 'chapter',
    version: 0,
    title: id,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    pipelineChapter: 1,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode)

  const pendingProposal = (id: string): OutlinerProposal => ({
    id,
    status: 'pending',
    mode: 'chapter-create',
    baseDocumentVersion: 0,
    items: [
      {
        id: `${id}-i1`,
        kind: 'create',
        patch: { type: 'chapter', parentId: 'root' },
        reason: 'r',
        destructive: false,
        canApply: true,
        status: 'pending',
        dependsOn: [],
      },
    ],
    usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
    createdAt: now,
  } as OutlinerProposal)

  it('auto-opens StagedReviewPanel when a new pending proposal appears on a non-empty (non-cold-start) doc', () => {
    // Non-empty root (has ch1), no proposals yet -> no panel.
    mockUseOutline.mockReturnValue({
      doc: makeDoc(['ch1'], { nodes: { ch1: chapterNode('ch1') } }),
      loading: false,
      error: null,
      reload: vi.fn(),
    })
    const { rerender } = render(
      <OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>,
    )
    expect(screen.queryByTestId('ow-staged-review')).toBeNull()

    // A run completes: the doc now carries a fresh pending proposal.
    mockUseOutline.mockReturnValue({
      doc: {
        ...makeDoc(['ch1'], {
          nodes: { ch1: chapterNode('ch1') },
          proposals: { 'new-prop': pendingProposal('new-prop') },
        }),
        version: 1,
      },
      loading: false,
      error: null,
      reload: vi.fn(),
    })
    act(() => {
      rerender(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    })

    // No ghost click needed — the panel auto-opens for the new proposal.
    expect(screen.getByTestId('ow-staged-review')).toBeTruthy()
  })

  it('does NOT auto-open a panel for proposals that already existed on first load', () => {
    mockUseOutline.mockReturnValue({
      doc: makeDoc(['ch1'], {
        nodes: { ch1: chapterNode('ch1') },
        proposals: { 'old-prop': pendingProposal('old-prop') },
      }),
      loading: false,
      error: null,
      reload: vi.fn(),
    })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    // Pre-existing proposal must not pop a panel on mount.
    expect(screen.queryByTestId('ow-staged-review')).toBeNull()
  })

  // ── Fix ③: a chapter drafted by the pipeline has an empty outline
  // synopsis.summary (the pipeline writes its summary into aiSummary.events,
  // not synopsis.summary). The neighbor context for "AI 起本节" must fall
  // back to aiSummary.events so the new-chapter run isn't told "前序章只有
  // 标题".
  it('chapter-create neighbor summary falls back to aiSummary.events when synopsis.summary is empty', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const writtenCh1 = {
      id: 'ch1',
      type: 'chapter',
      version: 0,
      title: '第1章',
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '', // pipeline-drafted chapter: outline synopsis stays empty
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      contentStatus: 'completed',
      provenance: { source: 'human' },
      children: [],
      pipelineChapter: 1,
      wordCount: 3000,
      aiSummary: {
        chapter: 1,
        title: '第1章',
        events: '主角绑定疑点系统，锁定首个嫌疑人',
        characters: [],
        kind: 'chapter',
      },
      createdAt: now,
      updatedAt: now,
    } as OutlineNode
    mockUseOutline.mockReturnValue({
      doc: makeDoc(['ch1'], { nodes: { ch1: writtenCh1 } }),
      loading: false,
      error: null,
      reload: vi.fn(),
    })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    const call = startRun.mock.calls[0] as [string, { neighborSummaries: Array<{ summary: string }> }]
    expect(call[0]).toBe('chapter-create')
    expect(call[1].neighborSummaries[0]?.summary).toBe('主角绑定疑点系统，锁定首个嫌疑人')
  })

  // ── Fix ④: "AI 展开本卷" must hand the run the volume's EXISTING chapters
  // (with a written flag + aiSummary fallback) so the outliner continues
  // after them instead of regenerating the already-written 卷首章.
  it('volume-expand passes the volume existing chapters with written flag + summary fallback', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const writtenCh1 = {
      id: 'ch1',
      type: 'chapter',
      version: 0,
      title: '第1章',
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      contentStatus: 'completed',
      provenance: { source: 'human' },
      children: [],
      pipelineChapter: 1,
      wordCount: 3000,
      aiSummary: { chapter: 1, title: '第1章', events: '主角绑定疑点系统', characters: [], kind: 'chapter' },
      createdAt: now,
      updatedAt: now,
    } as OutlineNode
    const vol1 = {
      id: 'vol1',
      type: 'volume',
      version: 0,
      title: '第一卷',
      synopsis: {
        synopsisTemplate: 'volume-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      contentStatus: 'planned',
      provenance: { source: 'human' },
      children: ['ch1'],
      wordCount: 0,
      createdAt: now,
      updatedAt: now,
    } as OutlineNode
    mockUseOutline.mockReturnValue({
      doc: makeDoc(['vol1'], { nodes: { vol1, ch1: writtenCh1 } }),
      loading: false,
      error: null,
      reload: vi.fn(),
    })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as {
      onExpandVolumeWithAI?: (id: string) => void
    }
    act(() => {
      lastCall?.onExpandVolumeWithAI?.('vol1')
    })
    // Ship 3: expand opens a budget panel; confirm it to trigger startRun.
    fireEvent.click(screen.getByRole('button', { name: /开始展开/ }))
    const call = startRun.mock.calls[0] as [
      string,
      { existingChapters: Array<{ title: string; summary: string; written: boolean }> },
    ]
    expect(call[0]).toBe('volume-expand')
    expect(call[1].existingChapters).toHaveLength(1)
    expect(call[1].existingChapters[0]).toMatchObject({
      title: '第1章',
      summary: '主角绑定疑点系统',
      written: true,
    })
  })

  it('AI restructure button calls useOutlinerRun.startRun with restructure mode', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue(makeRunHandlers({ isRunning: false }))
    mockUseOutlinerRun.mockReturnValue({
      ...makeRunHandlers(),
      startRun,
    })
    const doc = makeDoc(['ch1'], {
      nodes: {
        ch1: {
          id: 'ch1',
          type: 'chapter',
          version: 0,
          title: 'Ch 1',
          synopsis: {
            synopsisTemplate: 'chapter-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: [],
          pipelineChapter: 1,
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(
      <OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>,
    )
    const restructureBtn = screen.getByText('AI 建议重组')
    fireEvent.click(restructureBtn)
    fireEvent.click(screen.getByText('继续'))
    expect(startRun).toHaveBeenCalledTimes(1)
    const [mode] = startRun.mock.calls[0] as [string, unknown]
    expect(mode).toBe('restructure')
  })

  it('handleAddChapterAI walks three-layer tree for correct chapterNumber (tuna MED fix)', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({
      ...makeRunHandlers(),
      startRun,
    })
    // Three-layer book: root → volume → chapters. The old naive code
    // read root.children[last] (= the volume) and got pipelineChapter
    // undefined → always produced chapterNumber 1. The fix walks into
    // volumes to find real chapters and takes max pipelineChapter.
    const doc = makeDoc(['vol1'], {
      nodes: {
        vol1: {
          id: 'vol1',
          type: 'volume',
          version: 0,
          title: '第一卷',
          synopsis: {
            synopsisTemplate: 'volume-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: ['ch3', 'ch7'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        ch3: {
          id: 'ch3',
          type: 'chapter',
          version: 0,
          title: 'Ch 3',
          synopsis: {
            synopsisTemplate: 'chapter-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: [],
          pipelineChapter: 3,
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        ch7: {
          id: 'ch7',
          type: 'chapter',
          version: 0,
          title: 'Ch 7',
          synopsis: {
            synopsisTemplate: 'chapter-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: [],
          pipelineChapter: 7,
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(
      <OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>,
    )
    // TimelineView received onAddChapterAI (not running, so props present).
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as {
      onAddChapterAI?: () => void
    }
    expect(typeof lastCall?.onAddChapterAI).toBe('function')
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    expect(startRun).toHaveBeenCalledTimes(1)
    const call = startRun.mock.calls[0] as [string, { chapterNumber: number; parentId: string }]
    const [callMode, callCtx] = call
    // "AI 起本节" creates a brand-new next chapter (chapter-create), it does
    // NOT update the last existing chapter (the old single-chapter bug).
    expect(callMode).toBe('chapter-create')
    // Max pipelineChapter is 7 → next chapter = 8 (not 1).
    expect(callCtx.chapterNumber).toBe(8)
    // New chapter is appended under the last chapter's parent volume (vol1).
    expect(callCtx.parentId).toBe('vol1')
  })

  it('handleAddChapterAI mixed seeded+unseeded chapters: unseeded does not win max (tuna sentinel fix)', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({
      ...makeRunHandlers(),
      startRun,
    })
    // Three chapters: ch3(pc=3), ch7(pc=7), chNew(pc=undefined).
    // The old +Infinity sentinel let chNew win the max → chapterNumber 1.
    // The -Infinity fix keeps ch7 as the max → chapterNumber 8.
    const chapter = (id: string, pc: number | undefined): OutlineNode => ({
      id,
      type: 'chapter',
      version: 0,
      title: id,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      contentStatus: 'planned',
      provenance: { source: 'human' },
      children: [],
      ...(pc !== undefined ? { pipelineChapter: pc } : {}),
      wordCount: 0,
      createdAt: now,
      updatedAt: now,
    } as OutlineNode)
    const doc = makeDoc(['vol1'], {
      nodes: {
        vol1: {
          id: 'vol1',
          type: 'volume',
          version: 0,
          title: '第一卷',
          synopsis: {
            synopsisTemplate: 'volume-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: ['ch3', 'ch7', 'chNew'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        ch3: chapter('ch3', 3),
        ch7: chapter('ch7', 7),
        chNew: chapter('chNew', undefined),
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(
      <OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>,
    )
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as {
      onAddChapterAI?: () => void
    }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    const call = startRun.mock.calls[0] as [string, { chapterNumber: number; parentId: string }]
    const [, callCtx] = call
    // ch7 (pc=7) wins, not chNew (pc=undefined). chapterNumber = 8.
    expect(callCtx.chapterNumber).toBe(8)
    // New chapter is appended under ch7's parent volume (vol1).
    expect(callCtx.parentId).toBe('vol1')
  })

  it('running state disables AI buttons (N2) and shows spinner with cancel', () => {
    mockUseOutlinerRun.mockReturnValue(makeRunHandlers({ isRunning: true }))
    const doc = makeDoc(['ch1'], {
      nodes: {
        ch1: {
          id: 'ch1',
          type: 'chapter',
          version: 0,
          title: 'Ch 1',
          synopsis: {
            synopsisTemplate: 'chapter-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: [],
          pipelineChapter: 1,
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(
      <OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>,
    )
    // TopBar AI restructure button disabled + shows spinner label.
    const restructureBtn = screen.getByText('AI 思考中...') as HTMLButtonElement
    expect(restructureBtn.disabled).toBe(true)
    // Fix 3 — the bottom "AI 正在生成提案..." spinner row was removed; abort now
    // lives in-place on the running spinners (chapter add-slot / volume header /
    // restructure). The bottom row must NOT render anymore (it pushed the
    // scrollbar up and was tucked in the corner).
    expect(screen.queryByText('AI 正在生成提案...')).toBeNull()
    // The abort affordance is instead threaded into TimelineView as onAbort.
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0]
    expect(typeof lastCall?.onAbort).toBe('function')
    // TimelineView should NOT receive AI trigger props while running
    // (they're stripped to hide the buttons).
    expect(lastCall?.onExpandVolumeWithAI).toBeUndefined()
    expect(lastCall?.onAddChapterAI).toBeUndefined()
  })
})

describe('isRootEmpty (B2 fix)', () => {
  it('returns true when root.children is empty', () => {
    expect(isRootEmpty(makeDoc([]))).toBe(true)
  })
  it('returns false when root has children (volumes or chapters)', () => {
    expect(isRootEmpty(makeDoc(['vol1']))).toBe(false)
  })
  it('returns true when root node is missing (defensive)', () => {
    const doc = makeDoc([])
    delete doc.nodes.root
    expect(isRootEmpty(doc)).toBe(true)
  })
})
