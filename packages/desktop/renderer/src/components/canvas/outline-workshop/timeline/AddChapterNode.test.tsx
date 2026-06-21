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

  // D#15 — in-place spinner while the chapter-create run it triggered is live.
  it('renders the spinner ring + run label in place of the + when running', () => {
    const { container, getByText, queryByText } = render(
      <AddChapterNode x={0} y={0} onAddManual={vi.fn()} onAddAI={vi.fn()} running runningLabel="第 26 章生成中…" />,
    )
    // Spinner ring present.
    expect(container.querySelector('.ow-ai-spinner-dot')).toBeTruthy()
    // Run-specific label shown.
    expect(getByText(/第 26 章生成中/)).toBeTruthy()
    // The +/AI affordance pills are NOT rendered while running.
    expect(queryByText(/AI 起本节/)).toBeNull()
    expect(queryByText(/手动新章/)).toBeNull()
  })

  it('shows the +/AI affordance (no spinner) when not running', () => {
    const { container, getByText } = render(
      <AddChapterNode x={0} y={0} onAddManual={vi.fn()} onAddAI={vi.fn()} />,
    )
    expect(container.querySelector('.ow-ai-spinner-dot')).toBeNull()
    expect(getByText(/AI 起本节/)).toBeTruthy()
  })
})
