// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { App } from './App'
import type { LiveRun } from '../shared/ipc-contract'
import type { RunIndexEntry } from '@muses/writing-contracts'

// Mocking useBook/useTabs/useScratchSessions/useBookSessions/etc
// to make App render minimal structure for the test.
const mockUseRuns = vi.fn()
const mockUseLiveRuns = vi.fn()
const mockUseContinuityNotifications = vi.fn()

vi.mock('./hooks/use-runs.js', () => ({
  useRuns: () => mockUseRuns()
}))
vi.mock('./hooks/use-live-runs.js', () => ({
  useLiveRuns: () => mockUseLiveRuns()
}))
vi.mock('./hooks/use-continuity-notifications.js', () => ({
  useContinuityNotifications: () => mockUseContinuityNotifications()
}))

// Mock window.muses IPC endpoints
type TestMuses = {
  events: {
    onPipelinePhase: () => () => void
    onComposerContext: () => () => void
    onGateAutoApproved: () => () => void
    onStagedOutlineClaimed: () => () => void
    onReviseGatePending: () => () => void
    onRunError: () => () => void
    onRunStaged: () => () => void
    onStageRetryStarted: () => () => void
    onStageResumeStarted: () => () => void
    onStageReleased: () => () => void
    onRunPurged: () => () => void
    onRunCompleted: () => () => void
    onRunEnded: () => () => void
    onChapterSaved: () => () => void
    onMusesEvent: () => () => void
  }
  continuityAudit: {
    getState: () => Promise<any>
    onGateUpdated: () => () => void
  }
  outline: {
    load: () => Promise<any>
    onChange: () => () => void
    onOutlinerFailed: () => () => void
  }
  runs: {
    list: () => Promise<any[]>
  }
  liveRuns: {
    list: () => Promise<any>
    onChanged: () => () => void
  }
  uiState: {
    read: () => Promise<any>
    write: () => Promise<any>
  }
  session: {
    read: () => Promise<any>
  }
}

function installWindow() {
  ;(window as any).muses = {
    events: {
      onPipelinePhase: vi.fn(() => () => undefined),
      onComposerContext: vi.fn(() => () => undefined),
      onGateAutoApproved: vi.fn(() => () => undefined),
      onStagedOutlineClaimed: vi.fn(() => () => undefined),
      onReviseGatePending: vi.fn(() => () => undefined),
      onRunError: vi.fn(() => () => undefined),
      onRunStaged: vi.fn(() => () => undefined),
      onStageRetryStarted: vi.fn(() => () => undefined),
      onStageResumeStarted: vi.fn(() => () => undefined),
      onStageReleased: vi.fn(() => () => undefined),
      onRunPurged: vi.fn(() => () => undefined),
      onRunCompleted: vi.fn(() => () => undefined),
      onRunEnded: vi.fn(() => () => undefined),
      onChapterSaved: vi.fn(() => () => undefined),
      onMusesEvent: vi.fn(() => () => undefined),
      onProviderChanged: vi.fn(() => () => undefined),
    },
    continuityAudit: {
      getState: vi.fn().mockResolvedValue({
        consecutiveContinuityPasses: 0,
        continuityIntervalSuggestions: [],
      }),
      onGateUpdated: vi.fn(() => () => undefined),
    },
    outline: {
      load: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        bookId: 'b1',
        version: 0,
        rootId: 'root',
        nodes: { root: { id: 'root', type: 'book', children: [], title: '', synopsis: { summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] } }, contentStatus: 'planned', provenance: { source: 'human' } } },
        plans: {}, proposals: {}, transactionJournals: {}, certifications: {},
      }),
      onChange: vi.fn(() => () => undefined),
      onOutlinerFailed: vi.fn(() => () => undefined),
    },
    runs: {
      list: vi.fn().mockResolvedValue([]),
    },
    liveRuns: {
      list: vi.fn().mockResolvedValue({ snapshotVersion: 0, runs: [] }),
      onChanged: vi.fn(() => () => undefined),
    },
    uiState: {
      read: vi.fn().mockResolvedValue({ openTabs: [], activeTabId: null }),
      write: vi.fn().mockResolvedValue(undefined),
    },
    session: {
      read: vi.fn().mockResolvedValue({ id: 's1', title: 'Scratch', scope: 'scratch', scratchState: { content: '' } }),
      listScratch: vi.fn().mockResolvedValue([]),
    },
  }
}

// We mock useBeginChapter to control the gate state during App rendering
const mockUseBeginChapter = vi.fn()
vi.mock('./hooks/use-begin-chapter.js', () => ({
  useBeginChapter: () => mockUseBeginChapter()
}))

describe('App console reachability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    installWindow()
    mockUseRuns.mockReturnValue({ runs: [], refresh: vi.fn() })
    mockUseLiveRuns.mockReturnValue({ runs: [] })
    mockUseContinuityNotifications.mockReturnValue({
      pendingIntervalSuggestions: [],
      resolveIntervalSuggestion: vi.fn(),
    })
    mockUseBeginChapter.mockReturnValue({
      state: {
        runId: null,
        chapter: null,
        status: 'idle',
        reviseGate: null,
        continuityGate: null,
        storyConflictWarnings: [],
      },
      rewrittenConflicts: new Set(),
      begin: vi.fn(),
      resolveRevise: vi.fn(),
      abort: vi.fn(),
      takeover: vi.fn(),
      reset: vi.fn(),
      resolveStoryConflict: vi.fn(),
      dismissStoryConflict: vi.fn(),
      revokeStoryConflict: vi.fn(),
    })
  })

  afterEach(() => {
    cleanup()
    delete (window as any).muses
  })

  it('a pending revise gate is reachable via the console and 查看审计 dispatches open-run (status staged)', async () => {
    // 1. Setup pending revise gate in runState
    mockUseBeginChapter.mockReturnValue({
      state: {
        runId: 'r1',
        chapter: 3,
        status: 'awaiting-revise-decision',
        reviseGate: {
          runId: 'r1',
          chapter: 3,
          auditReport: {
            totalIssues: 2,
            severityCounts: { block: 2 }
          }
        },
        continuityGate: null,
        storyConflictWarnings: [],
      },
      rewrittenConflicts: new Set(),
      begin: vi.fn(),
      resolveRevise: vi.fn(),
      abort: vi.fn(),
      takeover: vi.fn(),
      reset: vi.fn(),
      resolveStoryConflict: vi.fn(),
      dismissStoryConflict: vi.fn(),
      revokeStoryConflict: vi.fn(),
    })

    // Mock resolveRunReviewEntry fallback mapping blocked -> staged
    const blockedLiveRun = { id: 'r1', type: 'revise', bookId: 'b1', chapter: 3, startedAt: 10, status: 'blocked' } as LiveRun
    mockUseLiveRuns.mockReturnValue({ runs: [blockedLiveRun] })

    const spy = vi.fn()
    window.addEventListener('parnassus:open-run', spy)

    render(<App />)

    // Find flag button and click it to open console
    // In CanvasView, the pipeline flag button has className="util-btn-pipeline" or has aria-label="通知中心"
    const flagBtn = screen.getByRole('button', { name: /通知|流水线|console/i })
    fireEvent.click(flagBtn)

    // ConsolePanel should render the revise gate card
    const ctaBtn = await screen.findByRole('button', { name: '查看审计' })
    fireEvent.click(ctaBtn)

    await waitFor(() => expect(spy).toHaveBeenCalled())
    expect((spy.mock.calls[0][0] as CustomEvent).detail).toMatchObject({
      runId: 'r1',
      chapter: 3,
      status: 'staged',
    })
  })
})
