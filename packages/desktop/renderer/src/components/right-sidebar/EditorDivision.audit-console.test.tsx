// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { EditorDivision } from './EditorDivision'
import { EditorTabsProvider } from '../../hooks/use-editor-tabs'
import { RightSidebarProvider } from '../../hooks/use-right-sidebar'
import type { UiState } from '../../../../shared/session'
import type { CodeEditorApi } from './CodeEditor'

const mockLocateLine = vi.hoisted(() => vi.fn())
const mockUseChapterAudit = vi.hoisted(() => vi.fn())

vi.mock('../../hooks/use-chapter-audit', () => ({
  useChapterAudit: mockUseChapterAudit,
}))

vi.mock('../../contexts/PromptsContext', () => ({
  useEditorPresets: () => [],
}))

vi.mock('./CodeEditor', () => ({
  CodeEditor: ({
    onReady,
    value,
  }: {
    onReady?: (api: CodeEditorApi) => void
    value: string
    onChange: (next: string) => void
  }) => {
    useEffect(() => {
      onReady?.({
        getSelection: vi.fn(() => null),
        replaceSelection: vi.fn(),
        replaceRange: vi.fn(),
        wrapSelection: vi.fn(),
        focus: vi.fn(),
        undo: vi.fn(),
        redo: vi.fn(),
        collapseSelection: vi.fn(),
        getValue: vi.fn(() => value),
        coordsAtPos: vi.fn(() => null),
        setActiveRegion: vi.fn(),
        setAuditEmbeds: vi.fn(),
        locateLine: mockLocateLine,
        addRxTrace: vi.fn(),
        toggleRxTrace: vi.fn((): 'new' | 'old' | null => 'old'),
        removeRxTrace: vi.fn(),
        clearRxTraces: vi.fn(),
      })
    }, [onReady, value])
    return (
      <div className="cm-editor">
        <div className="cm-content">{value}</div>
      </div>
    )
  },
}))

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

beforeEach(() => {
  mockLocateLine.mockReset()
  mockUseChapterAudit.mockReturnValue({
    hasReport: false,
    report: null,
    anchored: [],
    unplaced: [],
    unresolvedCount: 0,
    loading: false,
    refetch: vi.fn(),
    markResolved: vi.fn(),
    unmarkResolved: vi.fn(),
    syncResolvedIds: vi.fn(),
  })
  const mock: MusesMock = {
    uiState: {
      read: vi.fn(async () => chapterFileState()),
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

describe('EditorDivision audit console', () => {
  it('shows placed/unplaced tab counts and locate click calls onLocate with the line', async () => {
    mockUseChapterAudit.mockReturnValue({
      hasReport: true,
      report: {
        reportId: 'audit-1',
        generatedAt: '2026-06-08T00:00:00.000Z',
        chapter: 1,
        passed: true,
        issues: [],
        summary: 'summary',
        generatedBy: {
          agent: { name: 'auditor', version: '0.0.1' },
          promptRef: { agent: 'auditor', version: '1.0.0', language: 'zh', domain: 'webnovel' },
          model: 'm',
          provider: 'p',
        },
      },
      anchored: [{
        line: 3,
        issues: [{
          id: 'placed-1',
          severity: 'warn',
          dimension: 'Hook Check',
          description: '断章偏弱',
          evidence: 'body paragraph',
        }],
      }],
      unplaced: [{
        id: 'unplaced-1',
        severity: 'info',
        dimension: 'Tone',
        description: '语气突兀',
      }],
      unresolvedCount: 2,
      loading: false,
      refetch: vi.fn(),
      markResolved: vi.fn(),
      unmarkResolved: vi.fn(),
      syncResolvedIds: vi.fn(),
    })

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
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '审稿批注' })).toBeEnabled()
    })

    const eyeWrap = screen.getByRole('button', { name: '审稿批注' }).closest('.rs-editor-eye-wrap') as HTMLElement
    fireEvent.mouseEnter(eyeWrap)
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: '已定位 (1)' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: '无法定位 (1)' })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Hook Check'))
    expect(mockLocateLine).toHaveBeenCalledWith(3)
  })
})
