// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import React, { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import type { RunIndexEntry } from '@muses/writing-contracts'
import { RunTabsProvider, useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { TranscriptDivision } from './TranscriptDivision.js'
import { RunGateStoreProvider } from '../../../contexts/run-gate-store.js'
import { RightSidebarProvider } from '../../../hooks/use-right-sidebar.js'
import { WorkshopAuditTabProvider } from '../../../hooks/useWorkshopAuditTab.js'
import { FoundationWeakLinksTabProvider } from '../../../hooks/useFoundationWeakLinksTab.js'

// SP-D: the boards transcript shell renders ReviewBoardGates, which reads the
// per-runId gate store. None of these runs are live, so an empty store provider
// is sufficient (no slice → no gate rendered). TranscriptDivision also reads
// the workshop-audit-tab context (audit peer tab, 05e553f7), which itself needs
// the right-sidebar context — mirror the App.tsx/sibling-test provider stack.
function render(ui: React.ReactElement) {
  return rtlRender(
    <RightSidebarProvider>
      <RunGateStoreProvider>
        <WorkshopAuditTabProvider>
          <FoundationWeakLinksTabProvider>{ui}</FoundationWeakLinksTabProvider>
        </WorkshopAuditTabProvider>
      </RunGateStoreProvider>
    </RightSidebarProvider>,
  )
}

const historyRun: RunIndexEntry = { runId: 'rH', bookId: 'book-1', chapter: 9, startedAt: 1, status: 'completed' }
const stagedRun: RunIndexEntry = { runId: 'rS', bookId: 'book-1', chapter: 12, startedAt: 2, status: 'staged' }

function AutoOpenRun({ entry }: { entry: RunIndexEntry }) {
  const { openRun } = useRunTabsContext()
  useEffect(() => {
    openRun(entry)
  }, [entry, openRun])
  return null
}

beforeEach(() => {
  const purgeStagedRun = vi.fn().mockResolvedValue({ purgedRefs: 1 })
  const retryStagedStage = vi.fn().mockResolvedValue({ runId: 'rS', stage: 'auditing', nextAttempt: 2 })
  const resumeStagedRun = vi.fn().mockResolvedValue({
    runId: 'rS',
    stage: 'writing',
    attempt: 2,
    degraded: true,
  })
  const takeoverStagedRun = vi.fn().mockResolvedValue({
    runId: 'rS',
    phase: 'awaiting_decisions',
    attempt: 1,
    degraded: false,
  })
  const releaseStagedStage = vi.fn().mockResolvedValue({
    runId: 'rS',
    stage: 'writing',
    productRef: 'checkpoints/writing-attempt-1.json',
  })
  ;(window as unknown as { muses: unknown }).muses = {
    pipeline: {
      purgeStagedRun,
      retryStagedStage,
      resumeStagedRun,
      takeoverStagedRun,
      releaseStagedStage,
    },
    runs: {
      read: vi.fn().mockResolvedValue({
        meta: {
          runId: 'rH',
          chapter: 9,
          bookId: 'b',
          startedAt: 1,
          status: 'completed',
          recordingComplete: false,
        },
        events: [
          { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
          { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: '历史正文' },
        ],
      }),
    },
    events: {
      onPipelineStream: () => () => {},
      onPipelineStreamDone: () => () => {},
      onPipelinePhase: () => () => {},
    },
  } as never
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('TranscriptDivision', () => {
  it('shows empty state when no run tab is open', () => {
    render(
      <RunTabsProvider>
        <TranscriptDivision />
      </RunTabsProvider>,
    )
    expect(screen.getByText(/尚无运行/)).toBeInTheDocument()
  })

  it('marks a foreign-book tab with the 外书 pill and scopes its read (SP-K T7)', async () => {
    const foreignRun: RunIndexEntry = {
      runId: 'rF', bookId: 'book-other', chapter: 3, startedAt: 5, status: 'completed',
    }
    render(
      <RunTabsProvider>
        <AutoOpenRun entry={foreignRun} />
        <TranscriptDivision currentBookId="book-1" />
      </RunTabsProvider>,
    )
    await waitFor(() => expect(screen.getByText('外书')).toBeInTheDocument())
    expect(screen.getByTitle('所属书：book-other')).toBeInTheDocument()
    const readMock = (window as unknown as {
      muses: { runs: { read: ReturnType<typeof vi.fn> } }
    }).muses.runs.read
    await waitFor(() => expect(readMock).toHaveBeenCalledWith('rF', 'book-other'))
  })

  it('same-book tab renders no 外书 pill (hide-on-undef degradation too)', async () => {
    render(
      <RunTabsProvider>
        <AutoOpenRun entry={historyRun} />
        <TranscriptDivision currentBookId="book-1" />
      </RunTabsProvider>,
    )
    await waitFor(() => expect(screen.getByText(/第 0009 章/)).toBeInTheDocument())
    expect(screen.queryByText('外书')).not.toBeInTheDocument()
  })

  it('renders an opened history run with incomplete-recording banner', async () => {
    render(
      <RunTabsProvider>
        <AutoOpenRun entry={historyRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )
    await waitFor(() => expect(screen.getByText('历史正文')).toBeInTheDocument())
    expect(screen.getByText(/第 0009 章/)).toBeInTheDocument()
    expect(screen.getByText(/此运行录像不完整/)).toBeInTheDocument()
    expect(screen.queryByTitle('新建')).not.toBeInTheDocument()
  })

  it('renders staged run controls and purges the staged tab', async () => {
    const localPurged = vi.fn()
    window.addEventListener('parnassus:run-purged', localPurged)
    vi.mocked(window.muses.runs.read).mockResolvedValueOnce({
      meta: {
        runId: 'rS',
        chapter: 12,
        bookId: 'b',
        startedAt: 2,
        status: 'staged',
        recordingComplete: true,
        staged: {
          reason: 'stage-error',
          phase: 'auditing',
          message: 'auditor JSON failed',
          recoverable: true,
          availableActions: ['purge'],
        },
      },
      events: [],
    })

    render(
      <RunTabsProvider>
        <AutoOpenRun entry={stagedRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )

    await waitFor(() => expect(document.querySelector('.tkr-inline')).not.toBeNull())
    expect(screen.getByText('已暂存')).toBeInTheDocument()
    expect(screen.getAllByText(/AUDITING/).length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: '清除' })[0]!)

    await waitFor(() => expect(window.muses.pipeline.purgeStagedRun).toHaveBeenCalledWith('rS'))
    expect(localPurged).toHaveBeenCalledWith(expect.objectContaining({
      detail: { runId: 'rS', chapter: 12, purgedRefs: 1 },
    }))
    await waitFor(() => expect(screen.getByText(/尚无运行/)).toBeInTheDocument())
    window.removeEventListener('parnassus:run-purged', localPurged)
  })

  it('shows a retry button for retriable staged runs and calls retryStagedStage', async () => {
    vi.mocked(window.muses.runs.read).mockResolvedValueOnce({
      meta: {
        runId: 'rS',
        chapter: 12,
        bookId: 'b',
        startedAt: 2,
        status: 'staged',
        recordingComplete: true,
        staged: {
          reason: 'stage-error',
          phase: 'auditing',
          message: 'auditor JSON failed',
          recoverable: true,
          availableActions: ['retry', 'purge'],
        },
      },
      events: [],
    })

    render(
      <RunTabsProvider>
        <AutoOpenRun entry={stagedRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )

    await waitFor(() => expect(document.querySelector('.tkr-inline')).not.toBeNull())
    fireEvent.click(screen.getAllByRole('button', { name: '重试' })[0]!)

    await waitFor(() => expect(window.muses.pipeline.retryStagedStage).toHaveBeenCalledWith('rS', 12))
    expect(window.muses.pipeline.purgeStagedRun).not.toHaveBeenCalled()
  })

  it('shows a resume button for resumable staged runs and calls resumeStagedRun', async () => {
    vi.mocked(window.muses.runs.read).mockResolvedValueOnce({
      meta: {
        runId: 'rS',
        chapter: 12,
        bookId: 'b',
        startedAt: 2,
        status: 'staged',
        recordingComplete: true,
        staged: {
          reason: 'stage-error',
          phase: 'writing',
          message: 'writer stopped at length',
          recoverable: true,
          availableActions: ['resume', 'retry', 'purge'],
        },
      },
      events: [],
    })

    render(
      <RunTabsProvider>
        <AutoOpenRun entry={stagedRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )

    await waitFor(() => expect(document.querySelector('.tkr-inline')).not.toBeNull())
    fireEvent.click(screen.getAllByRole('button', { name: '继续' })[0]!)

    await waitFor(() => expect(window.muses.pipeline.resumeStagedRun).toHaveBeenCalledWith('rS', 12))
    expect(window.muses.pipeline.retryStagedStage).not.toHaveBeenCalled()
  })

  it('offers gate takeover for recoverable awaiting_decisions runs even when old metadata only has purge', async () => {
    const onTakeover = vi.fn()
    window.addEventListener('parnassus:takeover-staged-run', onTakeover)
    vi.mocked(window.muses.runs.read).mockResolvedValueOnce({
      meta: {
        runId: 'rS',
        chapter: 12,
        bookId: 'b',
        startedAt: 2,
        status: 'staged',
        recordingComplete: true,
        staged: {
          reason: 'user-cancelled',
          phase: 'awaiting_decisions',
          message: 'cancelled by user',
          recoverable: true,
          availableActions: ['purge'],
        },
      },
      events: [],
    })

    render(
      <RunTabsProvider>
        <AutoOpenRun entry={stagedRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )

    await waitFor(() => expect(document.querySelector('.tkr-inline')).not.toBeNull())
    fireEvent.click(screen.getAllByRole('button', { name: '恢复决策' })[0]!)

    expect(onTakeover).toHaveBeenCalledWith(expect.objectContaining({
      detail: { chapter: 12 },
    }))
    expect(window.muses.pipeline.resumeStagedRun).not.toHaveBeenCalled()
    window.removeEventListener('parnassus:takeover-staged-run', onTakeover)
  })

  it('shows a release button for releasable staged runs and calls releaseStagedStage', async () => {
    vi.mocked(window.muses.runs.read).mockResolvedValueOnce({
      meta: {
        runId: 'rS',
        chapter: 12,
        bookId: 'b',
        startedAt: 2,
        status: 'staged',
        recordingComplete: true,
        staged: {
          reason: 'contract-violation',
          phase: 'writing',
          message: 'writer below softMin',
          recoverable: true,
          availableActions: ['release', 'retry', 'purge'],
        },
      },
      events: [],
    })

    render(
      <RunTabsProvider>
        <AutoOpenRun entry={stagedRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )

    await waitFor(() => expect(document.querySelector('.tkr-inline')).not.toBeNull())
    fireEvent.click(screen.getAllByRole('button', { name: '放行' })[0]!)

    await waitFor(() => expect(window.muses.pipeline.releaseStagedStage).toHaveBeenCalledWith('rS', 12))
    expect(window.muses.pipeline.retryStagedStage).not.toHaveBeenCalled()
  })

  it('renders the BoardsTranscript shell', async () => {
    render(
      <RunTabsProvider>
        <AutoOpenRun entry={historyRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )
    await waitFor(() => expect(document.querySelector('.tx-board-strip')).toBeInTheDocument())
    expect(document.querySelector('.tx-theatre')).not.toBeInTheDocument()
  })

  it('reads the archive exactly once (SP-E T2 single acquisition)', async () => {
    render(
      <RunTabsProvider>
        <AutoOpenRun entry={historyRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )
    await waitFor(() => expect(document.querySelector('.tx-board-strip')).toBeInTheDocument())
    expect(window.muses.runs.read).toHaveBeenCalledTimes(1)
    // Boards mode still shows the incomplete-recording banner — sourced from
    // BoardsView.recordingComplete (T1), no longer from the legacy RunView.
    expect(screen.getByText(/此运行录像不完整/)).toBeInTheDocument()
  })
})
