// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { RunGateProvider } from '../../../../contexts/run-gate'
import { ReviewBoardGates } from './ReviewBoardGates'
import { BoardsModeProvider } from '../../../../contexts/boards-mode'

const mockSetReviseSelection = vi.fn()
const mockUseGateDraft = vi.fn(() => ({
  reviseSelection: [] as string[],
  reviseSelectionSig: null as string | null,
  hydrated: true,
  setReviseSelection: mockSetReviseSelection,
}))

vi.mock('../../../../hooks/use-gate-draft', () => ({
  useGateDraft: (runId: string) => mockUseGateDraft(),
  ensureContinuitySurface: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  mockUseGateDraft.mockReset()
  mockUseGateDraft.mockReturnValue({
    reviseSelection: [],
    reviseSelectionSig: null,
    hydrated: true,
    setReviseSelection: mockSetReviseSelection,
  })
  mockSetReviseSelection.mockClear()
  localStorage.removeItem('parnassus.boardsTranscript')
})

const wrap = (value: any, view: any, live: boolean, onJump: any = () => {}) => {
  localStorage.setItem('parnassus.boardsTranscript', '1')
  return render(
    <BoardsModeProvider>
      <RunGateProvider value={value}>
        <ReviewBoardGates view={view} live={live} onJumpToProse={onJump} />
      </RunGateProvider>
    </BoardsModeProvider>
  )
}

describe('ReviewBoardGates revise features', () => {
  const mockResolve = vi.fn()
  const liveValue = {
    state: {
      runId: 'r1',
      status: 'awaiting-revise-decision',
      reviseGate: {
        auditReport: {
          overallScore: 80,
          totalIssues: 1,
          passed: false,
          moduleResults: [],
        },
        reviseIssues: [
          { id: 'iss-1', severity: 'block', dimension: 'pacing', description: 'issue 1', anchor: { line: 12 } },
        ],
      },
    },
    resolveRevise: mockResolve,
  } as any

  it('renders picker replacement on active audit card and keeps old cards read-only', () => {
    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          { seq: 1, stale: true, againstAttemptId: 'att-1', report: { issues: [{ id: 'iss-old', severity: 'info', description: 'old issue' }] } },
          { seq: 2, stale: false, againstAttemptId: 'att-2', report: { issues: [] } },
        ],
      },
    } as any

    wrap(liveValue, view, true)

    // Check that we render the picker for active round (seq 2)
    expect(screen.getByTestId('revise-picker-root')).toBeInTheDocument()
    // Old round (seq 1) should be read-only text, no checkbox
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(1) // Only one checkbox for the picker item
    expect(screen.getByText('old issue')).toBeInTheDocument()
  })

  it('renders fallback picker when all audits are stale', () => {
    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          { seq: 1, stale: true, againstAttemptId: 'att-1', report: { issues: [{ id: 'iss-old', severity: 'info', description: 'old issue' }] } },
        ],
      },
    } as any

    wrap(liveValue, view, true)

    // The fallback picker renders in the live gate container
    expect(screen.getByTestId('review-board-live-gates')).toBeInTheDocument()
    expect(screen.getByTestId('revise-picker-root')).toBeInTheDocument()
  })

  it('calls resolveRevise with skip and run options on button clicks', () => {
    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          { seq: 2, stale: false, againstAttemptId: 'att-2', report: { issues: [] } },
        ],
      },
    } as any

    wrap(liveValue, view, true)

    const acceptBtn = screen.getByRole('button', { name: /接受现稿/ })
    fireEvent.click(acceptBtn)
    expect(mockResolve).toHaveBeenCalledWith('skip')

    const runBtn = screen.getByRole('button', { name: /运行 Revise/ })
    fireEvent.click(runBtn)
    expect(mockResolve).toHaveBeenCalledWith('run', ['iss-1'])
  })

  it('calls onJumpToProse when jump button is clicked', () => {
    const onJump = vi.fn()
    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          {
            seq: 2,
            stale: false,
            againstAttemptId: 'att-2',
            report: {
              issues: [
                { id: 'iss-1', severity: 'block', dimension: 'pacing', description: 'issue 1', anchor: { line: 12 } }
              ]
            }
          },
        ],
      },
    } as any

    wrap(liveValue, view, true, onJump)

    const jumpBtn = screen.getByRole('button', { name: /跳正文/ })
    fireEvent.click(jumpBtn)
    expect(onJump).toHaveBeenCalledWith('att-2', 12)
  })

  it('handles prev and best versions, rendering worse trend and calling revert actions', () => {
    const mockResolve = vi.fn()
    const revertLiveValue = {
      state: {
        runId: 'r1',
        status: 'awaiting-revise-decision',
        reviseGate: {
          auditReport: {
            overallScore: 70,
            totalIssues: 2,
            passed: false,
            severityCounts: { block: 2 },
            moduleResults: [],
            prev: { overallScore: 80, blockCount: 1 },
            best: { overallScore: 90, blockCount: 0 },
          },
          reviseIssues: [
            { id: 'iss-1', severity: 'block', dimension: 'pacing', description: 'issue 1' },
          ],
        },
      },
      resolveRevise: mockResolve,
    } as any

    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          { seq: 2, stale: false, againstAttemptId: 'att-2', report: { issues: [] } },
        ],
      },
    } as any

    localStorage.setItem('parnassus.boardsTranscript', '1')
    render(
      <BoardsModeProvider>
        <RunGateProvider value={revertLiveValue}>
          <ReviewBoardGates view={view} live={true} />
        </RunGateProvider>
      </BoardsModeProvider>
    )

    // Assert worse trend message
    expect(screen.getByText(/本轮改稿后审稿变差：/)).toBeInTheDocument()

    // Assert revert button
    const revertBtn = screen.getByTitle('回到上一稿')
    fireEvent.click(revertBtn)
    expect(mockResolve).toHaveBeenCalledWith('revert')

    // Assert revert-best button
    const revertBestBtn = screen.getByTitle('回到最优稿 · 90分')
    fireEvent.click(revertBestBtn)
    expect(mockResolve).toHaveBeenCalledWith('revert-best')
  })

  it('disables accept when continuity is unsettled, and disables accept+run when smallCa is pending', () => {
    const mockResolve = vi.fn()
    const guardValue = {
      state: {
        runId: 'r1',
        status: 'awaiting-revise-decision',
        reviseGate: {
          auditReport: {
            overallScore: 80,
            totalIssues: 1,
            passed: false,
            severityCounts: { block: 0 },
            moduleResults: [],
          },
          reviseIssues: [
            { id: 'iss-1', severity: 'info', dimension: 'pacing', description: 'issue 1' },
          ],
          continuitySettled: false,
          smallCa: { status: 'pending' },
        },
        continuityGate: {
          pending: { some: 'risk' },
        },
      },
      resolveRevise: mockResolve,
    } as any

    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          { seq: 2, stale: false, againstAttemptId: 'att-2', report: { issues: [] } },
        ],
      },
    } as any

    wrap(guardValue, view, true)

    // Accept and Run should be disabled
    const acceptBtn = screen.getByRole('button', { name: /接受现稿/ })
    const runBtn = screen.getByRole('button', { name: /运行 Revise/ })
    expect(acceptBtn).toBeDisabled()
    expect(runBtn).toBeDisabled()

    // Hints should render
    expect(screen.getByText('请先处理上方连贯性')).toBeInTheDocument()
    expect(screen.getByText('等待小CA完成…')).toBeInTheDocument()
  })

  it('toggles selection when clicking checkbox itself', () => {
    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          { seq: 2, stale: false, againstAttemptId: 'att-2', report: { issues: [] } },
        ],
      },
    } as any

    wrap(liveValue, view, true)

    const checkbox = screen.getByRole('checkbox')
    fireEvent.click(checkbox)

    // Verify setReviseSelection was triggered to toggle selections
    expect(mockSetReviseSelection).toHaveBeenCalled()
  })

  it('prevents toggle via li or checkbox when not hydrated', () => {
    mockUseGateDraft.mockReturnValue({
      reviseSelection: [],
      reviseSelectionSig: null,
      hydrated: false,
      setReviseSelection: mockSetReviseSelection,
    })

    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          { seq: 2, stale: false, againstAttemptId: 'att-2', report: { issues: [] } },
        ],
      },
    } as any

    wrap(liveValue, view, true)

    // Verify checkbox is disabled
    const checkbox = screen.getByRole('checkbox')
    expect(checkbox).toBeDisabled()

    // Try to toggle by clicking the checkbox
    fireEvent.click(checkbox)
    expect(mockSetReviseSelection).not.toHaveBeenCalled()

    // Try to toggle by clicking the list item wrapper
    const li = screen.getByRole('listitem')
    fireEvent.click(li)
    expect(mockSetReviseSelection).not.toHaveBeenCalled()
  })
})
