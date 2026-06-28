// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, renderHook, act, waitFor, fireEvent } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { OutlinerRunProvider, useOutlinerRunCtx } from './OutlinerRunContext.js'
import type { ProposalMode } from '@muses/writing-contracts'

// T5: provider now reads useLiveRuns for a registry-backed activeRun fallback.
// Default to no live runs so existing tests exercise the local-state path.
let mockLiveRunsList: Array<Record<string, unknown>> = []
vi.mock('../../../hooks/use-live-runs.js', () => ({
  useLiveRuns: () => ({
    runs: mockLiveRunsList,
    snapshotVersion: 0,
    loading: false,
    refresh: vi.fn(),
    command: vi.fn(),
  }),
}))

type CompleteCb = (e: { runId: string; bookId: string; proposalId: string }) => void
type FailedCb = (e: { runId: string; bookId: string; reason: string }) => void

const mockRunOutliner = vi.fn()
const mockCancelOutliner = vi.fn()
const mockOnOutlinerComplete = vi.fn()
const mockOnOutlinerFailed = vi.fn()

interface FireHandles {
  readonly fireComplete: (e: { runId: string; bookId: string; proposalId: string }) => void
  readonly fireFailed: (e: { runId: string; bookId: string; reason: string }) => void
}

function setupWindow(): FireHandles {
  let completeCb: CompleteCb | null = null
  let failedCb: FailedCb | null = null
  mockOnOutlinerComplete.mockImplementation((cb: CompleteCb) => {
    completeCb = cb
    return () => undefined
  })
  mockOnOutlinerFailed.mockImplementation((cb: FailedCb) => {
    failedCb = cb
    return () => undefined
  })
  Object.defineProperty(window, 'muses', {
    value: {
      outline: {
        runOutliner: mockRunOutliner,
        cancelOutliner: mockCancelOutliner,
        onOutlinerComplete: mockOnOutlinerComplete,
        onOutlinerFailed: mockOnOutlinerFailed,
        load: vi
          .fn()
          .mockResolvedValue({
            schemaVersion: 1,
            bookId: 'b1',
            version: 0,
            rootId: 'root',
            nodes: {},
            plans: {},
            certifications: {},
            proposals: {},
            transactionJournals: {},
            proposalImpacts: {},
            codexLinks: {},
            synopsisTemplates: {},
            createdAt: '',
            updatedAt: '',
          }),
        onChange: vi.fn(() => () => undefined),
      },
    },
    writable: true,
    configurable: true,
  })
  return {
    fireComplete: (e) => completeCb?.(e),
    fireFailed: (e) => failedCb?.(e),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockLiveRunsList = []
  mockRunOutliner.mockResolvedValue({ runId: 'run-1' })
  mockCancelOutliner.mockResolvedValue(undefined)
})
afterEach(() => {
  delete (window as unknown as { muses?: unknown }).muses
})

function wrapper(bookId: string | null = 'b1') {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <OutlinerRunProvider bookId={bookId}>{children}</OutlinerRunProvider>
  }
}

// Wrapper that reads bookId from a mutable ref so tests can flip the provider's
// bookId between renders (renderHook's wrapper only receives {children}, NOT
// initialProps, so we can't thread bookId through rerender props — use a ref).
function makeDynamicWrapper() {
  const bookIdRef: { current: string | null } = { current: 'b1' }
  function Wrapper({ children }: { children: ReactNode }) {
    return <OutlinerRunProvider bookId={bookIdRef.current}>{children}</OutlinerRunProvider>
  }
  return { Wrapper, bookIdRef }
}

