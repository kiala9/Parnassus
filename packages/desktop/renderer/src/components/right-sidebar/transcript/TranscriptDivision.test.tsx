// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RunIndexEntry } from '@muses/writing-contracts'
import { RunTabsProvider, useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { boardsTranscriptEnabled } from './boards/boards-flag.js'
import { TranscriptDivision } from './TranscriptDivision.js'
import { useBoardsMode } from '../../../contexts/boards-mode.js'

vi.mock('./boards/boards-flag.js', () => ({
  boardsTranscriptEnabled: vi.fn(() => false),
}))

vi.mock('../../../contexts/boards-mode.js', () => ({
  useBoardsMode: vi.fn(() => false),
}))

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

afterEach(cleanup)

describe('TranscriptDivision', () => {
  it('shows empty state when no run tab is open', () => {
    render(
      <RunTabsProvider>
        <TranscriptDivision />
      </RunTabsProvider>,
    )
    expect(screen.getByText(/尚无运行/)).toBeInTheDocument()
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

    await waitFor(() => expect(screen.getByText(/已暂存/)).toBeInTheDocument())
    expect(screen.getByText(/auditing/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '清除暂存运行' }))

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

    await waitFor(() => expect(screen.getByText(/已暂存/)).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '重试当前阶段' }))

    await waitFor(() => expect(window.muses.pipeline.retryStagedStage).toHaveBeenCalledWith('rS'))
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

    await waitFor(() => expect(screen.getByText(/已暂存/)).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '继续生成' }))

    await waitFor(() => expect(window.muses.pipeline.resumeStagedRun).toHaveBeenCalledWith('rS'))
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

    await waitFor(() => expect(screen.getByText(/已暂存/)).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '恢复决策面板' }))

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

    await waitFor(() => expect(screen.getByText(/已暂存/)).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '放行草稿' }))

    await waitFor(() => expect(window.muses.pipeline.releaseStagedStage).toHaveBeenCalledWith('rS'))
    expect(window.muses.pipeline.retryStagedStage).not.toHaveBeenCalled()
  })

  it('flag off renders legacy RunTheatre', async () => {
    vi.mocked(useBoardsMode).mockReturnValue(false)
    render(
      <RunTabsProvider>
        <AutoOpenRun entry={historyRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )
    await waitFor(() => expect(screen.getByText('历史正文')).toBeInTheDocument())
    expect(document.querySelector('.tx-theatre')).toBeInTheDocument()
    expect(document.querySelector('.tx-board-strip')).not.toBeInTheDocument()
  })

  it('flag on renders BoardsTranscript shell', async () => {
    vi.mocked(useBoardsMode).mockReturnValue(true)
    render(
      <RunTabsProvider>
        <AutoOpenRun entry={historyRun} />
        <TranscriptDivision />
      </RunTabsProvider>,
    )
    await waitFor(() => expect(document.querySelector('.tx-board-strip')).toBeInTheDocument())
    expect(document.querySelector('.tx-theatre')).not.toBeInTheDocument()
  })
})
