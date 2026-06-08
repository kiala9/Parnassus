// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeAll, describe, it, expect, vi, beforeEach } from 'vitest'
import { cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { EditorDivision } from './EditorDivision'
import { EditorTabsProvider } from '../../hooks/use-editor-tabs'
import { RightSidebarProvider } from '../../hooks/use-right-sidebar'
import type { UiState } from '../../../../shared/session'

type MusesMock = {
  uiState: { read: ReturnType<typeof vi.fn>; write: ReturnType<typeof vi.fn> }
  fs: { readFile: ReturnType<typeof vi.fn>; writeFile?: ReturnType<typeof vi.fn> }
  audit?: {
    readChapter: ReturnType<typeof vi.fn>
    resolveIssue: ReturnType<typeof vi.fn>
  }
  pipeline?: { status: ReturnType<typeof vi.fn> }
  editorPrompt?: {
    assemble: ReturnType<typeof vi.fn>
    run: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
  }
  events: {
    onBookFilesChanged: ReturnType<typeof vi.fn>
    onPipelinePhase?: ReturnType<typeof vi.fn>
    onRunEnded?: ReturnType<typeof vi.fn>
    onRunCompleted?: ReturnType<typeof vi.fn>
    onChapterSaved?: ReturnType<typeof vi.fn>
    onEditorStream?: ReturnType<typeof vi.fn>
    onEditorStreamDone?: ReturnType<typeof vi.fn>
  }
}

// CodeMirror (chapter editor) measures layout via ResizeObserver, absent in jsdom.
beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
})

