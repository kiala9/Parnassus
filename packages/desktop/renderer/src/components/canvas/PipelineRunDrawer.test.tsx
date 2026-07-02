// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { PipelineRunDrawer } from './PipelineRunDrawer'
import { RunGateProvider } from '../../contexts/run-gate'

const mockResolveRevise = vi.fn()

const mockRunGateValue = {
  state: {} as any,
  rewrittenConflicts: new Set(),
  begin: vi.fn(),
  resolveRevise: (action: any, selectedIssueIds: any) => mockResolveRevise(action, selectedIssueIds),
  abort: vi.fn(),
  takeover: vi.fn(),
  reset: vi.fn(),
  resolveStoryConflict: vi.fn(),
  dismissStoryConflict: vi.fn(),
  revokeStoryConflict: vi.fn(),
}

function render(ui: React.ReactElement) {
  return rtlRender(
      <RunGateProvider value={mockRunGateValue as any}>
        {ui}
      </RunGateProvider>
  )
}

afterEach(() => {
  cleanup()
  mockResolveRevise.mockReset()
})

const noop = () => {}

function makeChapterState(overrides: any = {}) {
  return {
    runId: 'r1',
    status: 'running',
    phase: 'composing',
    chapter: 3,
    tokensPrompt: 100,
    tokensCompletion: 200,
    llmCallCount: 5,
    cost: 0.0123,
    costByPhase: {},
    durationMs: 12000,
    logTail: [],
    reviseGate: null,
    error: null,
    chapterPath: 'books/test/ch-03',
    sources: [],
    ...overrides,
  }
}

describe('PipelineRunDrawer', () => {
  it('returns null when both chapter and bookbible state are null', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={null}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders ChapterCard when chapterState is provided', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.chc-card')).toBeInTheDocument()
  })

  it('renders ProgressSection when chapterState is provided', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.prs-section')).toBeInTheDocument()
  })

  it('renders PipelineCounters with LLM calls + Cost', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('LLM calls')).toBeInTheDocument()
    expect(screen.getByText('Cost')).toBeInTheDocument()
    expect(screen.queryByText('Prompt')).not.toBeInTheDocument()
    expect(screen.queryByText('Completion')).not.toBeInTheDocument()
  })

  it('does NOT render OutputsSection when outputs is empty', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.outs-section')).not.toBeInTheDocument()
  })

  it('does NOT render SourcesSection when sources is empty', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ sources: [] }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.srcs-section')).not.toBeInTheDocument()
  })

  it('renders SourcesSection with pills when sources has items', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          sources: [{ kind: 'chapter', label: '第二章' }],
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('来源')).toBeInTheDocument()
    expect(screen.getByText('章节')).toBeInTheDocument()
  })

  it('does NOT render log tail JSX (deleted in C8)', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ logTail: ['line 1', 'line 2'] }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.prd-tail')).not.toBeInTheDocument()
  })

  it('does NOT render inline phases list JSX (extracted to ProgressSection)', () => {
    const { container } = render(
      <PipelineRunDrawer
        chapterState={makeChapterState() as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(container.querySelector('.prd-phases')).not.toBeInTheDocument()
  })

  it('progress phase click scrolls to matching transcript stage anchor when present', () => {
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy
    const anchor = document.createElement('div')
    anchor.id = 'stage-planning-3'
    document.body.appendChild(anchor)
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ phase: 'composing' }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    screen.getByRole('button', { name: /跳转到 规划/ }).click()
    expect(scrollSpy).toHaveBeenCalled()
  })

  it('renders staged chapter runs as terminal, not in-progress', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ status: 'staged', phase: 'planning' }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )

    expect(screen.getByText('已暂存')).toBeInTheDocument()
    expect(screen.queryByText('进行中')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '中止' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument()
  })

  it('dismisses staged chapter runs from the drawer', () => {
    const onDismiss = vi.fn()
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ status: 'staged', phase: 'planning' }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={onDismiss}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(onDismiss).toHaveBeenCalled()
  })

  // Route-prediction model: the revise loop re-enters the 写作 station in
  // place (打回) — the station relabels to 修订 instead of appending a row.
  it('relabels the 写作 station to 修订 while revising', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ phase: 'revising' }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('修订')).toBeInTheDocument()
    expect(screen.queryByText('写作')).not.toBeInTheDocument()
  })

  it('keeps the 写作 label for a run that never revised', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({ phase: 'composing', costByPhase: {} }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('写作')).toBeInTheDocument()
    expect(screen.queryByText('修订')).not.toBeInTheDocument()
  })

  it('shows the 修订 relabel on a completed run that revised (cost attributed)', () => {
    render(
      <PipelineRunDrawer
        chapterState={makeChapterState({
          status: 'completed',
          phase: 'completed',
          costByPhase: { revising: 0.004 },
        // expects 修订 relabel via the data-known returned hint
        }) as any}
        bookbibleState={null}
        onAbort={noop}
        onDismiss={noop}
      />,
    )
    expect(screen.getByText('修订')).toBeInTheDocument()
  })
})
