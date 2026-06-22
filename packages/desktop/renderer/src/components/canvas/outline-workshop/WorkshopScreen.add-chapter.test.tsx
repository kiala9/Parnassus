// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import { WorkshopScreen } from './WorkshopScreen.js'
import { OutlinerRunProvider } from './OutlinerRunContext.js'
import type {
  OutlineDocument,
  OutlineNode,
  OutlinerProposal,
} from '@muses/writing-contracts'

const now = '2026-01-01T00:00:00Z'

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

type TimelineViewProps = {
  onOpenReview?: (id: string) => void
  onExpandVolumeWithAI?: (volumeId: string) => void
  onAddChapterAI?: () => void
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

function chapter(
  id: string,
  opts: {
    title?: string
    pipelineChapter?: number
    reviewState?: OutlineNode['synopsis']['reviewState']
    beats?: OutlineNode['synopsis']['beats']
    summary?: string
    contentStatus?: OutlineNode['contentStatus']
  } = {},
): OutlineNode {
  const {
    title = id,
    pipelineChapter: pc,
    reviewState = 'certified',
    beats = [{ id: 'b1', kind: 'premise', text: 'beat', codexLinkIds: [], provenance: { source: 'human' } }],
    summary = '',
    contentStatus = 'planned',
  } = opts
  return {
    id,
    type: 'chapter',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary,
      beats,
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState,
    },
    contentStatus,
    provenance: { source: 'human' },
    children: [],
    ...(pc !== undefined ? { pipelineChapter: pc } : {}),
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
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

describe('Task A — handleAddChapterAI chapterNumber from doc order + maxPc', () => {
  it('uses document-order last chapter + max(chapters.length, maxPc) for chapterNumber', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    // Ch1 (pc=1, certified, no beats) + Ch2 (pc=undefined, certified,
    // beats non-empty, title「第2章」). Ch2 is the document-order last
    // chapter and is unseeded (pipelineChapter undefined). reviewState
    // is 'certified' so the Task B draft guard does NOT fire — this
    // isolates Task A's chapterNumber calculation.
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
          children: ['ch1', 'ch2'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        ch1: chapter('ch1', { title: '第1章', pipelineChapter: 1, beats: [] }),
        ch2: chapter('ch2', { title: '第2章', reviewState: 'certified' }),
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    expect(startRun).toHaveBeenCalledTimes(1)
    const [mode, ctx] = startRun.mock.calls[0] as [
      string,
      { chapterNumber: number; neighborSummaries: Array<{ title: string; chapter: number }> },
    ]
    expect(mode).toBe('chapter-create')
    // max(chapters.length=2, maxPc=1) + 1 = 3
    expect(ctx.chapterNumber).toBe(3)
    // neighborSummaries uses document-order last chapter (ch2), not
    // the max-pipelineChapter chapter (ch1).
    expect(ctx.neighborSummaries).toHaveLength(1)
    expect(ctx.neighborSummaries[0]?.title).toBe('第2章')
  })
})

describe('Task B — draft guard for uncertified last chapter with outline content', () => {
  it('does NOT call startRun immediately when last chapter is uncertified draft with beats', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    // Last chapter (doc order) is an uncertified draft with beats.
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
          children: ['ch1'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        ch1: chapter('ch1', {
          title: '第2章 例行故障',
          pipelineChapter: 2,
          reviewState: 'human_draft',
          beats: [{ id: 'b1', kind: 'premise', text: 'beat', codexLinkIds: [], provenance: { source: 'human' } }],
        }),
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    // Guard appears — startRun NOT called yet.
    expect(startRun).not.toHaveBeenCalled()
    expect(screen.getByText('最后一章还是未认证草稿')).toBeTruthy()
    expect(screen.getByText(/第2章 例行故障/)).toBeTruthy()
  })

  it('clicking 继续起下一章 dismisses guard and calls startRun', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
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
          children: ['ch1'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        ch1: chapter('ch1', {
          title: '第2章 例行故障',
          pipelineChapter: 2,
          reviewState: 'human_draft',
          beats: [{ id: 'b1', kind: 'premise', text: 'beat', codexLinkIds: [], provenance: { source: 'human' } }],
        }),
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    expect(startRun).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('继续起下一章'))
    expect(startRun).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('最后一章还是未认证草稿')).toBeNull()
  })

  it('calls startRun directly when last chapter is certified', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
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
          children: ['ch1'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        ch1: chapter('ch1', {
          title: '第1章',
          pipelineChapter: 1,
          reviewState: 'certified',
          beats: [{ id: 'b1', kind: 'premise', text: 'beat', codexLinkIds: [], provenance: { source: 'human' } }],
        }),
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    expect(startRun).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('最后一章还是未认证草稿')).toBeNull()
  })

  it('calls startRun directly when last chapter is uncertified but has no outline content', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    // Uncertified draft with NO beats and empty summary → no guard.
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
          children: ['ch1'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        ch1: chapter('ch1', {
          title: '第1章',
          pipelineChapter: 1,
          reviewState: 'human_draft',
          beats: [],
          summary: '',
        }),
      },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    expect(startRun).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('最后一章还是未认证草稿')).toBeNull()
  })
})
