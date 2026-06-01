// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { undo } from '@codemirror/commands'
import { CodeEditor, type CodeEditorApi } from './CodeEditor'

function viewOf(container: HTMLElement): EditorView {
  return EditorView.findFromDOM(container.querySelector('.cm-content') as HTMLElement)!
}

// CodeMirror measures layout through ResizeObserver, which jsdom does not provide.
beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
})

afterEach(() => cleanup())

describe('CodeEditor (CodeMirror 6)', () => {
  it('mounts a CodeMirror editor rather than a plain textarea', () => {
    const { container } = render(<CodeEditor value="hello" onChange={vi.fn()} />)
    expect(container.querySelector('.cm-editor')).toBeTruthy()
    expect(container.querySelector('textarea')).toBeNull()
  })

  it('does not render a line-number gutter', () => {
    const { container } = render(<CodeEditor value={'a\nb\nc'} onChange={vi.fn()} />)
    expect(container.querySelector('.cm-gutters')).toBeNull()
    expect(container.querySelector('.cm-lineNumbers')).toBeNull()
  })

  it('renders the provided document value', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value="第一段正文" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    expect(api!.getValue()).toBe('第一段正文')
    expect(container.querySelector('.cm-content')?.textContent).toContain('第一段正文')
  })

  it('exposes the imperative API through onReady', () => {
    let api: CodeEditorApi | null = null
    render(<CodeEditor value="" onChange={vi.fn()} onReady={(a) => { api = a }} />)
    for (const method of [
      'getSelection',
      'replaceSelection',
      'replaceRange',
      'wrapSelection',
      'focus',
      'getValue',
    ] as const) {
      expect(typeof api![method]).toBe('function')
    }
  })

  it('replaceRange edits the document and reports the new value', () => {
    let api: CodeEditorApi | null = null
    const onChange = vi.fn()
    render(<CodeEditor value="hello world" onChange={onChange} onReady={(a) => { api = a }} />)
    api!.replaceRange(0, 5, 'HI')
    expect(api!.getValue()).toBe('HI world')
    expect(onChange).toHaveBeenLastCalledWith('HI world')
  })

  it('wrapSelection wraps the active selection with the given markers', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value="make me bold" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    const view = EditorView.findFromDOM(container.querySelector('.cm-content') as HTMLElement)
    expect(view).toBeTruthy()
    view!.dispatch({ selection: { anchor: 8, head: 12 } })
    api!.wrapSelection('**', '**')
    expect(api!.getValue()).toBe('make me **bold**')
  })

  it('makes the content non-editable when readOnly', () => {
    const { container } = render(<CodeEditor value="x" onChange={vi.fn()} readOnly />)
    expect(container.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false')
  })

  it('invokes onSave on Ctrl-S', () => {
    const onSave = vi.fn()
    const { container } = render(<CodeEditor value="x" onChange={vi.fn()} onSave={onSave} />)
    const content = container.querySelector('.cm-content') as HTMLElement
    content.focus()
    fireEvent.keyDown(content, { key: 's', ctrlKey: true })
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('syncs an external value change into the doc WITHOUT firing onChange', () => {
    let api: CodeEditorApi | null = null
    const onChange = vi.fn()
    const { rerender } = render(
      <CodeEditor value="first" onChange={onChange} onReady={(a) => { api = a }} />,
    )
    onChange.mockClear()
    rerender(<CodeEditor value="second loaded externally" onChange={onChange} onReady={(a) => { api = a }} />)
    expect(api!.getValue()).toBe('second loaded externally')
    // External sync is not a user edit — it must not trigger autosave via onChange.
    expect(onChange).not.toHaveBeenCalled()
  })

  it('excludes external value syncs from undo history (no chapter-switch data loss)', () => {
    let api: CodeEditorApi | null = null
    const { container, rerender } = render(
      <CodeEditor value="chapter A" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    rerender(<CodeEditor value="chapter B" onChange={vi.fn()} onReady={(a) => { api = a }} />)
    expect(api!.getValue()).toBe('chapter B')
    const view = EditorView.findFromDOM(container.querySelector('.cm-content') as HTMLElement)!
    undo(view)
    // Undo must NOT revert the doc back to the previously-loaded chapter text.
    expect(api!.getValue()).toBe('chapter B')
  })

  it('exposes undo/redo through the API and they revert/reapply a user edit', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value="A" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    expect(typeof api!.undo).toBe('function')
    expect(typeof api!.redo).toBe('function')
    viewOf(container).dispatch({ changes: { from: 1, insert: 'X' } }) // user edit -> "AX"
    expect(api!.getValue()).toBe('AX')
    api!.undo()
    expect(api!.getValue()).toBe('A')
    api!.redo()
    expect(api!.getValue()).toBe('AX')
  })

  it('reports canUndo/canRedo via onHistoryChange and clears history when docId changes', () => {
    let hist = { canUndo: false, canRedo: false }
    const { container, rerender } = render(
      <CodeEditor value="A" docId="a" onChange={vi.fn()} onHistoryChange={(h) => { hist = h }} />,
    )
    // A user edit makes undo available.
    viewOf(container).dispatch({ changes: { from: 1, insert: 'X' } })
    expect(hist.canUndo).toBe(true)
    // Switching files (docId change) must reset the per-file undo timeline.
    rerender(<CodeEditor value="B doc" docId="b" onChange={vi.fn()} onHistoryChange={(h) => { hist = h }} />)
    expect(hist.canUndo).toBe(false)
  })

  it('collapseSelection clears the active selection (so the selection toolbar hides)', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value="make me bold" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    viewOf(container).dispatch({ selection: { anchor: 8, head: 12 } })
    expect(api!.getSelection()).not.toBeNull()
    api!.collapseSelection()
    expect(api!.getSelection()).toBeNull()
  })

  it('still accepts programmatic replaceRange while readOnly (③ streaming writes)', () => {
    let api: CodeEditorApi | null = null
    render(<CodeEditor value="locked text" onChange={vi.fn()} readOnly onReady={(a) => { api = a }} />)
    api!.replaceRange(0, 6, 'OPEN')
    expect(api!.getValue()).toBe('OPEN text')
  })

  // --- B/I/U/S formatting must TOGGLE, not accumulate markers (bug: infinite re-wrap) ---

  function selectRange(container: HTMLElement, anchor: number, head: number): void {
    const view = EditorView.findFromDOM(container.querySelector('.cm-content') as HTMLElement)!
    view.dispatch({ selection: { anchor, head } })
  }

  it('wrapSelection toggles OFF when applied twice (bold)', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value="make me bold" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    selectRange(container, 8, 12) // 'bold'
    api!.wrapSelection('**', '**')
    expect(api!.getValue()).toBe('make me **bold**')
    api!.wrapSelection('**', '**') // second click must remove, not add another pair
    expect(api!.getValue()).toBe('make me bold')
  })

  it('wrapSelection toggles OFF when applied twice (italic)', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value="make me bold" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    selectRange(container, 8, 12)
    api!.wrapSelection('*', '*')
    expect(api!.getValue()).toBe('make me *bold*')
    api!.wrapSelection('*', '*')
    expect(api!.getValue()).toBe('make me bold')
  })

  it('toggling italic on already-bold text adds italic without corrupting the bold markers', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value="make me bold" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    selectRange(container, 8, 12)
    api!.wrapSelection('**', '**') // -> make me **bold**, selection is the inner 'bold'
    api!.wrapSelection('*', '*') // italic must NOT peel a star off the bold pair
    expect(api!.getValue()).toBe('make me ***bold***')
  })

  it('wrapSelection toggles OFF when the selection itself includes the markers', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value="make me **bold**" onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    selectRange(container, 8, 16) // '**bold**'
    api!.wrapSelection('**', '**')
    expect(api!.getValue()).toBe('make me bold')
  })
})
