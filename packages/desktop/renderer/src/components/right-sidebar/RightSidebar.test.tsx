// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RunTabsProvider } from '../../hooks/use-run-tabs.js'
import { EditorTabsProvider } from '../../hooks/use-editor-tabs.js'
import { RightSidebarProvider } from '../../hooks/use-right-sidebar.js'
import { RightSidebar } from './RightSidebar.js'

vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({ current: null }),
}))

vi.mock('../../hooks/use-session', () => ({
  useSession: () => ({ session: null }),
}))

beforeEach(() => {
  ;(window as unknown as { muses: unknown }).muses = {
    runs: {
      list: vi.fn().mockResolvedValue([
        { runId: 'rA', chapter: 12, startedAt: 2000, status: 'completed' },
      ]),
      read: vi.fn().mockResolvedValue({
        meta: {
          runId: 'rA',
          chapter: 12,
          bookId: 'b',
          startedAt: 2000,
          status: 'completed',
          recordingComplete: true,
        },
        events: [
          { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
          { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: '历史正文' },
        ],
      }),
    },
    events: {
      onRunEnded: () => () => {},
      onPipelineStream: () => () => {},
      onPipelineStreamDone: () => () => {},
      onPipelinePhase: () => () => {},
    },
    uiState: {
      read: vi.fn().mockResolvedValue(null),
      write: vi.fn(),
    },
  } as never
})

afterEach(cleanup)

describe('RightSidebar History→Transcript run open', () => {
  it('clicking a run in History opens it in Transcript', async () => {
    render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'scratch' }}>
          <RunTabsProvider>
            <RightSidebar activeSessionId={null} />
          </RunTabsProvider>
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Session History/i }))
    const run = await screen.findByText(/第 0012 章/)
    fireEvent.click(run)

    expect(await screen.findByText('历史正文')).toBeInTheDocument()
    expect(screen.queryByText(/尚无运行/)).not.toBeInTheDocument()
  })

  it('keeps the transcript mounted when switching to another division (Bug 1 keep-alive)', async () => {
    render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'scratch' }}>
          <RunTabsProvider>
            <RightSidebar activeSessionId={null} />
          </RunTabsProvider>
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Session History/i }))
    fireEvent.click(await screen.findByText(/第 0012 章/))
    expect(await screen.findByText('历史正文')).toBeInTheDocument()

    // Switch away to another division. With conditional unmounting the
    // transcript (and its accumulated run state) would be torn down; the
    // keep-alive wrapper keeps it in the DOM (hidden) so it survives.
    fireEvent.click(screen.getByRole('button', { name: /Session History/i }))
    expect(screen.getByText('历史正文')).toBeInTheDocument()
  })
})