describe('OutlinerRunProvider', () => {
  it('T5: derives a fallback activeRun from the registry when local state is empty', () => {
    setupWindow()
    mockLiveRunsList = [
      { type: 'outline-planner', id: 'op-1', bookId: 'b1', mode: 'plan', status: 'running', startedAt: 1 },
    ]
    const { result } = renderHook(() => useOutlinerRunCtx(), { wrapper: wrapper('b1') })
    // local activeRun was never set → fall back to the registry-derived run
    expect(result.current.activeRun).not.toBeNull()
    expect(result.current.activeRun?.mode).toBe('plan')
  })

  it('exposes outlinerRun + activeRun + setActiveRun via context', () => {
    setupWindow()
    const { result } = renderHook(() => useOutlinerRunCtx(), { wrapper: wrapper('b1') })
    expect(result.current.outlinerRun).toBeDefined()
    expect(result.current.outlinerRun.isRunning).toBe(false)
    expect(result.current.outlinerRun.runId).toBe(null)
    expect(result.current.activeRun).toBe(null)
    expect(typeof result.current.setActiveRun).toBe('function')
  })

  it('setActiveRun + startRun same batch → consumer sees consistent {isRunning, activeRun} label', async () => {
    setupWindow()
    const { result } = renderHook(() => useOutlinerRunCtx(), { wrapper: wrapper('b1') })
    const mode: ProposalMode = 'volume-expand'
    act(() => {
      result.current.setActiveRun({ mode, volumeId: 'v1', label: '第3卷展开中…' })
      result.current.outlinerRun.startRun(mode, { volumeId: 'v1' })
    })
    await waitFor(() => {
      expect(result.current.outlinerRun.isRunning).toBe(true)
    })
    expect(result.current.activeRun).not.toBeNull()
    expect(result.current.activeRun!.label).toBe('第3卷展开中…')
    expect(result.current.activeRun!.mode).toBe('volume-expand')
  })

  it('run complete (isRunning → false) clears activeRun', async () => {
    const h = setupWindow()
    const { result } = renderHook(() => useOutlinerRunCtx(), { wrapper: wrapper('b1') })
    act(() => {
      result.current.setActiveRun({ mode: 'chapter-create', label: '第5章生成中…' })
      result.current.outlinerRun.startRun('chapter-create', { parentId: 'v1', chapterNumber: 5 })
    })
    await waitFor(() => expect(result.current.outlinerRun.isRunning).toBe(true))
    act(() => {
      h.fireComplete({ runId: 'run-1', bookId: 'b1', proposalId: 'p1' })
    })
    await waitFor(() => {
      expect(result.current.outlinerRun.isRunning).toBe(false)
    })
    expect(result.current.activeRun).toBe(null)
  })

  it('bookId switch resets activeRun (does not cancel the run)', async () => {
    setupWindow()
    const { Wrapper, bookIdRef } = makeDynamicWrapper()
    const { result, rerender } = renderHook(() => useOutlinerRunCtx(), {
      wrapper: Wrapper,
    })
    act(() => {
      result.current.setActiveRun({ mode: 'chapter-create', label: 'b1 run' })
      result.current.outlinerRun.startRun('chapter-create', { parentId: 'v1', chapterNumber: 1 })
    })
    await waitFor(() => expect(result.current.outlinerRun.isRunning).toBe(true))
    expect(result.current.activeRun).not.toBeNull()
    // Flip bookId to b2 + rerender to trigger the provider's reset effect
    bookIdRef.current = 'b2'
    rerender()
    await waitFor(() => {
      expect(result.current.activeRun).toBe(null)
    })
    expect(mockCancelOutliner).not.toHaveBeenCalled()
  })

  it('unmounting then remounting a consumer does not lose run state (切界面 spinner 不掉)', async () => {
    const h = setupWindow()
    let toggle: (next: boolean) => void = () => {}
    function Probe() {
      const ctx = useOutlinerRunCtx()
      const [show, setShow] = useState(true)
      toggle = setShow
      if (!show) return null
      return (
        <button
          onClick={() => {
            ctx.setActiveRun({ mode: 'chapter-create', label: 'probe run' })
            ctx.outlinerRun.startRun('chapter-create', { parentId: 'v1', chapterNumber: 1 })
          }}
        >
          start
        </button>
      )
    }
    const { container } = render(
      <OutlinerRunProvider bookId="b1">
        <Probe />
      </OutlinerRunProvider>,
    )
    const btn = container.querySelector('button')!
    await act(async () => {
      fireEvent.click(btn)
    })
    await act(async () => {
      toggle(false)
    })
    await act(async () => {
      toggle(true)
    })
    expect(mockRunOutliner).toHaveBeenCalledTimes(1)
    await act(async () => {
      h.fireComplete({ runId: 'run-1', bookId: 'b1', proposalId: 'p1' })
    })
  })

  it('exposes pendingProposals from doc', async () => {
    const docWithProposal = {
      schemaVersion: 1,
      bookId: 'b1',
      version: 1,
      rootId: 'root',
      nodes: {
        root: {
          id: 'root',
          type: 'book',
          children: [],
          title: '',
          synopsis: {
            synopsisTemplate: 'book-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          wordCount: 0,
          createdAt: '',
          updatedAt: '',
        },
      },
      plans: {},
      certifications: {},
      transactionJournals: {},
      proposalImpacts: {},
      codexLinks: {},
      synopsisTemplates: {},
      proposals: {
        p1: {
          id: 'p1',
          status: 'pending',
          mode: 'volume-expand',
          baseDocumentVersion: 0,
          items: [],
          usedContext: {},
          createdAt: '2026-06-22T00:00:00Z',
        },
        p2: {
          id: 'p2',
          status: 'resolved',
          resolution: 'accepted',
          mode: 'chapter-create',
          baseDocumentVersion: 0,
          items: [],
          usedContext: {},
          createdAt: '2026-06-22T00:00:00Z',
        },
      },
    }
    setupWindow()
    ;(window as unknown as { muses: { outline: { load: unknown } } }).muses.outline.load = vi
      .fn()
      .mockResolvedValue(docWithProposal)
    const { result } = renderHook(() => useOutlinerRunCtx(), { wrapper: wrapper('b1') })
    await waitFor(() => {
      expect(result.current.pendingProposals).toHaveLength(1)
    })
    expect(result.current.pendingProposals[0]!.id).toBe('p1')
  })

  it('requestOpenProposal sets pendingOpenProposalId; clearPendingOpenProposal resets it', () => {
    setupWindow()
    const { result } = renderHook(() => useOutlinerRunCtx(), { wrapper: wrapper('b1') })
    expect(result.current.pendingOpenProposalId).toBe(null)
    act(() => {
      result.current.requestOpenProposal('p1')
    })
    expect(result.current.pendingOpenProposalId).toBe('p1')
    act(() => {
      result.current.clearPendingOpenProposal()
    })
    expect(result.current.pendingOpenProposalId).toBe(null)
  })

  it('bookId switch clears pendingOpenProposalId (render-time reset)', () => {
    setupWindow()
    const { Wrapper, bookIdRef } = makeDynamicWrapper()
    const { result, rerender } = renderHook(() => useOutlinerRunCtx(), {
      wrapper: Wrapper,
    })
    act(() => {
      result.current.requestOpenProposal('p1')
    })
    expect(result.current.pendingOpenProposalId).toBe('p1')
    bookIdRef.current = 'b2'
    rerender()
    expect(result.current.pendingOpenProposalId).toBe(null)
  })
})