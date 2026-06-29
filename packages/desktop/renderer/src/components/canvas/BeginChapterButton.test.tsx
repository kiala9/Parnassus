// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BeginChapterButton } from './BeginChapterButton'

afterEach(cleanup)

vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({ current: { bookId: 'book-current', currentChapter: 4 } }),
}))
vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({ hasActive: true }),
}))

describe('BeginChapterButton', () => {
  it('shows 开始 when no staged runs', () => {
    render(<BeginChapterButton onBegin={vi.fn()} stagedRuns={[]} />)
    expect(screen.getByText(/开始第/)).toBeInTheDocument()
  })

  it('shows 继续 when idle + same-chapter staged run exists', () => {
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        stagedRuns={[{ runId: 'r1', chapter: 5, recoverable: true }]}
      />,
    )
    expect(screen.getByText(/继续第 5 章/)).toBeInTheDocument()
  })

  it('defaults to the staged run chapter (not currentChapter+1) and shows 继续', () => {
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        stagedRuns={[{ runId: 'r1', chapter: 4, recoverable: true }]}
      />,
    )
    // currentChapter is 4; a parked/staged run for ch4 must surface as
    // "继续第 4 章", not fall through to "开始第 5 章".
    expect(screen.getByText(/继续第 4 章/)).toBeInTheDocument()
    expect(screen.queryByText(/开始第 5 章/)).not.toBeInTheDocument()
  })

  it('surfaces a far-off staged run as 继续 for its own chapter', () => {
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        stagedRuns={[{ runId: 'r1', chapter: 99, recoverable: true }]}
      />,
    )
    // Decoupled from currentChapter+1: resume keys off the staged run's own
    // chapter, so the default jumps to 99 and the button shows 继续第 99 章.
    expect(screen.getByText(/继续第 99 章/)).toBeInTheDocument()
    expect(screen.queryByText(/开始第/)).not.toBeInTheDocument()
  })

  it('reverts to 开始 + onBegin when the user edits the input away from the staged chapter', () => {
    const onBegin = vi.fn()
    const onResume = vi.fn()
    render(
      <BeginChapterButton
        onBegin={onBegin}
        onResume={onResume}
        stagedRuns={[{ runId: 'r1', chapter: 4, recoverable: true }]}
      />,
    )
    // Default jumps to the staged chapter (4) → 继续第 4 章.
    expect(screen.getByText(/继续第 4 章/)).toBeInTheDocument()
    // Editing the input away from the staged chapter must start a fresh
    // chapter: display ("开始第 7 章") and action (onBegin) stay consistent.
    fireEvent.change(screen.getByLabelText('章节号'), { target: { value: '7' } })
    expect(screen.getByText(/开始第 7 章/)).toBeInTheDocument()
    expect(screen.queryByText(/继续/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /开始/ }))
    expect(onBegin).toHaveBeenCalled()
    expect(onResume).not.toHaveBeenCalled()
  })

  it('shows 开始 when same-chapter staged run belongs to a different book', () => {
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        stagedRuns={[
          {
            runId: 'r1',
            chapter: 5,
            recoverable: true,
            bookId: 'book-other',
          } as never,
        ]}
      />,
    )
    expect(screen.getByText(/开始第 5 章/)).toBeInTheDocument()
    expect(screen.queryByText(/继续第 5 章/)).not.toBeInTheDocument()
  })

  it('shows 继续 when same-chapter staged run is not recoverable', () => {
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        stagedRuns={[{ runId: 'r1', chapter: 5, recoverable: false }]}
      />,
    )
    expect(screen.getByText(/继续第 5 章/)).toBeInTheDocument()
  })

  it('calls onResume for a same-chapter staged run even when recoverable is false', () => {
    const onResume = vi.fn()
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        onResume={onResume}
        stagedRuns={[{ runId: 'r1', chapter: 5, recoverable: false }]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /继续/ }))
    expect(onResume).toHaveBeenCalledWith(5)
  })

  it('disabled with 进行中 text when pipelineRunning', () => {
    render(<BeginChapterButton onBegin={vi.fn()} pipelineRunning />)
    const btn = screen.getByRole('button', { name: /进行中/ })
    expect(btn).toBeDisabled()
    expect(btn.textContent).toContain('进行中')
  })

  it('pipelineRunning overrides staged run — shows 进行中 not 继续', () => {
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        stagedRuns={[{ runId: 'r1', chapter: 5, recoverable: true }]}
        pipelineRunning
      />,
    )
    const btn = screen.getByRole('button', { name: /进行中/ })
    expect(btn.textContent).toContain('进行中')
    expect(btn.textContent).not.toContain('继续')
  })

  it('calls onResume with chapter when resume button is clicked', () => {
    const onResume = vi.fn()
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        onResume={onResume}
        stagedRuns={[{ runId: 'run-42', chapter: 5, recoverable: true }]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /继续/ }))
    expect(onResume).toHaveBeenCalledWith(5)
  })

  it('calls onBegin when no staged run and begin button is clicked', () => {
    const onBegin = vi.fn()
    render(<BeginChapterButton onBegin={onBegin} stagedRuns={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /开始/ }))
    expect(onBegin).toHaveBeenCalled()
  })

  it('uses latest staged run when multiple exist for the same chapter', () => {
    const onResume = vi.fn()
    render(
      <BeginChapterButton
        onBegin={vi.fn()}
        onResume={onResume}
        stagedRuns={[
          { runId: 'first', chapter: 5, recoverable: true },
          { runId: 'latest', chapter: 5, recoverable: true },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /继续/ }))
    expect(onResume).toHaveBeenCalledWith(5)
  })
})
