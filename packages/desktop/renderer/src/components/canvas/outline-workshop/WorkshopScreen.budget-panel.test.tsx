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

describe('Ship 3 — budget panel for volume-expand', () => {
  it('opens the budget panel instead of startRun when clicking AI 展开本卷', () => {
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
          targetChapterCount: 60,
        } as OutlineNode,
        ch1: {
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
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onExpandVolumeWithAI?: (id: string) => void }
    act(() => {
      lastCall?.onExpandVolumeWithAI?.('vol1')
    })
    // Budget panel appears, startRun NOT called yet.
    expect(startRun).not.toHaveBeenCalled()
    expect(screen.getByText(/章数预算/)).toBeTruthy()
  })

  it('confirming the panel calls startRun with expectedChapterCount + targetChapterCount', () => {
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
          targetChapterCount: 60,
        } as OutlineNode,
        ch1: {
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
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const lastCall = mockTimelineView.mock.calls.at(-1)?.[0] as { onExpandVolumeWithAI?: (id: string) => void }
    act(() => {
      lastCall?.onExpandVolumeWithAI?.('vol1')
    })
    // Default expected = min(60-1, 10) = 10 ≤ 15 → direct confirm.
    fireEvent.click(screen.getByRole('button', { name: /开始展开/ }))
    expect(startRun).toHaveBeenCalledTimes(1)
    const [mode, ctx] = startRun.mock.calls[0] as [
      string,
      { expectedChapterCount: number; targetChapterCount: number; volumeId: string },
    ]
    expect(mode).toBe('volume-expand')
    expect(ctx.expectedChapterCount).toBe(10)
    expect(ctx.targetChapterCount).toBe(60)
    expect(ctx.volumeId).toBe('vol1')
  })
})
