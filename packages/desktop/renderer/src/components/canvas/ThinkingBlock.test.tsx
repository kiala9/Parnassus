// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { ThinkingBlock } from './ThinkingBlock'

afterEach(cleanup)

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

  it('shows body when defaultExpanded=true', () => {
    render(<ThinkingBlock text="reasoning content here" defaultExpanded={true} streaming={true} />)
    expect(screen.getByText('reasoning content here')).toBeInTheDocument()
  })

  it('hides body when defaultExpanded=false', () => {
    render(<ThinkingBlock text="reasoning content" defaultExpanded={false} streaming={false} />)
    expect(screen.queryByText('reasoning content')).not.toBeInTheDocument()
  })

  it('toggles body on chip click', () => {
    render(<ThinkingBlock text="some thinking" defaultExpanded={false} streaming={false} />)
    expect(screen.queryByText('some thinking')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('some thinking')).toBeInTheDocument()
  })

  it('auto-collapses when streaming flips from true to false', () => {
    const { rerender } = render(<ThinkingBlock text="t" defaultExpanded={true} streaming={true} />)
    expect(screen.getByText('t')).toBeInTheDocument()
    rerender(<ThinkingBlock text="t" defaultExpanded={true} streaming={false} />)
    expect(screen.queryByText('t')).not.toBeInTheDocument()
  })
})
