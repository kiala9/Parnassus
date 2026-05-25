// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MarkdownBody } from './MarkdownBody'

describe('MarkdownBody', () => {
  it('renders .md headings + paragraphs via tokenizer', () => {
    render(
      <MarkdownBody
        relPath="a.md"
        content={'# Title\n\nfirst paragraph\n\n## Sub'}
        truncated={false}
      />,
    )
    expect(screen.getByText('Title')).toBeInTheDocument()
    expect(screen.getByText('first paragraph')).toBeInTheDocument()
    expect(screen.getByText('Sub')).toBeInTheDocument()
  })

  it('renders .json prettified with line gutter', () => {
    render(
      <MarkdownBody
        relPath="a.json"
        content={'{"a":1,"b":"two"}'}
        truncated={false}
      />,
    )
    expect(screen.getByText(/"a": 1/)).toBeInTheDocument()
    expect(screen.getByText(/"b": "two"/)).toBeInTheDocument()
  })

  it('renders .jsonl by line (up to 1000)', () => {
    const lines = Array.from({ length: 3 }, (_, i) => `{"i":${i}}`).join('\n')
    render(<MarkdownBody relPath="trace.jsonl" content={lines} truncated={false} />)
    expect(screen.getByText('{"i":0}')).toBeInTheDocument()
    expect(screen.getByText('{"i":1}')).toBeInTheDocument()
    expect(screen.getByText('{"i":2}')).toBeInTheDocument()
  })

  it('shows truncated banner', () => {
    render(<MarkdownBody relPath="big.md" content="head" truncated />)
    expect(screen.getByText(/超过 2MB/)).toBeInTheDocument()
  })

  it('renders empty content as "(文件已删除)"', () => {
    render(<MarkdownBody relPath="a.md" content="" truncated={false} />)
    expect(screen.getByText('(文件已删除)')).toBeInTheDocument()
  })

  it('renders unknown extension as raw <pre>', () => {
    render(<MarkdownBody relPath="weird.xyz" content="raw bytes" truncated={false} />)
    expect(screen.getByText('raw bytes')).toBeInTheDocument()
  })
})
