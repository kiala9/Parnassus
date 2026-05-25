// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { PipelineCounters } from './PipelineCounters'

afterEach(() => {
  cleanup()
})

describe('PipelineCounters', () => {
  it('renders LLM calls and Cost only (no Prompt/Completion)', () => {
    render(<PipelineCounters llmCallCount={42} costUsd={0.0123} />)
    expect(screen.getByText('LLM calls')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('Cost')).toBeInTheDocument()
    expect(screen.getByText('$0.0123')).toBeInTheDocument()
    expect(screen.queryByText('Prompt')).not.toBeInTheDocument()
    expect(screen.queryByText('Completion')).not.toBeInTheDocument()
  })

  it('handles zero values', () => {
    render(<PipelineCounters llmCallCount={0} costUsd={0} />)
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })
})
