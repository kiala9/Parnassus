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
  onPurgeChapter?: (chapterId: string) => void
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

function volume(id: string, title: string, children: string[]): OutlineNode {
  return {
    id,
    type: 'volume',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'volume-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
}

function chapter(id: string, title: string, pc: number): OutlineNode {
  return {
    id,
    type: 'chapter',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: 'summary',
      beats: [{ id: 'b1', kind: 'premise', text: 'beat', codexLinkIds: [], provenance: { source: 'human' } }],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'certified',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    pipelineChapter: pc,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
}

function baseDoc(
  rootChildren: string[],
  nodes: Record<string, OutlineNode>,
  version = 0,
): OutlineDocument {
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version,
    rootId: 'root',
    nodes: {
      root: makeRoot({ children: rootChildren }),
      ...nodes,
    },
    plans: {},
    certifications: {},
    proposals: {} as Record<string, OutlinerProposal>,
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  } as OutlineDocument
}

// 第一卷 with 2 certified chapters; empty 第2卷; empty 第3卷.
function purgeDoc(): OutlineDocument {
  return baseDoc(
    ['vol1', 'vol2', 'vol3'],
    {
      vol1: volume('vol1', '第一卷', ['ch1', 'ch2']),
      vol2: volume('vol2', '第2卷', []),
      vol3: volume('vol3', '第3卷', []),
      ch1: chapter('ch1', '第1章', 1),
      ch2: chapter('ch2', '第2章', 2),
    },
    0,
  )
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

interface DeleteNodeInput {
  bookId: string
  nodeId: string
  expectedVersion: number
}

/**
 * deleteNode mock that:
 *  - bumps version by 1 each call,
 *  - actually removes the node (and unlinks from parent.children),
 * starting from a fresh purgeDoc and mutating a shared `state` doc so the
 * post-delete empty-volume scan sees the correct tree. Returns the new doc.
 */
function makeDeleteNodeMock() {
  let state: OutlineDocument = purgeDoc()
  return vi.fn((input: DeleteNodeInput): Promise<OutlineDocument> => {
    const { [input.nodeId]: _removed, ...rest } = state.nodes
    const nodes: Record<string, OutlineNode> = {}
    for (const [id, node] of Object.entries(rest)) {
      nodes[id] = {
        ...node,
        children: node.children.filter((c) => c !== input.nodeId),
      } as OutlineNode
    }
    state = {
      ...state,
      version: state.version + 1,
      nodes,
    } as OutlineDocument
    return Promise.resolve(state)
  })
}

interface WindowMusesOutline {
  deleteNode: (input: DeleteNodeInput) => Promise<OutlineDocument>
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseScratchpad.mockReturnValue({ notes: '', loading: false, setNotes: vi.fn() })
  mockUseOutlinerRun.mockReturnValue(makeRunHandlers())
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

describe('Purge — handleRequestPurge / handleConfirmPurge', () => {
  it('invoking onPurgeChapter opens the confirm modal listing the chapter and empty volumes', () => {
    const doc = purgeDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    ;(window as unknown as { muses?: { outline: WindowMusesOutline } }).muses = {
      outline: { deleteNode: makeDeleteNodeMock() },
    }
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const props = mockTimelineView.mock.calls.at(-1)?.[0] as TimelineViewProps
    act(() => {
      props.onPurgeChapter?.('ch1')
    })
    expect(screen.getByText('确认清理')).toBeTruthy()
    expect(screen.getByText(/第1章/)).toBeTruthy()
    // Both empty volumes listed.
    expect(screen.getByText(/第2卷、第3卷/)).toBeTruthy()
  })

  it('confirm threads version forward: chapter delete uses version 0, then each empty volume uses the incremented version, then reload', async () => {
    const reload = vi.fn()
    const doc = purgeDoc()
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload })
    const deleteNode = makeDeleteNodeMock()
    ;(window as unknown as { muses?: { outline: WindowMusesOutline } }).muses = {
      outline: { deleteNode },
    }
    render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    const props = mockTimelineView.mock.calls.at(-1)?.[0] as TimelineViewProps
    act(() => {
      props.onPurgeChapter?.('ch1')
    })
    await act(async () => {
      fireEvent.click(screen.getByText('删除'))
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    const calls = (deleteNode as unknown as { mock: { calls: [DeleteNodeInput][] } }).mock.calls
    // 1 chapter + 2 empty volumes = 3 deleteNode calls.
    expect(calls.length).toBe(3)

    // First: the chapter, with the doc's current version (0).
    expect(calls[0]![0].nodeId).toBe('ch1')
    expect(calls[0]![0].expectedVersion).toBe(0)

    // Second: 第2卷, with the THREADED version returned by the first delete (1),
    // NOT the stale original 0.
    expect(calls[1]![0].nodeId).toBe('vol2')
    expect(calls[1]![0].expectedVersion).toBe(1)

    // Third: 第3卷, with the version threaded again (2).
    expect(calls[2]![0].nodeId).toBe('vol3')
    expect(calls[2]![0].expectedVersion).toBe(2)

    expect(reload).toHaveBeenCalledTimes(1)
    // Modal dismissed.
    expect(screen.queryByText('确认清理')).toBeNull()
  })
})
