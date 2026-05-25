// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { EditorDivision } from './EditorDivision'
import { EditorTabsProvider } from '../../hooks/use-editor-tabs'
import { RightSidebarProvider } from '../../hooks/use-right-sidebar'
import type { UiState } from '../../../../shared/session'

type MusesMock = {
  uiState: { read: ReturnType<typeof vi.fn>; write: ReturnType<typeof vi.fn> }
  fs: { readFile: ReturnType<typeof vi.fn> }
  events: { onBookFilesChanged: ReturnType<typeof vi.fn> }
}

beforeEach(() => {
  const initialState: UiState = {
    openTabs: [],
    activeTabId: null,
    editorTabs: {
      openFiles: [{ id: 't1', relPath: '.swarm/chapters/0001/text.md' }],
      activeFileId: 't1',
    },
  }
  const mock: MusesMock = {
    uiState: {
      read: vi.fn(async () => initialState),
      write: vi.fn(async () => undefined),
    },
    fs: {
      readFile: vi.fn(async (_bookId, relPath) => ({
        relPath,
        content: '# Title\n\nbody paragraph',
        truncated: false,
      })),
    },
    events: {
      onBookFilesChanged: vi.fn(() => () => undefined),
    },
  }
  ;(window as unknown as { muses: MusesMock }).muses = mock
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { muses?: MusesMock }).muses
})

describe('EditorDivision', () => {
  it('renders restored tab body via fs.readFile + MarkdownBody', async () => {
    render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )
    await waitFor(() => expect(screen.getByText('Title')).toBeInTheDocument())
    expect(screen.getByText('body paragraph')).toBeInTheDocument()
  })

  it('shows NoFileSelectedState when no tabs', async () => {
    ;(window as unknown as { muses: MusesMock }).muses.uiState.read = vi.fn(
      async () => ({ openTabs: [], activeTabId: null }),
    )
    render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )
    await waitFor(() => expect(screen.getByText('未选择文件')).toBeInTheDocument())
  })

  it('shows truncated banner when fs.readFile returns truncated:true', async () => {
    ;(window as unknown as { muses: MusesMock }).muses.fs.readFile = vi.fn(async () => ({
      relPath: '.swarm/chapters/0001/text.md',
      content: 'head',
      truncated: true,
    }))
    render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )
    await waitFor(() => expect(screen.getByText(/超过 2MB/)).toBeInTheDocument())
  })

  it('shows "(文件已删除)" when content empty', async () => {
    ;(window as unknown as { muses: MusesMock }).muses.fs.readFile = vi.fn(async () => ({
      relPath: '.swarm/chapters/0001/text.md',
      content: '',
      truncated: false,
    }))
    render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )
    await waitFor(() => expect(screen.getByText('(文件已删除)')).toBeInTheDocument())
  })
})
