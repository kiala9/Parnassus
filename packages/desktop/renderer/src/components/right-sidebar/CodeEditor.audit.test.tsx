// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { CodeEditor, type AuditMarker, type CodeEditorApi } from './CodeEditor'

function viewOf(container: HTMLElement): EditorView {
  return EditorView.findFromDOM(container.querySelector('.cm-content') as HTMLElement)!
}

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
  if (typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = function getClientRects() {
      return [{
        top: 0,
        left: 0,
        right: 80,
        bottom: 18,
        width: 80,
        height: 18,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }] as unknown as DOMRectList
    }
  }
})

afterEach(() => cleanup())

describe('CodeEditor audit gutter', () => {
  it('renders severity-colored gutter dots after setAuditMarkers', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value={'line one\nline two\nline three'} onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    api!.setAuditMarkers([
      { line: 1, severity: 'block', count: 1 },
      { line: 3, severity: 'info', count: 1 },
    ])
    const dots = container.querySelectorAll('.cm-audit-gutter-dot')
    expect(dots).toHaveLength(2)
    expect(dots[0]).toHaveClass('cm-audit-gutter-block')
    expect(dots[1]).toHaveClass('cm-audit-gutter-info')
    expect(dots[0]).toHaveAttribute('data-line', '1')
    expect(dots[1]).toHaveAttribute('data-line', '3')
  })

  it('maps marker line to document position via coordsAtPos', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value={'alpha\nbeta'} onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    api!.setAuditMarkers([{ line: 2, severity: 'warn', count: 1 }])
    const view = viewOf(container)
    const line = view.state.doc.line(2)
    const rect = api!.coordsAtPos(line.from)
    expect(rect).not.toBeNull()
    expect(rect!.height).toBeGreaterThan(0)
  })

  it('fires onAuditMarkerClick with the marker line when a dot is clicked', () => {
    let api: CodeEditorApi | null = null
    const onAuditMarkerClick = vi.fn()
    const { container } = render(
      <CodeEditor
        value={'one\ntwo'}
        onChange={vi.fn()}
        onReady={(a) => { api = a }}
        onAuditMarkerClick={onAuditMarkerClick}
      />,
    )
    api!.setAuditMarkers([{ line: 2, severity: 'warn', count: 1 }])
    const dot = container.querySelector('.cm-audit-gutter-dot') as HTMLElement
    expect(dot).toBeTruthy()
    fireEvent.mouseDown(dot)
    expect(onAuditMarkerClick).toHaveBeenCalledWith(2)
  })

  it('collapses multiple markers on one line to the highest severity dot', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value={'only line'} onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    api!.setAuditMarkers([
      { line: 1, severity: 'info', count: 1 },
      { line: 1, severity: 'warn', count: 1 },
      { line: 1, severity: 'block', count: 1 },
    ])
    const dots = container.querySelectorAll('.cm-audit-gutter-dot')
    expect(dots).toHaveLength(1)
    expect(dots[0]).toHaveClass('cm-audit-gutter-block')
    expect(dots[0]).toHaveAttribute('data-count', '3')
  })

  it('clears audit markers when docId changes', () => {
    let api: CodeEditorApi | null = null
    const { container, rerender } = render(
      <CodeEditor
        value="chapter one"
        onChange={vi.fn()}
        docId="chapters/0001/text.md"
        onReady={(a) => { api = a }}
      />,
    )
    api!.setAuditMarkers([{ line: 1, severity: 'block', count: 1 }])
    expect(container.querySelectorAll('.cm-audit-gutter-dot')).toHaveLength(1)

    rerender(
      <CodeEditor
        value="chapter two"
        onChange={vi.fn()}
        docId="chapters/0002/text.md"
        onReady={(a) => { api = a }}
      />,
    )
    expect(container.querySelectorAll('.cm-audit-gutter-dot')).toHaveLength(0)
  })
})
