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
    clearError: vi.fn(),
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

// Build a doc with one complete volume holding one certified chapter.
// The last chapter is certified (so the draft guard does NOT fire) and
// the volume is expansion='complete' (so the new-volume guard fires).
function completeVolumeDoc(): OutlineDocument {
  return makeDoc(['vol1'], {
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
        expansion: 'complete',
      } as OutlineNode,
      ch1: chapter('ch1', { title: '第1章', pipelineChapter: 1, reviewState: 'certified', summary: '第1章发生的事' }),
    },
  })
}

// Build a doc mirroring completeVolumeDoc() but with an EMPTY trailing volume
// appended (left behind by a prior ✦起新卷 whose chapter proposal was never
// applied). vol1 is complete with one certified chapter; vol2 is empty and has
// no expansion field. The chapter walk sees only ch1 (in vol1), so without the
// fix `last.parentId` resolves to vol1 (complete) and the guard re-fires.
function emptyTrailingVolumeDoc(): OutlineDocument {
  return makeDoc(['vol1', 'vol2'], {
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
        expansion: 'complete',
      } as OutlineNode,
      ch1: chapter('ch1', { title: '第1章', pipelineChapter: 1, reviewState: 'certified' }),
      vol2: {
        id: 'vol2',
        type: 'volume',
        version: 0,
        title: '第2卷',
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
}

// Doc whose last volume is expansion='expanding' — guard must NOT fire;
// existing logic (direct startRun, since last chapter is certified)
// takes over.
function expandingVolumeDoc(): OutlineDocument {
  return makeDoc(['vol1'], {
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
        expansion: 'expanding',
      } as OutlineNode,
      ch1: chapter('ch1', { title: '第1章', pipelineChapter: 1, reviewState: 'certified' }),
    },
  })
}

// Doc whose last volume has no expansion field (undefined). Undefined is
// treated as 'expanding' → guard must NOT fire.
function unsetExpansionDoc(): OutlineDocument {
  return makeDoc(['vol1'], {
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
      ch1: chapter('ch1', { title: '第1章', pipelineChapter: 1, reviewState: 'certified' }),
    },
  })
}

// Mock for window.muses.outline.createNode. Returns a doc that adds a
// new volume id ('vol2') alongside the input doc's nodes.
function mockCreateNode(input: { bookId: string; parentId: string; node: unknown; expectedVersion: number }): Promise<OutlineDocument> {
  const base = completeVolumeDoc()
  const newVol: OutlineNode = {
    id: 'vol2',
    type: 'volume',
    version: 0,
    title: '第2卷',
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
  } as OutlineNode
  const updated: OutlineDocument = {
    ...base,
    nodes: {
      ...base.nodes,
      vol2: newVol,
      root: { ...base.nodes.root!, children: ['vol1', 'vol2'] },
    },
  }
  return Promise.resolve(updated)
}

interface WindowMusesOutline {
  createNode: (input: { bookId: string; parentId: string; node: unknown; expectedVersion: number }) => Promise<OutlineDocument>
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
  ;(window as unknown as { muses?: { outline: WindowMusesOutline } }).muses = {
    outline: { createNode: vi.fn(mockCreateNode) },
  }
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

describe('New-volume guard — handleAddChapterAI on complete last volume', () => {
  it('does NOT call startRun immediately and shows 本卷已休止 guard when last volume is complete', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const doc = completeVolumeDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    expect(startRun).not.toHaveBeenCalled()
    expect(screen.getByText('本卷已休止')).toBeTruthy()
    expect(screen.getByText(/第一卷/)).toBeTruthy()
  })

  it('clicking 仍加到本卷 dismisses guard and calls startRun with the existing volume parentId', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const doc = completeVolumeDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    fireEvent.click(screen.getByText('仍加到本卷'))
    expect(startRun).toHaveBeenCalledTimes(1)
    const [mode, ctx] = startRun.mock.calls[0] as [
      string,
      { parentId: string; chapterNumber: number },
    ]
    expect(mode).toBe('chapter-create')
    expect(ctx.parentId).toBe('vol1')
    expect(screen.queryByText('本卷已休止')).toBeNull()
  })

