// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RunTabsProvider } from '../../hooks/use-run-tabs.js'
import { EditorTabsProvider } from '../../hooks/use-editor-tabs.js'
import { RightSidebarProvider } from '../../hooks/use-right-sidebar.js'
import { WorkshopAuditTabProvider } from '../../hooks/useWorkshopAuditTab.js'
import { FoundationWeakLinksTabProvider } from '../../hooks/useFoundationWeakLinksTab.js'
import { RunGateStoreProvider } from '../../contexts/run-gate-store.js'
import { RightSidebar } from './RightSidebar.js'
import type { BookFileSnapshot } from '../../../../shared/ipc-contract.js'
import type { UiState } from '../../../../shared/session.js'

const useBookMock = vi.hoisted(() => ({
  current: null as null | { bookId: string },
}))

vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({ current: useBookMock.current }),
}))

vi.mock('../../hooks/use-session', () => ({
  useSession: () => ({ session: null }),
}))

beforeEach(() => {
  useBookMock.current = null
  const emptyUiState: UiState = { openTabs: [], activeTabId: null }
  const bookSnapshot: BookFileSnapshot = {
    bookId: 'book-1',
    chapters: [
      {
        chapter: 1,
        textPath: '.swarm/chapters/0001/text.md',
        hasText: true,
        byteCount: 12,
        title: '腰牌与晨雾',
      },
    ],
    truthFiles: [],
    settings: [],
    scannedAt: '2026-06-04T00:00:00.000Z',
  }
  ;(window as unknown as { muses: unknown }).muses = {
    fs: {
      scanBook: vi.fn().mockResolvedValue(bookSnapshot),
      readFile: vi.fn().mockResolvedValue({
        relPath: '.swarm/chapters/0001/text.md',
        content: '正文',
        truncated: false,
      }),
      writeFile: vi.fn().mockResolvedValue({ savedAt: '2026-06-04T00:00:00.000Z' }),
    },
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
      onBookFilesChanged: () => () => {},
      onBookBibleFinalSet: () => () => {},
      onRunEnded: () => () => {},
      onRunCompleted: () => () => {},
      onChapterSaved: () => () => {},
      onPipelineStream: () => () => {},
      onPipelineStreamDone: () => () => {},
      onPipelinePhase: () => () => {},
    },
    pipeline: {
      status: vi.fn().mockResolvedValue({ hasPipeline: false, chapter: null }),
    },
    uiState: {
      read: vi.fn().mockResolvedValue(emptyUiState),
      write: vi.fn(),
    },
  } as never
})

afterEach(cleanup)

describe('RightSidebar History→Transcript run open', () => {
  it('clicking a run in History opens it in Transcript', async () => {
    render(
      <RunGateStoreProvider>
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'scratch' }}>
          <RunTabsProvider>
            <WorkshopAuditTabProvider><FoundationWeakLinksTabProvider>
              <RightSidebar activeSessionId={null} />
            </FoundationWeakLinksTabProvider></WorkshopAuditTabProvider>
          </RunTabsProvider>
        </EditorTabsProvider>
      </RightSidebarProvider>
      </RunGateStoreProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Session History/i }))
    const run = await screen.findByText(/第 0012 章/)
    fireEvent.click(run)

    expect(await screen.findByText('历史正文')).toBeInTheDocument()
    expect(screen.queryByText(/尚无运行/)).not.toBeInTheDocument()
  })

  it('keeps the transcript mounted when switching to another division (Bug 1 keep-alive)', async () => {
    render(
      <RunGateStoreProvider>
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'scratch' }}>
          <RunTabsProvider>
            <WorkshopAuditTabProvider><FoundationWeakLinksTabProvider>
              <RightSidebar activeSessionId={null} />
            </FoundationWeakLinksTabProvider></WorkshopAuditTabProvider>
          </RunTabsProvider>
        </EditorTabsProvider>
      </RightSidebarProvider>
      </RunGateStoreProvider>,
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

  it('opens chapter files in Editor with the scanned chapter title', async () => {
    useBookMock.current = { bookId: 'book-1' }
    render(
      <RunGateStoreProvider>
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'book-1' }}>
          <RunTabsProvider>
            <WorkshopAuditTabProvider><FoundationWeakLinksTabProvider>
              <RightSidebar activeSessionId={null} />
            </FoundationWeakLinksTabProvider></WorkshopAuditTabProvider>
          </RunTabsProvider>
        </EditorTabsProvider>
      </RightSidebarProvider>
      </RunGateStoreProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Files/i }))
    const chapter = await screen.findByRole('button', { name: /腰牌与晨雾/ })
    fireEvent.click(chapter)

    // Title appears once — in the tab only (meta-row duplicate removed in B1).
    expect(await screen.findAllByText('第 0001 章 · 腰牌与晨雾')).toHaveLength(1)
    expect(screen.queryByText('第 0001 章 · text.md')).not.toBeInTheDocument()
  })
})
