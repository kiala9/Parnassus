// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useEditorRewrite } from './use-editor-rewrite'
import type { CodeEditorApi } from '../components/right-sidebar/CodeEditor'

function mockApi(over: Partial<CodeEditorApi> = {}): CodeEditorApi {
  return {
    getSelection: vi.fn(() => null),
    replaceSelection: vi.fn(),
    replaceRange: vi.fn(),
    wrapSelection: vi.fn(),
    focus: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    collapseSelection: vi.fn(),
    getValue: vi.fn(() => ''),
    coordsAtPos: vi.fn(() => null),
    setActiveRegion: vi.fn(),
    setAuditMarkers: vi.fn(),
    setAuditEmbeds: vi.fn(),
    ...over,
  }
}

describe('useEditorRewrite — session end deselects', () => {
  it('accept goes idle and collapses the selection so the toolbar does not persist', () => {
    const editorApi = mockApi()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    act(() => {
      result.current.accept()
    })
    expect(result.current.state).toBe('idle')
    expect(editorApi.collapseSelection).toHaveBeenCalled()
  })

  it('reject collapses the selection as well', () => {
    const editorApi = mockApi()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    act(() => {
      result.current.reject()
    })
    expect(editorApi.collapseSelection).toHaveBeenCalled()
  })
})
