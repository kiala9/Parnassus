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
  const run = vi.fn(async () => ({ streamId: 's1' }))
  const stop = vi.fn()
  ;(window as unknown as { muses: unknown }).muses = {
    editorPrompt: { run, stop },
    events: {
      onEditorStream: (cb: typeof onStream) => { onStream = cb; return () => {} },
      onEditorStreamDone: (cb: typeof onDone) => { onDone = cb; return () => {} },
    },
  }
  return {
    run,
    stop,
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

describe('useEditorRewrite — Synopsis target', () => {
  it('streams a selection rewrite against documentText without invoking a candidate lifecycle', async () => {
    const editorApi = mockApi({ getValue: vi.fn(() => '简介旧文和结尾') })
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({
      editorApi,
      bookId: 'book-1',
      chapter: null,
    }))

    await act(async () => {
      await result.current.start({
        bookId: 'book-1',
        target: 'synopsis',
        draftIndex: 3,
        draftRevision: 2,
        synopsisVersion: 3,
        documentText: '简介旧文和结尾',
        promptId: 'polish-selection',
        selection: '旧文',
        range: { from: 2, to: 4 },
      })
    })

    expect(stream.run).toHaveBeenCalledWith({
      bookId: 'book-1',
      target: 'synopsis',
      draftIndex: 3,
      draftRevision: 2,
      synopsisVersion: 3,
      documentText: '简介旧文和结尾',
      promptId: 'polish-selection',
      selection: '旧文',
      range: { from: 2, to: 4 },
    })
    act(() => {
      stream.emitDelta('改文')
      stream.emitDone()
    })
    expect(editorApi.replaceRange).toHaveBeenNthCalledWith(1, 2, 4, '')
    expect(editorApi.replaceRange).toHaveBeenNthCalledWith(2, 2, 2, '改文')

    act(() => result.current.accept())
    expect(result.current.state).toBe('idle')
    expect((window.muses as unknown as { pipeline?: unknown }).pipeline).toBeUndefined()
  })

  it('keeps the anchor and inserts deltas after it, then reject removes only inserted text', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({
      editorApi, bookId: 'book-1', chapter: null,
    }))
    await act(async () => result.current.start({
      bookId: 'book-1', target: 'synopsis', draftIndex: 3,
      draftRevision: 2, synopsisVersion: 3,
      documentText: '开端锚点结尾', selection: '锚点', range: { from: 2, to: 4 },
      promptId: 'continue-after', applyMode: 'insert-after-selection',
    }))
    expect(result.current.region).toEqual({ from: 2, to: 4 })
    act(() => {
      stream.emitDelta('新')
      stream.emitDelta('文')
      stream.emitDone()
    })
    expect(editorApi.replaceRange).toHaveBeenNthCalledWith(1, 4, 4, '新')
    expect(editorApi.replaceRange).toHaveBeenNthCalledWith(2, 5, 5, '文')
    expect(editorApi.addRxTrace).toHaveBeenCalledWith(expect.objectContaining({
      from: 4, to: 6, oldText: '',
    }))
    act(() => result.current.reject())
    expect(editorApi.replaceRange).toHaveBeenLastCalledWith(4, 6, '')
  })

  it('ignores deltas that arrive after the stream has entered review', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({
      editorApi, bookId: 'book-1', chapter: null,
    }))
    await act(async () => result.current.start({
      bookId: 'book-1', target: 'synopsis', draftIndex: 3,
      draftRevision: 2, synopsisVersion: 3,
      documentText: '开端旧文结尾', selection: '旧文', range: { from: 2, to: 4 },
      promptId: 'preserve-facts',
    }))
    act(() => {
      stream.emitDelta('改文')
      stream.emitDone()
      stream.emitDelta('迟到')
    })
    expect(result.current.state).toBe('done')
    expect(editorApi.replaceRange).toHaveBeenCalledTimes(2)
    expect(editorApi.replaceRange).not.toHaveBeenCalledWith(4, 4, '迟到')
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

  it('done settles the live rewrite into one temporary trace before toggle', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    await streamToDone(result, stream)
    expect(result.current.state).toBe('done')
    expect(editorApi.addRxTrace).toHaveBeenCalledTimes(1)
    expect(editorApi.addRxTrace).toHaveBeenCalledWith(
      expect.objectContaining({ from: 4, oldText: '旧文' }),
    )
    act(() => result.current.toggleView())
    expect(editorApi.addRxTrace).toHaveBeenCalledTimes(1)
    expect(result.current.view).toBe('old')
  })

  it('accept in 原文态 lands 改文 and immediately removes the temporary trace', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    await streamToDone(result, stream)
    act(() => result.current.toggleView())
    act(() => result.current.accept())
    expect(editorApi.toggleRxTrace).toHaveBeenCalledTimes(2) // to old, then back
    expect(editorApi.removeRxTrace).toHaveBeenCalledTimes(1)
    expect(result.current.state).toBe('idle')
  })

  it('accept without toggling removes the done trace instead of leaving history', async () => {
    const editorApi = mockApi()
    const stream = stubMusesStream()
    const { result } = renderHook(() => useEditorRewrite({ editorApi, bookId: 'b', chapter: 1 }))
    await streamToDone(result, stream)
    act(() => result.current.accept())
    expect(editorApi.addRxTrace).toHaveBeenCalledTimes(1)
    expect(editorApi.removeRxTrace).toHaveBeenCalledTimes(1)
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
