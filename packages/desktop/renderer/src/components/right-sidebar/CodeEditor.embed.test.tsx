// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { CodeEditor, type CodeEditorApi } from './CodeEditor'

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
})

afterEach(() => cleanup())

describe('CodeEditor audit embeds (block widgets)', () => {
  it('places an empty embed container at the anchored line and reports it', () => {
    let api: CodeEditorApi | null = null
    const rendered = vi.fn()
    const { container } = render(
      <CodeEditor
        value={'line one\nline two\nline three'}
        onChange={vi.fn()}
        onReady={(a) => {
          api = a
        }}
        onAuditEmbedsRendered={rendered}
      />,
    )

    api!.setAuditEmbeds([{ line: 2, issueId: 'iss-x' }])

    const embed = container.querySelector('.cm-audit-embed[data-issue-id="iss-x"]')
    expect(embed).not.toBeNull()
    // container is empty — React (not CM) fills it via the callback
    expect(embed!.childElementCount).toBe(0)

    const lastCall = rendered.mock.calls.at(-1)?.[0] as { issueId: string; el: HTMLElement }[]
    expect(lastCall.map((c) => c.issueId)).toContain('iss-x')
    expect(lastCall.find((c) => c.issueId === 'iss-x')!.el).toBe(embed)
  })

  it('keeps the embed when the user edits text above it (position mapped)', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value={'alpha\nbeta\ngamma'} onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    api!.setAuditEmbeds([{ line: 2, issueId: 'keep' }])
    expect(container.querySelectorAll('.cm-audit-embed')).toHaveLength(1)

    // insert a new line at the very top; the widget must survive (mapped forward)
    viewOf(container).dispatch({ changes: { from: 0, insert: 'new top\n' } })
    expect(container.querySelector('.cm-audit-embed[data-issue-id="keep"]')).not.toBeNull()
  })

  it('clears embeds on setAuditEmbeds([]) and reports the empty set', () => {
    let api: CodeEditorApi | null = null
    const rendered = vi.fn()
    const { container } = render(
      <CodeEditor value={'a\nb'} onChange={vi.fn()} onReady={(a) => { api = a }} onAuditEmbedsRendered={rendered} />,
    )
    api!.setAuditEmbeds([{ line: 1, issueId: 'gone' }])
    expect(container.querySelectorAll('.cm-audit-embed')).toHaveLength(1)

    api!.setAuditEmbeds([])
    expect(container.querySelectorAll('.cm-audit-embed')).toHaveLength(0)
    expect(rendered.mock.calls.at(-1)?.[0]).toEqual([])
  })

  it('clamps an out-of-range line to the document bounds without throwing', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value={'only line'} onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    expect(() => api!.setAuditEmbeds([{ line: 999, issueId: 'oob' }])).not.toThrow()
    expect(container.querySelectorAll('.cm-audit-embed')).toHaveLength(1)
  })

  it('locateLine flashes the target line and clears it after ~900ms', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value={'one\ntwo\nthree\nfour'} onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    vi.useFakeTimers()
    try {
      api!.locateLine(3)
      expect(container.querySelector('.cm-audit-flash')).not.toBeNull()
      vi.advanceTimersByTime(900)
      expect(container.querySelector('.cm-audit-flash')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('locateLine clamps an out-of-range line without throwing', () => {
    let api: CodeEditorApi | null = null
    const { container } = render(
      <CodeEditor value={'solo'} onChange={vi.fn()} onReady={(a) => { api = a }} />,
    )
    expect(() => api!.locateLine(42)).not.toThrow()
    expect(container.querySelector('.cm-audit-flash')).not.toBeNull()
  })
})
