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

const mockApplyItems = vi.fn()
const mockRevertProposal = vi.fn()

function installMusesApi(): void {
  Object.defineProperty(window, 'muses', {
    value: {
      outline: {
        applyItems: mockApplyItems,
        revertProposal: mockRevertProposal,
      },
    },
    writable: true,
    configurable: true,
  })
}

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
    version: 5,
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

function makeRunHandlers() {
  return {
    isRunning: false,
    runId: null,
    error: null,
    startRun: vi.fn(),
    cancelRun: vi.fn(),
    clearError: vi.fn(),
  }
}

function chapterNode(id: string, title: string): OutlineNode {
  return {
    id,
    type: 'chapter',
    version: 0,
    title,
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
  } as OutlineNode
}

function pendingChapterCreateProposal(id: string): OutlinerProposal {
  return {
    id,
    status: 'pending',
    mode: 'chapter-create',
    baseDocumentVersion: 0,
    items: [
      {
        id: `${id}-i1`,
        kind: 'create',
        patch: { type: 'chapter', parentId: 'root', title: '第2章' },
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
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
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
  // Default: every checked item applied cleanly (allApplied path → banner).
  mockApplyItems.mockResolvedValue({
    newVersion: 6,
    applyId: 'apply-1',
    results: [{ itemId: 'prop-1-i1', status: 'applied' }],
    impactSet: [],
  })
  mockRevertProposal.mockResolvedValue(undefined)
  installMusesApi()
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

describe('D#16 — settled banner after clean apply', () => {
  it('collapses StagedReviewPanel into a settled banner after a clean apply', async () => {
    const doc = makeDoc(['ch1'], {
      nodes: { ch1: chapterNode('ch1', '第1章') },
      proposals: { 'prop-1': pendingChapterCreateProposal('prop-1') },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    // Auto-open should have fired for the pending proposal; open the panel
    // explicitly to be deterministic.
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onOpenReview?: (id: string) => void }
    act(() => {
      lastCall?.onOpenReview?.('prop-1')
    })
    expect(screen.getByTestId('ow-staged-review')).toBeTruthy()

    // Apply → all applied → panel collapses, settled banner appears.
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (1)'))
    })
    expect(screen.queryByTestId('ow-staged-review')).toBeNull()
    // Banner shows the settled ✓ message with the chapter title.
    expect(screen.getByText(/已应用/)).toBeTruthy()
    expect(screen.getByText(/第2章/)).toBeTruthy()
  })

  it('counts down 5s then auto-dismisses the banner', async () => {
    const doc = makeDoc(['ch1'], {
      nodes: { ch1: chapterNode('ch1', '第1章') },
      proposals: { 'prop-1': pendingChapterCreateProposal('prop-1') },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onOpenReview?: (id: string) => void }
    act(() => {
      lastCall?.onOpenReview?.('prop-1')
    })
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (1)'))
    })
    expect(screen.getByText(/已应用/)).toBeTruthy()
    // Advance past the 5s window.
    await act(async () => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.queryByText(/已应用/)).toBeNull()
  })

  it('clicking 撤销 calls revertProposal with the post-apply version and dismisses the banner', async () => {
    const doc = makeDoc(['ch1'], {
      nodes: { ch1: chapterNode('ch1', '第1章') },
      proposals: { 'prop-1': pendingChapterCreateProposal('prop-1') },
    })
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onOpenReview?: (id: string) => void }
    act(() => {
      lastCall?.onOpenReview?.('prop-1')
    })
    await act(async () => {
      fireEvent.click(screen.getByText('应用所选 (1)'))
    })
    await act(async () => {
      fireEvent.click(screen.getByText('撤销'))
    })
    expect(mockRevertProposal).toHaveBeenCalledTimes(1)
    expect(mockRevertProposal).toHaveBeenCalledWith({
      bookId: 'b1',
      proposalId: 'prop-1',
      // newVersion=6 from the apply result, NOT docVersion=5.
      expectedVersion: 6,
    })
    expect(screen.queryByText(/已应用/)).toBeNull()
  })
})
