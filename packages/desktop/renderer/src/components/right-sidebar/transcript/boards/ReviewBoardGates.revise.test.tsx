// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { RunGateProvider } from '../../../../contexts/run-gate'
import { ReviewBoardGates } from './ReviewBoardGates'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const wrap = (value: any, view: any, live: boolean, onJump: any = () => {}) =>
  render(
    <RunGateProvider value={value}>
      <ReviewBoardGates view={view} live={live} onJumpToProse={onJump} />
    </RunGateProvider>
  )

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
    expect(screen.getByTestId('revise-gate-picker')).toBeInTheDocument()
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
    expect(screen.getByTestId('revise-gate-picker')).toBeInTheDocument()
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
})
