// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { EditorRewriteOverlay } from './EditorRewriteOverlay'

afterEach(cleanup)

const rect = { top: 100, left: 100, width: 50, height: 20 }
const noop = () => {}

describe('EditorRewriteOverlay', () => {
  it('shows the model name alongside 显影中 while streaming', () => {
    render(
      <EditorRewriteOverlay
        rect={rect}
        phase="streaming"
        model="gpt-5"
        onStop={noop}
        onAccept={noop}
        onReject={noop}
        onRetry={noop}
      />,
    )
    expect(screen.getByText('显影中 · 0 字')).toBeInTheDocument()
    expect(screen.getByText('gpt-5')).toBeInTheDocument()
    const toolbar = screen.getByRole('toolbar', { name: 'AI 润色' })
    expect(toolbar).toHaveClass('rx-toolbar')
    expect(toolbar).toHaveAttribute('data-phase', 'streaming')
    expect(toolbar).not.toHaveClass('ed-rewrite-toolbar')
    expect(screen.getByRole('button', { name: '停止生成' })).toHaveClass('rx-btn')
  })

  it('omits the model chip when no model is provided', () => {
    render(
      <EditorRewriteOverlay
        rect={rect}
        phase="streaming"
        onStop={noop}
        onAccept={noop}
        onReject={noop}
        onRetry={noop}
      />,
    )
    expect(screen.getByText('显影中 · 0 字')).toBeInTheDocument()
    expect(screen.queryByTestId('ed-rw-model')).toBeNull()
  })

  it('renders the done phase actions and preserves their callbacks', () => {
    const onToggleView = vi.fn()
    const onAccept = vi.fn()
    const onRetry = vi.fn()
    const onReject = vi.fn()
    render(
      <EditorRewriteOverlay
        rect={rect}
        phase="done"
        model="gpt-5"
        view="new"
        onToggleView={onToggleView}
        onStop={noop}
        onAccept={onAccept}
        onReject={onReject}
        onRetry={onRetry}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '看原文' }))
    fireEvent.click(screen.getByRole('button', { name: '接受修改' }))
    fireEvent.click(screen.getByRole('button', { name: '重试生成' }))
    fireEvent.click(screen.getByRole('button', { name: '放弃并还原' }))
    expect(onToggleView).toHaveBeenCalledOnce()
    expect(onAccept).toHaveBeenCalledOnce()
    expect(onRetry).toHaveBeenCalledOnce()
    expect(onReject).toHaveBeenCalledOnce()
    expect(screen.getByRole('toolbar', { name: 'AI 润色' })).toHaveAttribute('data-phase', 'done')
    expect(screen.getAllByRole('button').every((button) => button.classList.contains('rx-btn'))).toBe(true)
  })

  it('renders retry and close actions in the error phase', () => {
    render(
      <EditorRewriteOverlay
        rect={rect}
        phase="error"
        error="offline"
        onStop={noop}
        onAccept={noop}
        onReject={noop}
        onRetry={noop}
      />,
    )
    expect(screen.getByText('生成失败：offline')).toBeInTheDocument()
    expect(screen.getByRole('toolbar', { name: 'AI 润色' })).toHaveAttribute('data-phase', 'error')
    expect(screen.getByRole('button', { name: '重试生成' })).toHaveClass('rx-btn')
    expect(screen.getByRole('button', { name: '关闭' })).toHaveClass('rx-btn')
  })

  it('locks the pill and nowrap CSS contract and uses rx ink for the editor region', () => {
    const css = readFileSync(join(process.cwd(), 'renderer/src/styles/globals.css'), 'utf8')
    const editor = readFileSync(
      join(process.cwd(), 'renderer/src/components/right-sidebar/CodeEditor.tsx'),
      'utf8',
    )
    expect(css).toMatch(/\.rx-toolbar\s*\{[^}]*border-radius:\s*var\(--r-pill\)/s)
    expect(css).toMatch(/\.rx-toolbar\s*\{[^}]*white-space:\s*nowrap/s)
    expect(css).toMatch(/\.rx-btn\s*\{[^}]*border-radius:\s*var\(--r-pill\)/s)
    expect(editor).toMatch(/'\.cm-ed-region':\s*\{[^}]*var\(--rx-bar\)/s)
    expect(editor).toMatch(/'\.cm-ed-covering':\s*\{[^}]*color:\s*'transparent'/s)
    expect(editor).toMatch(/'\.cm-ed-revealing':\s*\{[^}]*var\(--rx-ink\)/s)
    expect(editor).not.toMatch(/'\.cm-ed-region':\s*\{[^}]*brand-soft/s)
  })

  it('gives only the streaming toolbar a reduced-motion-safe edge flow', () => {
    const css = readFileSync(join(process.cwd(), 'renderer/src/styles/globals.css'), 'utf8')
    expect(css).toMatch(/\.rx-toolbar\[data-phase="streaming"\]::before\s*\{[^}]*animation:\s*rx-toolbar-edge-flow/s)
    expect(css).toMatch(/@keyframes\s+rx-toolbar-edge-flow/)
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.rx-toolbar\[data-phase="streaming"\]::before\s*\{[^}]*animation:\s*none/s,
    )
  })

  it('centers the portal toolbar on the rewrite anchor and has no revise mode API', () => {
    render(
      <EditorRewriteOverlay rect={rect} phase="done" onStop={noop} onAccept={noop} onReject={noop} onRetry={noop} />,
    )
    expect(document.querySelector('.rx-toolbar-anchor')).toHaveStyle({ left: '125px' })
    const source = readFileSync(
      join(process.cwd(), 'renderer/src/components/right-sidebar/RedactionToolbar.tsx'),
      'utf8',
    )
    expect(source).not.toContain("mode: 'revise'")
    expect(source).not.toContain('EditOpCard')
    expect(source).not.toContain('TOOL_LABEL')
    expect(source).not.toContain('issueChip')
  })

  it('clamps the centered toolbar only at viewport edges, not the editor pane', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 })
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 300,
      height: 36,
      top: 0,
      left: 0,
      right: 300,
      bottom: 36,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    render(
      <EditorRewriteOverlay
        rect={{ top: 100, left: 950, width: 100, height: 20 }}
        phase="done"
        onStop={noop}
        onAccept={noop}
        onReject={noop}
        onRetry={noop}
      />,
    )
    expect(document.querySelector('.rx-toolbar-anchor')).toHaveStyle({ left: '838px' })
    rectSpy.mockRestore()
  })
})
