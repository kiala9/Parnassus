// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { RunsKanbanPage } from './RunsKanbanPage'
import type { LiveRun } from '../../../../shared/ipc-contract'

// Mock hooks
const mockUseLiveRuns = vi.hoisted(() => vi.fn())
const mockUseBook = vi.hoisted(() => vi.fn())

vi.mock('../../hooks/use-live-runs', () => ({
  useLiveRuns: mockUseLiveRuns,
}))

vi.mock('../../hooks/use-book', () => ({
  useBook: mockUseBook,
}))

const mockRun = (overrides: Partial<LiveRun> & { id: string }): LiveRun => ({
  type: 'chapter-write',
  bookId: 'book-1',
  chapter: 1,
  status: 'running',
  startedAt: Date.now() - 10000,
  ...overrides,
} as unknown as LiveRun)

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('RunsKanbanPage', () => {
  it('renders three columns and groups cards accordingly', () => {
    mockUseLiveRuns.mockReturnValue({
      runs: [
        mockRun({ id: 'run1', status: 'running' }),
        mockRun({ id: 'run2', status: 'blocked', blockReason: 'pending-proposal' }),
        mockRun({ id: 'run3', status: 'done', endedAt: Date.now() - 1000 }),
      ],
      command: vi.fn(),
    })

    mockUseBook.mockReturnValue({
      current: { bookId: 'book-1', bookTitle: '疑点系统' },
      recent: [],
    })

    const { container } = render(<RunsKanbanPage onClose={vi.fn()} />)

    // Verify lanes exist
    expect(screen.getByText('Running')).toBeInTheDocument()
    expect(screen.getByText('Blocked · 安全阀')).toBeInTheDocument()
    expect(screen.getByText('Done · Failed')).toBeInTheDocument()

    // Verify runs appear in the document
    expect(screen.getByText('#run1')).toBeInTheDocument()
    expect(screen.getByText('#run2')).toBeInTheDocument()
    expect(screen.getByText('#run3')).toBeInTheDocument()
    expect(container.querySelector('.c-status-dot--info')).toBeInTheDocument()
    expect(container.querySelector('.c-status-dot--warn')).toBeInTheDocument()
    expect(container.querySelector('.c-status-dot--success')).toBeInTheDocument()
  })

  it('filters out completed cards older than 5 minutes', () => {
    const freshRun = mockRun({ id: 'fres', status: 'done', endedAt: Date.now() - 1000 })
    const oldRun = mockRun({ id: 'old', status: 'done', endedAt: Date.now() - 6 * 60 * 1000 })

    mockUseLiveRuns.mockReturnValue({
      runs: [freshRun, oldRun],
      command: vi.fn(),
    })

    mockUseBook.mockReturnValue({
      current: { bookId: 'book-1', bookTitle: '疑点系统' },
      recent: [],
    })

    render(<RunsKanbanPage onClose={vi.fn()} />)

    expect(screen.getByText('#fres')).toBeInTheDocument()
    expect(screen.queryByText('#old')).toBeNull()
  })

  it('limits to 20 most recent completed cards', () => {
    const completedRuns: LiveRun[] = Array.from({ length: 25 }, (_, i) =>
      mockRun({ id: `r${i.toString().padStart(3, '0')}`, status: 'done', endedAt: Date.now() - i * 1000 })
    )

    mockUseLiveRuns.mockReturnValue({
      runs: completedRuns,
      command: vi.fn(),
    })

    mockUseBook.mockReturnValue({
      current: { bookId: 'book-1', bookTitle: '疑点系统' },
      recent: [],
    })

    render(<RunsKanbanPage onClose={vi.fn()} />)

    // The first 20 should be rendered (r000 to r019)
    for (let i = 0; i < 20; i++) {
      const expectedId = `r${i.toString().padStart(3, '0')}`
      expect(screen.getByText(`#${expectedId}`)).toBeInTheDocument()
    }
    // The older ones should not be rendered
    expect(screen.queryByText('#r020')).toBeNull()
  })

  it('toggles compact visual state (.done-collapsed) on collapse click', () => {
    mockUseLiveRuns.mockReturnValue({
      runs: [mockRun({ id: 'run-completed', status: 'done', endedAt: Date.now() - 1000 })],
      command: vi.fn(),
    })

    mockUseBook.mockReturnValue({
      current: { bookId: 'book-1', bookTitle: '疑点系统' },
      recent: [],
    })

    const { container } = render(<RunsKanbanPage onClose={vi.fn()} />)

    const card = container.querySelector('.agk-card')
    expect(card).not.toHaveClass('done-collapsed')

    // Click collapse/fold button
    const foldBtn = screen.getByLabelText('折叠')
    fireEvent.click(foldBtn)

    expect(card).toHaveClass('done-collapsed')
  })

  it('triggers commands and routes surface kind successfully', async () => {
    const cmdSpy = vi.fn().mockResolvedValue({
      kind: 'surface',
      route: { name: 'openReviseGate', runId: 'run-1' },
    })

    mockUseLiveRuns.mockReturnValue({
      runs: [mockRun({ id: 'run-1', status: 'blocked', blockReason: 'awaiting-gate' })],
      command: cmdSpy,
    })

    mockUseBook.mockReturnValue({
      current: { bookId: 'book-1', bookTitle: '疑点系统' },
      recent: [],
    })

    const onCloseSpy = vi.fn()
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent')

    render(<RunsKanbanPage onClose={onCloseSpy} />)

    const unblockBtn = screen.getByText('解阻塞')
    fireEvent.click(unblockBtn)

    expect(cmdSpy).toHaveBeenCalledWith('run-1', 'unblock')

    await waitFor(() => {
      expect(onCloseSpy).toHaveBeenCalled()
      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.any(CustomEvent)
      )
    })

    const dispatchedEvent = dispatchSpy.mock.calls.find(
      (c) => c[0] instanceof CustomEvent && c[0].type === 'parnassus:open-revise-gate'
    )?.[0] as CustomEvent
    expect(dispatchedEvent.detail).toEqual({ runId: 'run-1' })
  })

  it('handles disabled kind by setting button attribute title and disabled status', async () => {
    const cmdSpy = vi.fn().mockResolvedValue({
      kind: 'disabled',
      reason: '管线已经终止，无法中止',
    })

    mockUseLiveRuns.mockReturnValue({
      runs: [mockRun({ id: 'run-1', status: 'running' })],
      command: cmdSpy,
    })

    mockUseBook.mockReturnValue({
      current: { bookId: 'book-1', bookTitle: '疑点系统' },
      recent: [],
    })

    render(<RunsKanbanPage onClose={vi.fn()} />)

    const abortBtn = screen.getByText('中止')
    fireEvent.click(abortBtn)

    expect(cmdSpy).toHaveBeenCalledWith('run-1', 'abort')

    await waitFor(() => {
      expect(abortBtn).toBeDisabled()
      expect(abortBtn).toHaveAttribute('title', '管线已经终止，无法中止')
    })
  })
})
