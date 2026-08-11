// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { RunGateStoreProvider } from '../../../../contexts/run-gate-store'
import { emptySlice } from '../../../../contexts/gate-slice-reducer'
import { ReviewBoardGates } from './ReviewBoardGates'

// SP-D: ReviewBoardGates resolves gates through the per-runId store, which calls
// window.muses.pipeline.resolveReviseGate({ runId, chapter, action, selectedIssueIds? }).
// Chapter must be the authoritative slice value (never a fabricated 1).
const resolveReviseGateMock = vi.fn()
beforeEach(() => {
  ;(window as any).muses = {
    pipeline: { resolveReviseGate: resolveReviseGateMock, resolveStoryConflict: vi.fn() },
  }
  resolveReviseGateMock.mockClear()
})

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
})

const wrap = (value: any, view: any, live: boolean, onJump: any = () => {}) => {
  const s = value.state
  const initial = new Map([[s.runId, { ...emptySlice(s.runId), ...s }]]) as any
  return render(
      <RunGateStoreProvider initialGates={initial}>
        <ReviewBoardGates view={view} live={live} onJumpToProse={onJump} />
      </RunGateStoreProvider>
  )
}

describe('ReviewBoardGates revise features', () => {
  const mockResolve = vi.fn()
  const liveValue = {
    state: {
      runId: 'r1',
      chapter: 12,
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
      chapter: 12,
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
    // TBO Ship5 T3/v2: the old round folds into 审核历史 — open it, then
    // expand its summary line
    fireEvent.click(screen.getByRole('button', { name: /审核历史/ }))
    fireEvent.click(screen.getByRole('button', { name: /展开/ }))
    // Old round (seq 1) should be read-only text, no checkbox
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(1) // Only one checkbox for the picker item
    expect(checkboxes[0]).toHaveClass('c-selectable-checkbox')
    expect(screen.getByText('old issue')).toBeInTheDocument()
  })

  it('renders fallback picker when all audits are stale', () => {
    const view = {
      runId: 'r1',
      chapter: 12,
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
      chapter: 12,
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
    expect(resolveReviseGateMock).toHaveBeenCalledWith({ runId: 'r1', chapter: 12, action: 'skip' })

    // SP-D: resolving optimistically clears the gate (store.resolveRevise →
    // reduceResumeRunning), so re-render for the next action.
    cleanup()
    wrap(liveValue, view, true)
    const runBtn = screen.getByRole('button', { name: /运行 Revise/ })
    fireEvent.click(runBtn)
    expect(resolveReviseGateMock).toHaveBeenCalledWith({
      runId: 'r1',
      chapter: 12,
      action: 'run',
      selectedIssueIds: ['iss-1'],
    })
  })

  it('explains LENGTH_FAIL counts and policy while hiding accept-current', () => {
    const value = {
      ...liveValue,
      state: {
        ...liveValue.state,
        reviseGate: {
          ...liveValue.state.reviseGate,
          availableActions: ['run', 'revert', 'revert-best'],
          lengthValidation: {
      coverage: 'AVAILABLE',
      contract: {
        target: 2500,
        minAcceptable: 2125,
        metric: 'CJK_CONTENT_CHARS',
        includePunctuation: false,
        countingPolicyVersion: 'cjk-content-chars-v1',
      },
      actualCount: 2071,
      subjectHash: 'short-draft',
      valid: false,
      violation: { code: 'LENGTH_FAIL', evidenceSpans: [], overridePolicy: 'NEVER' },
          },
        },
      },
    } as any
    const view = {
      runId: 'r1',
      chapter: 12,
      prose: { attempts: [] },
      review: { blocks: [], audits: [{ seq: 2, stale: false, againstAttemptId: 'a2', report: { issues: [] } }] },
    } as any

    wrap(value, view, true)
    expect(screen.getByRole('alert')).toHaveTextContent('LENGTH_FAIL · 当前 2071 · 最低 2125 · cjk-content-chars-v1')
    expect(screen.queryByRole('button', { name: /接受现稿/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /运行 Revise/ })).toBeInTheDocument()
  })

  it('calls onJumpToProse when jump button is clicked', () => {
    const onJump = vi.fn()
    const view = {
      runId: 'r1',
      chapter: 12,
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
        chapter: 12,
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
      chapter: 12,
      prose: { attempts: [] },
      review: {
        blocks: [],
        audits: [
          { seq: 2, stale: false, againstAttemptId: 'att-2', report: { issues: [] } },
        ],
      },
    } as any

    const rs = revertLiveValue.state
    const doRender = () =>
      render(
          <RunGateStoreProvider initialGates={new Map([[rs.runId, { ...emptySlice(rs.runId), ...rs }]]) as any}>
            <ReviewBoardGates view={view} live={true} />
          </RunGateStoreProvider>
      )
    doRender()

    // Assert worse trend message
    expect(screen.getByText(/本轮改稿后审稿变差：/)).toBeInTheDocument()

    // Assert revert button
    fireEvent.click(screen.getByTitle('回到上一稿'))
    expect(resolveReviseGateMock).toHaveBeenCalledWith({ runId: 'r1', chapter: 12, action: 'revert' })

    // SP-D: resolving clears the gate; re-render for the next action.
    cleanup()
    doRender()
    fireEvent.click(screen.getByTitle('回到最优稿 · 90分'))
    expect(resolveReviseGateMock).toHaveBeenCalledWith({ runId: 'r1', chapter: 12, action: 'revert-best' })
  })

  it('disables accept when continuity is unsettled, and disables accept+run when smallCa is pending', () => {
    const mockResolve = vi.fn()
    const guardValue = {
      state: {
        runId: 'r1',
        chapter: 12,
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
      chapter: 12,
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
      chapter: 12,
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
      chapter: 12,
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
