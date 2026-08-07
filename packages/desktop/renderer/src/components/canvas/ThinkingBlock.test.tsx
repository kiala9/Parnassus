// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { ThinkingBlock } from './ThinkingBlock'

afterEach(cleanup)

/**
 * The body is now always mounted (CSS grid-template-rows transitions handle the
 * visual collapse). Visibility-state assertions check the `data-expanded`
 * attribute on the outer `.thinking-block` element rather than `queryByText`.
 */
function getBlock(container: HTMLElement): HTMLElement {
  const block = container.querySelector('.thinking-block')
  if (!block) throw new Error('thinking-block not found')
  return block as HTMLElement
}

describe('ThinkingBlock', () => {
  it('renders chip with char count and 思考中 label when streaming', () => {
    render(<ThinkingBlock text="hello" defaultExpanded={true} streaming={true} />)
    expect(screen.getByText(/思考中/)).toBeInTheDocument()
    expect(screen.getByText(/5 字/)).toBeInTheDocument()
  })

  it('renders 已推理 label when streaming=false', () => {
    render(<ThinkingBlock text="hello" defaultExpanded={false} streaming={false} />)
    expect(screen.getByText(/已推理/)).toBeInTheDocument()
  })

  it('data-expanded=true when defaultExpanded=true (body visible via CSS)', () => {
    const { container } = render(
      <ThinkingBlock text="reasoning content here" defaultExpanded={true} streaming={true} />,
    )
    expect(getBlock(container)).toHaveAttribute('data-expanded', 'true')
    // Body content stays in the DOM (CSS handles collapse animation),
    // confirming both that the body is mounted and that the text is preserved.
    expect(screen.getByText('reasoning content here')).toBeInTheDocument()
  })

  it('data-expanded=false when defaultExpanded=false (body collapsed via CSS)', () => {
    const { container } = render(
      <ThinkingBlock text="reasoning content" defaultExpanded={false} streaming={false} />,
    )
    expect(getBlock(container)).toHaveAttribute('data-expanded', 'false')
    // Body text still in DOM; CSS grid-template-rows: 0fr clips it visually.
    expect(screen.getByText('reasoning content')).toBeInTheDocument()
  })

  it('toggles data-expanded on chip click', () => {
    const { container } = render(
      <ThinkingBlock text="some thinking" defaultExpanded={false} streaming={false} />,
    )
    expect(getBlock(container)).toHaveAttribute('data-expanded', 'false')
    fireEvent.click(screen.getByRole('button'))
    expect(getBlock(container)).toHaveAttribute('data-expanded', 'true')
  })

  it('auto-collapses (data-expanded flips false) when streaming flips from true to false', () => {
    const { container, rerender } = render(
      <ThinkingBlock text="t" defaultExpanded={true} streaming={true} />,
    )
    expect(getBlock(container)).toHaveAttribute('data-expanded', 'true')
    rerender(<ThinkingBlock text="t" defaultExpanded={true} streaming={false} />)
    expect(getBlock(container)).toHaveAttribute('data-expanded', 'false')
  })

  it('Ship 2: renders the derived title in place of the fallback label', () => {
    render(
      <ThinkingBlock text="推理正文" title="分析章节结构" defaultExpanded={false} streaming={false} />,
    )
    expect(screen.getByText(/分析章节结构/)).toBeInTheDocument()
    expect(screen.queryByText(/已推理/)).not.toBeInTheDocument()
    // char count is kept alongside the title
    expect(screen.getByText(/4 字/)).toBeInTheDocument()
  })

  it('Ship 2: falls back to the streaming/done label when no title is present', () => {
    render(<ThinkingBlock text="推理正文" defaultExpanded={false} streaming={false} />)
    expect(screen.getByText(/已推理/)).toBeInTheDocument()
  })
})
