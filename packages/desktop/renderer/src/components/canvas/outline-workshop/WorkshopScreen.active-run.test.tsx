// @vitest-environment jsdom
//
// D#15 — the triggering button spins in place during its own AI run.
// WorkshopScreen tracks WHICH run is active (mode + target) in a ref set
// synchronously at startRun, then derives per-trigger running flags that it
// threads to TimelineView (add-slot + per-volume) and WorkshopTopBar
// (restructure). These tests assert at the mocked-TimelineView /
// mocked-WorkshopTopBar prop boundary that the correct trigger — and only
// that trigger — reports running while useOutlinerRun.isRunning is true.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'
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
  // D#15 active-run props at the boundary.
  addChapterRunning?: boolean
  addChapterRunningLabel?: string
  volumeRunningId?: string | null
  volumeRunningLabel?: string
  // Fix 3 — in-place abort handler threaded to the running spinners.
  onAbort?: () => void
}
const mockTimelineView = vi.fn<(props: TimelineViewProps) => null>(() => null)
vi.mock('./timeline/TimelineView.js', () => ({
  TimelineView: (props: TimelineViewProps) => mockTimelineView(props),
}))

type TopBarProps = {
  onRestructureAI?: () => void
  aiRunning?: boolean
  restructureRunning?: boolean
  // Fix 3 — restructure abort handler threaded from WorkshopScreen.
  onAbortRestructure?: () => void
}
const mockTopBar = vi.fn<(props: TopBarProps) => null>(() => null)
vi.mock('./WorkshopTopBar.js', () => ({
  WorkshopTopBar: (props: TopBarProps) => mockTopBar(props),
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
    summary?: string
  } = {},
): OutlineNode {
  const {
    title = id,
    pipelineChapter: pc,
    reviewState = 'certified',
    summary = '',
  } = opts
  return {
    id,
    type: 'chapter',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary,
      beats: [{ id: 'b1', kind: 'premise', text: 'beat', codexLinkIds: [], provenance: { source: 'human' } }],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState,
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    ...(pc !== undefined ? { pipelineChapter: pc } : {}),
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
}

function volume(id: string, title: string, childIds: string[], expansion?: string): OutlineNode {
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
    children: childIds,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
    ...(expansion ? { expansion } : {}),
  } as OutlineNode
}

// Two expanding volumes, each with one certified chapter. Neither volume is
// 'complete', so handleAddChapterAI / handleExpandVolumeWithAI start the run
// directly (no guard modal in the way).
function twoVolumeDoc(): OutlineDocument {
  return makeDoc(['vol1', 'vol2'], {
    nodes: {
      vol1: volume('vol1', '第一卷', ['ch1'], 'expanding'),
      vol2: volume('vol2', '第二卷', ['ch2'], 'expanding'),
      ch1: chapter('ch1', { title: '第1章', pipelineChapter: 1, reviewState: 'certified', summary: '第1章' }),
      ch2: chapter('ch2', { title: '第2章', pipelineChapter: 2, reviewState: 'certified', summary: '第2章' }),
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseScratchpad.mockReturnValue({ notes: '', loading: false, setNotes: vi.fn() })
  mockUseOutlinerRun.mockReturnValue(makeRunHandlers())
  ;(window as unknown as { muses?: unknown }).muses = { outline: { createNode: vi.fn() } }
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

function lastTimelineProps(): TimelineViewProps {
  return mockTimelineView.mock.calls.at(-1)?.[0] as TimelineViewProps
}
function lastTopBarProps(): TopBarProps {
  return mockTopBar.mock.calls.at(-1)?.[0] as TopBarProps
}

describe('D#15 — which trigger spins during its own run', () => {
  it('chapter-create run → add-slot running true; volume + restructure indicators false', () => {
    const doc = twoVolumeDoc()
    const handlers = makeRunHandlers()
    mockUseOutlinerRun.mockReturnValue(handlers)
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    const { rerender } = render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    // Start a chapter-create run by invoking the captured onAddChapterAI.
    act(() => {
      lastTimelineProps()?.onAddChapterAI?.()
    })
    // Now isRunning flips true (the run-tracking ref was set synchronously at
    // startRun); re-render with the running hook state.
    mockUseOutlinerRun.mockReturnValue({ ...handlers, isRunning: true, runId: 'run-1' })
    rerender(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    const tl = lastTimelineProps()
    expect(tl.addChapterRunning).toBe(true)
    // Label = 「第 N 章生成中…」, N = next chapter number (3 here).
    expect(tl.addChapterRunningLabel).toContain('生成中')
    expect(tl.addChapterRunningLabel).toContain('3')
    // No volume is expanding.
    expect(tl.volumeRunningId == null || tl.volumeRunningId === undefined).toBe(true)
    // Restructure trigger not running.
    expect(lastTopBarProps().restructureRunning).toBeFalsy()
  })

  it('volume-expand run → only the matching volume id is running; add-slot + restructure false', () => {
    const doc = twoVolumeDoc()
    const handlers = makeRunHandlers()
    mockUseOutlinerRun.mockReturnValue(handlers)
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    const { rerender } = render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    act(() => {
      lastTimelineProps()?.onExpandVolumeWithAI?.('vol2')
    })
    // Ship 3: expand opens a budget panel; confirm it to trigger startRun
    // (which sets activeRunRef synchronously).
    fireEvent.click(screen.getByRole('button', { name: /开始展开/ }))
    mockUseOutlinerRun.mockReturnValue({ ...handlers, isRunning: true, runId: 'run-1' })
    rerender(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    const tl = lastTimelineProps()
    expect(tl.volumeRunningId).toBe('vol2')
    expect(tl.volumeRunningLabel).toContain('第二卷')
    expect(tl.volumeRunningLabel).toContain('展开中')
    expect(tl.addChapterRunning).toBeFalsy()
    expect(lastTopBarProps().restructureRunning).toBeFalsy()
  })

  it('restructure run → topbar restructureRunning true; add-slot + volumes false', () => {
    const doc = twoVolumeDoc()
    const handlers = makeRunHandlers()
    mockUseOutlinerRun.mockReturnValue(handlers)
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    const { rerender } = render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    // Restructure is triggered from the top bar; invoke the captured handler.
    act(() => {
      lastTopBarProps()?.onRestructureAI?.()
    })
    mockUseOutlinerRun.mockReturnValue({ ...handlers, isRunning: true, runId: 'run-1' })
    rerender(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    expect(lastTopBarProps().restructureRunning).toBe(true)
    const tl = lastTimelineProps()
    expect(tl.addChapterRunning).toBeFalsy()
    expect(tl.volumeRunningId == null || tl.volumeRunningId === undefined).toBe(true)
  })

  it('threads the abort handler (cancelRun) to the in-place spinners + restructure', () => {
    const doc = twoVolumeDoc()
    const cancelRun = vi.fn()
    const handlers = { ...makeRunHandlers(), cancelRun }
    mockUseOutlinerRun.mockReturnValue(handlers)
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    const { rerender } = render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    // Start a run so isRunning flips true and the in-place abort surfaces.
    act(() => {
      lastTimelineProps()?.onAddChapterAI?.()
    })
    mockUseOutlinerRun.mockReturnValue({ ...handlers, isRunning: true, runId: 'run-1' })
    rerender(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    // TimelineView receives an onAbort wired to cancelRun.
    const tl = lastTimelineProps()
    expect(typeof tl.onAbort).toBe('function')
    tl.onAbort?.()
    expect(cancelRun).toHaveBeenCalledTimes(1)

    // TopBar receives an onAbortRestructure wired to the same cancelRun.
    const top = lastTopBarProps()
    expect(typeof top.onAbortRestructure).toBe('function')
    top.onAbortRestructure?.()
    expect(cancelRun).toHaveBeenCalledTimes(2)
  })

  it('isRunning false → no trigger reports running (stale ref ignored)', () => {
    const doc = twoVolumeDoc()
    const handlers = makeRunHandlers()
    mockUseOutlinerRun.mockReturnValue(handlers)
    mockUseOutline.mockReturnValue({ doc, loading: false, error: null, reload: vi.fn() })
    const { rerender } = render(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    // Start (sets the ref) then go running, then drop back to not-running.
    act(() => {
      lastTimelineProps()?.onAddChapterAI?.()
    })
    mockUseOutlinerRun.mockReturnValue({ ...handlers, isRunning: true, runId: 'run-1' })
    rerender(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)
    // Run finishes: isRunning false again. The ref may still hold the last run,
    // but no trigger may report running.
    mockUseOutlinerRun.mockReturnValue({ ...handlers, isRunning: false })
    rerender(<OutlinerRunProvider bookId="b1"><WorkshopScreen bookId="b1" bookTitle="Test" hasStoryFrame={false} /></OutlinerRunProvider>)

    const tl = lastTimelineProps()
    expect(tl.addChapterRunning).toBeFalsy()
    expect(tl.volumeRunningId == null || tl.volumeRunningId === undefined).toBe(true)
    expect(lastTopBarProps().restructureRunning).toBeFalsy()
  })
})
