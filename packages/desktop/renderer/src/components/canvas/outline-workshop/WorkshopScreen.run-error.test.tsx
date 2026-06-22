// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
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

// Non-empty doc: root → volume → 1 chapter. Ensures WorkshopScreen takes the
// filled-state return path (not SeedPanel for rootEmpty, not 「大纲为空」 for !doc).
function nonEmptyDoc(): OutlineDocument {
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
      ch1: {
        id: 'ch1',
        type: 'chapter',
        version: 0,
        title: '第1章',
        synopsis: {
          synopsisTemplate: 'chapter-default',
          summary: '',
          beats: [
            { id: 'b1', kind: 'premise', text: 'beat', codexLinkIds: [], provenance: { source: 'human' } },
          ],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'certified',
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

beforeEach(() => {
  vi.clearAllMocks()
  mockUseOutline.mockReturnValue({
    doc: nonEmptyDoc(),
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

describe('WorkshopScreen — outliner run error display in filled state', () => {
  it('renders the error banner when outlinerRun.error is set', () => {
    const clearError = vi.fn()
    mockUseOutlinerRun.mockReturnValue({
      isRunning: false,
      runId: null,
      error: '卷展开解析失败: invalid JSON',
      startRun: vi.fn(),
      cancelRun: vi.fn(),
      clearError,
    })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    expect(screen.getByText(/卷展开解析失败/)).toBeTruthy()
    expect(
      screen.getByText('AI 生成失败：卷展开解析失败: invalid JSON'),
    ).toBeTruthy()
  })

  it('clicking 知道了 calls clearError', () => {
    const clearError = vi.fn()
    mockUseOutlinerRun.mockReturnValue({
      isRunning: false,
      runId: null,
      error: '卷展开解析失败: invalid JSON',
      startRun: vi.fn(),
      cancelRun: vi.fn(),
      clearError,
    })
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    fireEvent.click(screen.getByText('知道了'))
    expect(clearError).toHaveBeenCalledTimes(1)
  })

  it('does not render the error banner when error is null', () => {
    mockUseOutlinerRun.mockReturnValue(makeRunHandlers())
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
