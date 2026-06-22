// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { AddChapterNode } from './AddChapterNode.js'
afterEach(cleanup)

describe('AddChapterNode — unified hover node', () => {
  it('exposes both manual and AI affordances without any mode', () => {
    const onAddManual = vi.fn(), onAddAI = vi.fn()
    const { getByText } = render(<AddChapterNode x={100} y={100} onAddManual={onAddManual} onAddAI={onAddAI} />)
    fireEvent.click(getByText(/手动/))
    expect(onAddManual).toHaveBeenCalledTimes(1)
    fireEvent.click(getByText(/AI 起本节/))
    expect(onAddAI).toHaveBeenCalledTimes(1)
  })
  it('renders only the wired affordance (hide-on-undef)', () => {
    const { queryByText } = render(<AddChapterNode x={0} y={0} onAddManual={vi.fn()} />)
    expect(queryByText(/AI 起本节/)).toBeNull()
  })

  it('shows the +/AI affordance', () => {
    const { container } = render(<AddChapterNode x={0} y={0} onAddManual={vi.fn()} onAddAI={vi.fn()} />)
    expect(container.querySelector('.ow-add-core')).toBeTruthy()
    expect(container.querySelector('.ow-ai-spinner-dot')).toBeNull()
  })

  it('disables both pills with a tooltip when blocked, and clicks do not fire (待审时全 block)', () => {
    const onAddManual = vi.fn(), onAddAI = vi.fn()
    const { getByText, container } = render(
      <AddChapterNode x={0} y={0} onAddManual={onAddManual} onAddAI={onAddAI} blocked />,
    )
    // the node carries a `.blocked` class hook so CSS can style the locked state
    expect(container.querySelector('.ow-add-node.blocked')).not.toBeNull()
    // the core swaps the "+" glyph for a lock icon (stronger blocked signal)
    expect(container.querySelector('.ow-add-core svg')).not.toBeNull()
    const manual = getByText(/手动/) as HTMLButtonElement
    const ai = getByText(/AI 起本节/) as HTMLButtonElement
    expect(manual.disabled).toBe(true)
    expect(ai.disabled).toBe(true)
    // tooltip explains WHY (dead-control guard: disabled + reason, not a hidden control)
    expect(manual.getAttribute('title')).toContain('待审')
    expect(ai.getAttribute('title')).toContain('待审')
    fireEvent.click(manual)
    fireEvent.click(ai)
    expect(onAddManual).not.toHaveBeenCalled()
    expect(onAddAI).not.toHaveBeenCalled()
  })

  it('keeps the pills enabled when not blocked (default)', () => {
    const { getByText } = render(<AddChapterNode x={0} y={0} onAddManual={vi.fn()} onAddAI={vi.fn()} />)
    expect((getByText(/手动/) as HTMLButtonElement).disabled).toBe(false)
  })
})