  it('clicking ✦ 起新卷 calls createNode then startRun with the new volume parentId', async () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const doc = completeVolumeDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    await act(async () => {
      fireEvent.click(screen.getByText('✦ 起新卷'))
      // Flush the async createNode promise.
      await Promise.resolve()
      await Promise.resolve()
    })
    const muses = (window as unknown as { muses: { outline: { createNode: { (input: { parentId: string; node: { type: string; title: string } }): Promise<OutlineDocument>; mock: { calls: Array<[{ parentId: string; node: { type: string; title: string } }]> } } } } }).muses
    expect(muses.outline.createNode).toHaveBeenCalledTimes(1)
    const createInput = muses.outline.createNode.mock.calls[0]![0]
    expect(createInput.parentId).toBe('root')
    expect(createInput.node.type).toBe('volume')
    expect(createInput.node.title).toBe('第2卷')
    expect(startRun).toHaveBeenCalledTimes(1)
    const [mode, ctx] = startRun.mock.calls[0] as [
      string,
      { parentId: string; neighborSummaries: unknown[] },
    ]
    expect(mode).toBe('chapter-create')
    expect(ctx.parentId).toBe('vol2')
    // Cross-volume continuity: the new volume's opening chapter carries the
    // document-order last chapter (the previous volume's last chapter) as its
    // neighbour, so the outliner is not told "前序章摘要缺失".
    expect(ctx.neighborSummaries).toEqual([
      { chapter: 1, title: '第1章', summary: '第1章发生的事' },
    ])
  })

  it('起新卷 fills target → createNode node carries targetChapterCount', async () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const doc = completeVolumeDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '50' } })
    await act(async () => {
      fireEvent.click(screen.getByText('✦ 起新卷'))
      await Promise.resolve()
      await Promise.resolve()
    })
    const muses = (window as unknown as { muses: { outline: { createNode: { mock: { calls: Array<[{ node: { targetChapterCount?: number } }]> } } } } }).muses
    const call = muses.outline.createNode.mock.calls[0]![0]
    expect(call.node.targetChapterCount).toBe(50)
  })

  it('does NOT show the guard when last volume is expanding (undefined falls back to expanding)', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const doc = expandingVolumeDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    expect(screen.queryByText('本卷已休止')).toBeNull()
    expect(startRun).toHaveBeenCalledTimes(1)
  })

  it('does NOT show the guard when last volume has no expansion field', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const doc = unsetExpansionDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    expect(screen.queryByText('本卷已休止')).toBeNull()
    expect(startRun).toHaveBeenCalledTimes(1)
  })

  it('empty trailing volume after a complete volume → 起本节 anchors the new chapter on the empty volume, no guard, no createNode', () => {
    const startRun = vi.fn()
    mockUseOutlinerRun.mockReturnValue({ ...makeRunHandlers(), startRun })
    const doc = emptyTrailingVolumeDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onAddChapterAI?: () => void }
    act(() => {
      lastCall?.onAddChapterAI?.()
    })
    // No re-firing of the new-volume guard: the empty trailing volume (vol2)
    // is the anchor, not the previous complete volume (vol1).
    expect(screen.queryByText('本卷已休止')).toBeNull()
    // startRun fires directly with the empty volume as parent.
    expect(startRun).toHaveBeenCalledTimes(1)
    const [mode, ctx] = startRun.mock.calls[0] as [
      string,
      { parentId: string },
    ]
    expect(mode).toBe('chapter-create')
    expect(ctx.parentId).toBe('vol2')
    // No new volume is created — the waiting empty volume is reused.
    const muses = (window as unknown as { muses: { outline: { createNode: { mock: { calls: unknown[] } } } } }).muses
    expect(muses.outline.createNode.mock.calls.length).toBe(0)
  })
})
