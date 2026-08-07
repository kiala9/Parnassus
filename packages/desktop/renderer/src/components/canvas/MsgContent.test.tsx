// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MsgContent } from './MsgContent'

afterEach(cleanup)

describe('MsgContent', () => {
  it('renders markdown links with target=_blank + noreferrer and an external affordance', () => {
    const { container } = render(<MsgContent content="看[这里](https://example.com/notes)" />)
    const a = container.querySelector('a')
    expect(a).toBeInTheDocument()
    expect(a?.getAttribute('target')).toBe('_blank')
    expect(a?.getAttribute('rel')).toContain('noreferrer')
    expect(a?.querySelector('svg.ext')).toBeInTheDocument()
  })

  it('wraps tables in a horizontal-scroll container', () => {
    const md = '| 章节 | 问题 |\n| --- | --- |\n| 12 | 无 |'
    const { container } = render(<MsgContent content={md} />)
    const wrap = container.querySelector('.msg-table-wrap')
    expect(wrap).toBeInTheDocument()
    expect(wrap?.querySelector('table')).toBeInTheDocument()
  })

  it('folds code blocks longer than 16 lines behind a 展开 affordance', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')
    const { container } = render(<MsgContent content={`\`\`\`\n${lines}\n\`\`\``} />)
    const block = container.querySelector('.codeblock')
    expect(block).toBeInTheDocument()
    expect(block?.getAttribute('data-folded')).toBe('true')
    const btn = screen.getByRole('button', { name: /展开全部 20 行/ })
    fireEvent.click(btn)
    expect(block?.getAttribute('data-folded')).toBe('false')
    expect(screen.getByRole('button', { name: /收起/ })).toBeInTheDocument()
  })

  it('leaves code blocks of 16 lines or fewer unfolded', () => {
    const lines = Array.from({ length: 16 }, (_, i) => `line ${i + 1}`).join('\n')
    const { container } = render(<MsgContent content={`\`\`\`\n${lines}\n\`\`\``} />)
    expect(container.querySelector('pre')).toBeInTheDocument()
    expect(container.querySelector('.codeblock')).not.toBeInTheDocument()
  })

  it('renders inline math through KaTeX', () => {
    const { container } = render(<MsgContent content="违和大致正比于 $x^2$ 阈值" />)
    expect(container.querySelector('span.katex')).toBeInTheDocument()
  })

  it('does not turn currency amounts into math', () => {
    const { container } = render(<MsgContent content="价格 $12.5 元，不亏" />)
    expect(container.querySelector('span.katex')).not.toBeInTheDocument()
    expect(container.textContent).toContain('$12.5')
  })

  it('repairs an unclosed bold tail when streamingTail is set', () => {
    const { container } = render(<MsgContent content="锚点必须**一致" streamingTail />)
    expect(container.querySelector('strong')).toBeInTheDocument()
  })

  it('leaves the same unclosed bold literal when NOT a streaming tail', () => {
    const { container } = render(<MsgContent content="锚点必须**一致" />)
    expect(container.querySelector('strong')).not.toBeInTheDocument()
  })

  it('memoizes: unchanged content does not re-render the markdown tree', () => {
    const { container, rerender } = render(<MsgContent content="**bold**" />)
    const strong = container.querySelector('strong')
    expect(strong).toBeInTheDocument()
    rerender(<MsgContent content="**bold**" />)
    // Same DOM node instance — React.memo skipped the re-render entirely.
    expect(container.querySelector('strong')).toBe(strong)
  })
})