beforeEach(() => {
  const initialState: UiState = {
    openTabs: [],
    activeTabId: null,
    editorTabs: {
      openFiles: [{ id: 't1', relPath: '.swarm/storyFrame.md' }],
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
      writeFile: vi.fn(async () => undefined),
    },
    audit: {
      readChapter: vi.fn(async () => ({ report: null, resolvedIds: [] })),
      resolveIssue: vi.fn(async () => ({ resolvedIds: [] })),
    },
    pipeline: {
      status: vi.fn(async () => ({ hasPipeline: false, chapter: null })),
    },
    editorPrompt: {
      assemble: vi.fn(async () => ({ system: '', user: '', matchedCharacters: [] })),
      run: vi.fn(async () => ({ streamId: 'estream123' })),
      stop: vi.fn(async () => undefined),
    },
    events: {
      onBookFilesChanged: vi.fn(() => () => undefined),
      onPipelinePhase: vi.fn(() => () => undefined),
      onRunEnded: vi.fn(() => () => undefined),
      onRunCompleted: vi.fn(() => () => undefined),
      onChapterSaved: vi.fn(() => () => undefined),
      onEditorStream: vi.fn(() => () => undefined),
      onEditorStreamDone: vi.fn(() => () => undefined),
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
      relPath: '.swarm/storyFrame.md',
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
      relPath: '.swarm/storyFrame.md',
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

  it('renders CodeEditor for a chapter file path', async () => {
    const chapterState: UiState = {
      openTabs: [],
      activeTabId: null,
      editorTabs: {
        openFiles: [{ id: 't2', relPath: '.swarm/chapters/0001/text.md' }],
        activeFileId: 't2',
      },
    }
    ;(window as unknown as { muses: MusesMock }).muses.uiState.read = vi.fn(async () => chapterState)

    const { container } = render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )

    // Chapter files mount the CodeMirror editor (not MarkdownBody) and load the doc.
    // The doc text arrives async (fs.readFile -> setLocalContent -> controlled sync),
    // so wait for the content itself, not just the editor shell.
    await waitFor(() => {
      expect(container.querySelector('.cm-editor')).toBeTruthy()
      expect(container.querySelector('.cm-content')?.textContent).toContain('body paragraph')
    })
  })

  function chapterFileState(): UiState {
    return {
      openTabs: [],
      activeTabId: null,
      editorTabs: {
        openFiles: [{ id: 't2', relPath: '.swarm/chapters/0001/text.md' }],
        activeFileId: 't2',
      },
    }
  }

  it('renders a Save button in the meta bar for chapter files', async () => {
    ;(window as unknown as { muses: MusesMock }).muses.uiState.read = vi.fn(async () => chapterFileState())
    const { container } = render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )
    await waitFor(() => {
      expect(container.querySelector('.cm-content')?.textContent).toContain('body paragraph')
    })
    expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '审稿批注' })).toBeDisabled()
  })

  it('renders undo/redo buttons for chapter files, disabled with no history yet', async () => {
    ;(window as unknown as { muses: MusesMock }).muses.uiState.read = vi.fn(async () => chapterFileState())
    const { container } = render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )
    await waitFor(() => {
      expect(container.querySelector('.cm-content')?.textContent).toContain('body paragraph')
    })
    expect(screen.getByRole('button', { name: '撤销' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '重做' })).toBeDisabled()
  })

  it('does not emphasise the save button when locked even if the buffer is dirty', async () => {
    const muses = (window as unknown as { muses: MusesMock }).muses
    muses.uiState.read = vi.fn(async () => chapterFileState())
    muses.pipeline!.status = vi.fn(async () => ({ hasPipeline: true, chapter: 1 }))

    const { container } = render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText(/编辑功能已锁/)).toBeInTheDocument()
    })

    const view = EditorView.findFromDOM(container.querySelector('.cm-content') as HTMLElement)
    expect(view).toBeTruthy()
    view!.dispatch({
      changes: { from: view!.state.doc.length, insert: ' edited' },
    })

    const saveBtn = screen.getByRole('button', { name: '保存' })
    await waitFor(() => {
      expect(saveBtn).toBeDisabled()
      expect(saveBtn.className).not.toContain('rs-editor-save-btn--dirty')
      expect(saveBtn).toHaveAttribute('title', '编辑锁定，暂不可保存')
    })
  })

  it('shows a success toast after resolving an audit comment', async () => {
    const muses = (window as unknown as { muses: MusesMock }).muses
    muses.uiState.read = vi.fn(async () => chapterFileState())
    muses.audit!.readChapter = vi.fn(async () => ({
      report: {
        reportId: 'audit-1',
        generatedAt: '2026-06-08T00:00:00.000Z',
        chapter: 1,
        passed: true,
        issues: [{
          id: 'issue-1',
          severity: 'warn',
          dimension: 'Hook Check',
          description: '断章偏弱',
          evidence: 'ghost quote not in file',
        }],
        summary: 'summary',
        generatedBy: {
          agent: { name: 'auditor', version: '0.0.1' },
          promptRef: { agent: 'auditor', version: '1.0.0', language: 'zh', domain: 'webnovel' },
          model: 'm',
          provider: 'p',
        },
      },
      resolvedIds: [],
    }))
    muses.audit!.resolveIssue = vi.fn(async () => ({ resolvedIds: ['issue-1'] }))

    render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '审稿批注' })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole('button', { name: '审稿批注' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '逐条查看' })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: '逐条查看' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '已解决 ✓' })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: '已解决 ✓' }))
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('已解决 ✓')
    })
  })

  it('Ctrl+S saves the chapter (calls fs.writeFile) without the editor being focused', async () => {
    ;(window as unknown as { muses: MusesMock }).muses.uiState.read = vi.fn(async () => chapterFileState())
    const { container } = render(
      <RightSidebarProvider>
        <EditorTabsProvider scope={{ kind: 'book', bookId: 'bk1' }}>
          <EditorDivision bookId="bk1" />
        </EditorTabsProvider>
      </RightSidebarProvider>,
    )
    await waitFor(() => {
      expect(container.querySelector('.cm-content')?.textContent).toContain('body paragraph')
    })
    const writeFile = (window as unknown as { muses: MusesMock }).muses.fs.writeFile!
    writeFile.mockClear()
    fireEvent.keyDown(document, { key: 's', ctrlKey: true })
    await waitFor(() => {
      expect(writeFile).toHaveBeenCalledWith('bk1', '.swarm/chapters/0001/text.md', expect.any(String))
    })
  })
})
