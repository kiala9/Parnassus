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
    setAuditEmbeds: vi.fn(),
    locateLine: vi.fn(),
    addRxTrace: vi.fn(),
    toggleRxTrace: vi.fn((): 'new' | 'old' | null => 'old'),
    removeRxTrace: vi.fn(),
    clearRxTraces: vi.fn(),
    ...over,
  }
}

/** Install the window.muses stream stub BEFORE renderHook (the hook's effect
 *  subscribes at mount). Returns emitters to drive the stream. */
function stubMusesStream() {
  let onStream: ((p: { streamId: string; delta: string }) => void) | undefined
  let onDone: ((p: { streamId: string; ok: boolean; error?: string }) => void) | undefined
  ;(window as unknown as { muses: unknown }).muses = {
    editorPrompt: { run: vi.fn(async () => ({ streamId: 's1' })), stop: vi.fn() },
    events: {
      onEditorStream: (cb: typeof onStream) => { onStream = cb; return () => {} },
      onEditorStreamDone: (cb: typeof onDone) => { onDone = cb; return () => {} },
    },
  }
  return {
    emitDelta: (delta: string) => onStream?.({ streamId: 's1', delta }),
    emitDone: () => onDone?.({ streamId: 's1', ok: true }),
  }
}

/** Drive a full rewrite stream: start → first delta → done. */
async function streamToDone(
  result: { current: ReturnType<typeof useEditorRewrite> },
  stream: ReturnType<typeof stubMusesStream>,
) {
  await act(async () => {
    await result.current.start({
      bookId: 'b', chapter: 1, promptId: 'p', selection: '旧文', range: { from: 4, to: 6 },
    })
  })
  act(() => {
    stream.emitDelta('新的文本')
    stream.emitDone()
  })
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

describe('useEditorRewrite — RX view toggle (redaction-reveal T4)', () => {
  it('toggleView is a no-op unless done', () => {
    const editorApi = mockApi()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    act(() => result.current.toggleView())
    expect(editorApi.addRxTrace).not.toHaveBeenCalled()
    expect(result.current.view).toBe('new')
  })

  it('done → toggleView registers the live trace once and flips the view', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    await streamToDone(result, stream)
    expect(result.current.state).toBe('done')
    act(() => result.current.toggleView())
    expect(editorApi.addRxTrace).toHaveBeenCalledTimes(1)
    expect(editorApi.addRxTrace).toHaveBeenCalledWith(
      expect.objectContaining({ from: 4, oldText: '旧文' }),
    )
    expect(result.current.view).toBe('old')
  })

  it('accept in 原文态 flips back to 改文 view and KEEPS the trace (no removal)', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    await streamToDone(result, stream)
    act(() => result.current.toggleView())
    act(() => result.current.accept())
    // flipped back so the reader sees the accepted 改文…
    expect(editorApi.toggleRxTrace).toHaveBeenCalledTimes(2) // to old, then back
    // …and the settled trace survives the session (spec: 存续到切档)
    expect(editorApi.removeRxTrace).not.toHaveBeenCalled()
    expect(result.current.state).toBe('idle')
  })

  it('accept without ever toggling still leaves a trace', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    await streamToDone(result, stream)
    act(() => result.current.accept())
    expect(editorApi.addRxTrace).toHaveBeenCalledTimes(1)
    expect(editorApi.removeRxTrace).not.toHaveBeenCalled()
  })

  it('reject removes the live trace and reverts — no trace left behind', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    await streamToDone(result, stream)
    act(() => result.current.toggleView())
    act(() => result.current.reject())
    expect(editorApi.removeRxTrace).toHaveBeenCalledTimes(1)
    expect(editorApi.replaceRange).toHaveBeenLastCalledWith(4, 8, '旧文') // revert
    expect(result.current.state).toBe('idle')
  })
})
