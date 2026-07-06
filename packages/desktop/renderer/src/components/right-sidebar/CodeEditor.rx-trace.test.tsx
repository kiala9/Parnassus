// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CodeEditor, type CodeEditorApi } from './CodeEditor'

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

const DOC = '暮色里的山道比来时更难走。他把柴刀横在膝上。'
// "他把柴刀横在膝上。" spans [14, 23)
const NEW_SPAN: [number, number] = [14, 23]
const OLD_TEXT = '他斜倚着老松歇脚。'

function mount(value = DOC, docId = 'ch-1') {
  let api: CodeEditorApi | null = null
  const onChange = vi.fn()
  const utils = render(
    <CodeEditor value={value} onChange={onChange} docId={docId} onReady={(a) => { api = a }} />,
  )
  return { ...utils, api: api!, onChange }
}

describe('CodeEditor — rx accepted traces (redaction-reveal T4)', () => {
  it('addRxTrace paints a trace mark without touching the document', () => {
    const { container, api, onChange } = mount()
    api.addRxTrace({ id: 'rx-1', from: NEW_SPAN[0], to: NEW_SPAN[1], oldText: OLD_TEXT })
    expect(container.querySelector('.cm-rx-trace')).toBeTruthy()
    expect(api.getValue()).toBe(DOC)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('toggleRxTrace shows the ORIGINAL text as a pure-view overlay — the doc keeps the new text', () => {
    const { container, api, onChange } = mount()
    api.addRxTrace({ id: 'rx-1', from: NEW_SPAN[0], to: NEW_SPAN[1], oldText: OLD_TEXT })
    const view1 = api.toggleRxTrace('rx-1')
    expect(view1).toBe('old')
    // the reader SEES the old text…
    expect(container.querySelector('.cm-content')?.textContent).toContain(OLD_TEXT)
    // …but the document itself still holds the accepted new text (pure view:
    // autosave/undo/accept semantics untouched)
    expect(api.getValue()).toBe(DOC)
    expect(onChange).not.toHaveBeenCalled()
    // toggle back
    expect(api.toggleRxTrace('rx-1')).toBe('new')
    expect(container.querySelector('.cm-content')?.textContent).not.toContain(OLD_TEXT)
  })

  it('two traces toggle independently', () => {
    const doc = '甲段旧改新一。乙段旧改新二。'
    const { container, api } = mount(doc)
    api.addRxTrace({ id: 'rx-a', from: 0, to: 6, oldText: '甲段原文本一' })
    api.addRxTrace({ id: 'rx-b', from: 7, to: 13, oldText: '乙段原文本二' })
    api.toggleRxTrace('rx-a')
    const text = container.querySelector('.cm-content')?.textContent ?? ''
    expect(text).toContain('甲段原文本一')
    expect(text).toContain('乙段旧改新二') // b untouched
    api.toggleRxTrace('rx-b')
    const text2 = container.querySelector('.cm-content')?.textContent ?? ''
    expect(text2).toContain('甲段原文本一')
    expect(text2).toContain('乙段原文本二')
  })

  it('traces survive edits elsewhere in the doc (positions map through changes)', () => {
    const { container, api } = mount()
    api.addRxTrace({ id: 'rx-1', from: NEW_SPAN[0], to: NEW_SPAN[1], oldText: OLD_TEXT })
    api.replaceRange(0, 0, '【楔子】') // insert before the trace
    expect(api.toggleRxTrace('rx-1')).toBe('old')
    expect(container.querySelector('.cm-content')?.textContent).toContain(OLD_TEXT)
  })

  it('clearRxTraces removes all traces; docId change clears them too', () => {
    const { container, api, rerender } = mount()
    api.addRxTrace({ id: 'rx-1', from: NEW_SPAN[0], to: NEW_SPAN[1], oldText: OLD_TEXT })
    api.clearRxTraces()
    expect(container.querySelector('.cm-rx-trace')).toBeNull()
    expect(api.toggleRxTrace('rx-1')).toBeNull()

    api.addRxTrace({ id: 'rx-2', from: NEW_SPAN[0], to: NEW_SPAN[1], oldText: OLD_TEXT })
    expect(container.querySelector('.cm-rx-trace')).toBeTruthy()
    rerender(
      <CodeEditor value={DOC} onChange={vi.fn()} docId="ch-2" onReady={vi.fn()} />,
    )
    expect(container.querySelector('.cm-rx-trace')).toBeNull()
    expect(api.toggleRxTrace('rx-2')).toBeNull()
  })

  it('toggling an unknown id is a safe no-op returning null', () => {
    const { api } = mount()
    expect(api.toggleRxTrace('nope')).toBeNull()
  })
})
