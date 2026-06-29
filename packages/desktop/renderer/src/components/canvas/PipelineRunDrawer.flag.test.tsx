// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { cleanup, render as rtlRender, screen } from '@testing-library/react'
import { PipelineRunDrawer } from './PipelineRunDrawer'
import { RunGateProvider } from '../../contexts/run-gate'
import { BoardsModeProvider } from '../../contexts/boards-mode'

const mockRunGateValue = {
  state: {} as any,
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

function render(ui: React.ReactElement, boardsMode: boolean) {
  if (boardsMode) {
    localStorage.setItem('parnassus.boardsTranscript', '1')
  } else {
    localStorage.setItem('parnassus.boardsTranscript', '0')
  }

  return rtlRender(
    <BoardsModeProvider>
      <RunGateProvider value={mockRunGateValue as any}>
        {ui}
      </RunGateProvider>
    </BoardsModeProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.removeItem('parnassus.boardsTranscript')
})

const noop = () => {}

function makeReviseState() {
  return {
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
      reviseIssues: [],
    },
    error: null,
    chapterPath: 'books/test/ch-03',
    sources: [],
  }
}

describe('PipelineRunDrawer boardsMode gating', () => {
  it('renders ReviseGate when boardsMode is false (flag-off)', () => {
    mockRunGateValue.state = makeReviseState()

    render(
      <PipelineRunDrawer
        chapterState={mockRunGateValue.state}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
      false
    )

    // ReviseGate has a custom text and buttons. Let's assert it is rendered.
    expect(screen.getByText('查看 Writer 输出评论')).toBeInTheDocument()
    expect(screen.getByText('接受现稿')).toBeInTheDocument()
    expect(screen.getByText('进度')).toBeInTheDocument() // ProgressSection (always rendered)
  })

  it('does NOT render ReviseGate when boardsMode is true (flag-on)', () => {
    mockRunGateValue.state = makeReviseState()

    render(
      <PipelineRunDrawer
        chapterState={mockRunGateValue.state}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
      true
    )

    // ReviseGate should not be present
    expect(screen.queryByText('查看 Writer 输出评论')).not.toBeInTheDocument()
    expect(screen.queryByText('接受现稿')).not.toBeInTheDocument()
    // ProgressSection should still be rendered (票根)
    expect(screen.getByText('进度')).toBeInTheDocument()
  })
})
