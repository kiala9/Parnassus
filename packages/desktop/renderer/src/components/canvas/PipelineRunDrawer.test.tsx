// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { PipelineRunDrawer } from './PipelineRunDrawer'
import type { BookBibleRunState } from '../../hooks/use-bookbible-run'
import type { RunState } from '../../hooks/use-begin-chapter'

const baseChapterState = {
  runId: 'r1',
  status: 'running',
  phase: 'writing',
  chapter: 1,
  tokensPrompt: 100,
  tokensCompletion: 200,
  llmCallCount: 3,
  costUsd: 0.05,
  durationMs: 12000,
  logTail: [],
  reviseGate: null,
  error: null,
  chapterPath: null,
} as unknown as RunState

const baseBookBibleState: BookBibleRunState = {
  kind: 'bookbible-bootstrap',
  status: 'running',
  startedAt: Date.now() - 28000,
  durationMs: 28000,
  bookId: 'bk1',
  draftIndex: null,
  stage: 'architect',
  logTail: ['phase → architect'],
  error: null,
}

afterEach(() => {
  cleanup()
})

describe('PipelineRunDrawer (F5)', () => {
  it('renders chapter view when chapterState is set', () => {
    render(
      <PipelineRunDrawer
        chapterState={baseChapterState}
        bookbibleState={null}
        onResolveRevise={vi.fn()}
        onAbort={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    expect(screen.queryByText(/CH·01/)).toBeTruthy()
  })

  it('renders bookbible view when bookbibleState is set', () => {
    render(
      <PipelineRunDrawer
        chapterState={null}
        bookbibleState={baseBookBibleState}
        onResolveRevise={vi.fn()}
        onAbort={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    expect(screen.queryByText(/起草设定稿/)).toBeTruthy()
  })

  it('renders nothing when both states null', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={null}
        bookbibleState={null}
        onResolveRevise={vi.fn()}
        onAbort={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    expect(container.firstChild).toBeNull()
  })
})
