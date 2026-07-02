// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { cleanup, render as rtlRender, screen } from '@testing-library/react'
import { RunGateProvider } from '../../../../contexts/run-gate'
import { RunGateStoreProvider } from '../../../../contexts/run-gate-store'
import { emptySlice } from '../../../../contexts/gate-slice-reducer'
import { PipelineRunDrawer } from '../../../canvas/PipelineRunDrawer'
import { ReviewBoardGates } from './ReviewBoardGates'

const mockRunGateValue = {
  state: {
    runId: 'r1',
    status: 'awaiting-revise-decision',
    phase: 'awaiting_revise_decision',
    chapter: 3,
    tokensPrompt: 100,
    tokensCompletion: 200,
    llmCallCount: 5,
    cost: 0.0123,
    costByPhase: {},
    durationMs: 12000,
    logTail: [],
    reviseGate: {
      auditReport: {
        overallScore: 80,
        totalIssues: 1,
        passed: true,
        severityCounts: { block: 0, warn: 0, info: 0 },
        moduleResults: [],
      },
      reviseIssues: [
        { id: 'iss-1', severity: 'block', dimension: 'pacing', description: 'issue 1' },
      ],
    },
    continuityGate: {
      phase: 'c-phase',
      pending: { some: 'data' },
    },
    storyConflictWarnings: [{ id: 'w1', text: 'conflict warning', chapters: [3] }],
    storyConflictDecisions: [{ warningId: 'w1', action: 'accept-new' }],
    continuityAuditDue: false,
    error: null,
    chapterPath: 'books/test/ch-03',
    sources: [],
  } as any,
  rewrittenConflicts: new Set(),
  begin: vi.fn(),
  resolveRevise: vi.fn(),
  abort: vi.fn(),
  takeover: vi.fn(),
  reset: vi.fn(),
  resolveStoryConflict: vi.fn(),
  dismissStoryConflict: vi.fn(),
  revokeStoryConflict: vi.fn(),
}

const mockView = {
  runId: 'r1',
  prose: { attempts: [] },
  review: {
    blocks: [],
    audits: [
      {
        seq: 1,
        stale: false,
        againstAttemptId: 'att-1',
        report: {
          issues: [
            { id: 'iss-1', severity: 'block', dimension: 'pacing', description: 'issue 1' },
          ],
        },
      },
    ],
  },
} as any

function renderTree() {
  return rtlRender(
    <RunGateProvider value={mockRunGateValue as any}>
        <RunGateStoreProvider
          initialGates={new Map([['r1', { ...emptySlice('r1'), ...mockRunGateValue.state }]]) as any}
        >
          <div>
            <PipelineRunDrawer
              chapterState={mockRunGateValue.state}
              bookbibleState={null}
              onAbort={vi.fn()}
              onDismiss={vi.fn()}
            />
            <ReviewBoardGates
              view={mockView}
              live={true}
              onJumpToProse={vi.fn()}
            />
          </div>
        </RunGateStoreProvider>
    </RunGateProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('gate single host guard (SP-E: boards is the only gate host)', () => {
  it('renders gates only in the ReviewBoard even with the drawer mounted alongside', () => {
    renderTree()

    // ReviseGate lives in the board as the picker; the drawer renders none
    expect(screen.queryAllByTestId('revise-gate-root').length).toBe(0)
    expect(screen.queryAllByTestId('revise-picker-root').length).toBe(1)

    // ContinuityGate — exactly one host
    expect(screen.queryAllByTestId('continuity-gate-root').length).toBe(1)

    // StoryConflict — exactly one host
    expect(screen.queryAllByTestId('story-conflict-root').length).toBe(1)
  })
})
