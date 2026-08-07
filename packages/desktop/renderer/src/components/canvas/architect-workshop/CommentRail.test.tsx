// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  CommentRail,
  type CommentRailHistoryView,
} from './CommentRail'

const openIssue: MarkerIssue = {
  id: 'open-1',
  dimension: '角色区分度',
  severity: 'warn',
  section: 'roles',
  evidence: 'old role',
  description: 'open issue body',
  suggestion: 'fix it',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 8 },
}

const closedIssue: MarkerIssue = {
  id: 'closed-1',
  dimension: '世界一致性',
  severity: 'info',
  section: 'roles',
  evidence: 'old world',
  description: 'closed issue body',
  suggestion: 'leave it',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 8 },
}

afterEach(() => {
  cleanup()
})

function ControlledHarness({
  initialView = 'open',
}: {
  initialView?: CommentRailHistoryView
}) {
  const [historyView, setHistoryView] = useState<CommentRailHistoryView>(initialView)
  const issues = historyView === 'open' ? [openIssue] : [closedIssue]
  return (
    <CommentRail
      section="roles"
      issues={issues}
      open
      pinned={false}
      onTogglePin={vi.fn()}
      onEscape={vi.fn()}
      onPointerEnter={vi.fn()}
      onPointerLeave={vi.fn()}
      onFocusCapture={vi.fn()}
      onBlurCapture={vi.fn()}
      historyView={historyView}
      openCount={3}
      closedCount={2}
      onHistoryViewChange={setHistoryView}
      renderIssueCard={(issue) => <div data-testid={`card-${issue.id}`}>{issue.description}</div>}
    />
  )
}

describe('CommentRail closed-history presentation', () => {
  it('keeps legacy head when history props are omitted', () => {
    render(
      <CommentRail
        section="roles"
        issues={[openIssue]}
        open
        pinned={false}
        onTogglePin={vi.fn()}
        onEscape={vi.fn()}
        onPointerEnter={vi.fn()}
        onPointerLeave={vi.fn()}
        onFocusCapture={vi.fn()}
        onBlurCapture={vi.fn()}
        renderIssueCard={(issue) => <div>{issue.description}</div>}
      />,
    )

    expect(screen.queryByRole('tab', { name: /待处理/ })).toBeNull()
    expect(screen.queryByRole('tab', { name: /已关闭/ })).toBeNull()
    expect(screen.getByLabelText('1 条评论')).toHaveTextContent('1')
    expect(screen.getByText('open issue body')).toBeInTheDocument()
  })

  it('renders compact controlled tabs with counts and switches the list', async () => {
    render(<ControlledHarness />)

    const openTab = screen.getByRole('tab', { name: '待处理 (3)' })
    const closedTab = screen.getByRole('tab', { name: '已关闭 (2)' })
    expect(openTab).toHaveAttribute('aria-selected', 'true')
    expect(closedTab).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByTestId('card-open-1')).toBeInTheDocument()
    expect(screen.queryByTestId('card-closed-1')).toBeNull()

    await userEvent.click(closedTab)
    expect(screen.getByRole('tab', { name: '已关闭 (2)' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('card-closed-1')).toBeInTheDocument()
    expect(screen.queryByTestId('card-open-1')).toBeNull()
  })

  it('calls onHistoryViewChange when the closed tab is selected', async () => {
    const onHistoryViewChange = vi.fn()
    render(
      <CommentRail
        section="roles"
        issues={[openIssue]}
        open
        pinned={false}
        onTogglePin={vi.fn()}
        onEscape={vi.fn()}
        onPointerEnter={vi.fn()}
        onPointerLeave={vi.fn()}
        onFocusCapture={vi.fn()}
        onBlurCapture={vi.fn()}
        historyView="open"
        openCount={1}
        closedCount={0}
        onHistoryViewChange={onHistoryViewChange}
        renderIssueCard={(issue) => <div>{issue.description}</div>}
      />,
    )

    await userEvent.click(screen.getByRole('tab', { name: '已关闭 (0)' }))
    expect(onHistoryViewChange).toHaveBeenCalledWith('closed')
  })

  it('shows empty copy for the active history view', () => {
    const { rerender } = render(
      <CommentRail
        section="roles"
        issues={[]}
        open
        pinned={false}
        onTogglePin={vi.fn()}
        onEscape={vi.fn()}
        onPointerEnter={vi.fn()}
        onPointerLeave={vi.fn()}
        onFocusCapture={vi.fn()}
        onBlurCapture={vi.fn()}
        historyView="open"
        openCount={0}
        closedCount={1}
        onHistoryViewChange={vi.fn()}
        renderIssueCard={() => null}
      />,
    )
    expect(screen.getByText('暂无待处理评论')).toBeInTheDocument()

    rerender(
      <CommentRail
        section="roles"
        issues={[]}
        open
        pinned={false}
        onTogglePin={vi.fn()}
        onEscape={vi.fn()}
        onPointerEnter={vi.fn()}
        onPointerLeave={vi.fn()}
        onFocusCapture={vi.fn()}
        onBlurCapture={vi.fn()}
        historyView="closed"
        openCount={0}
        closedCount={0}
        onHistoryViewChange={vi.fn()}
        renderIssueCard={() => null}
      />,
    )
    expect(screen.getByText('暂无已关闭评论')).toBeInTheDocument()
  })

  it('exposes tablist labelling for a11y', () => {
    render(<ControlledHarness />)
    const tablist = screen.getByRole('tablist', { name: '评论筛选' })
    expect(within(tablist).getAllByRole('tab')).toHaveLength(2)
  })
})

describe('CommentRail tasks slot', () => {
  const baseProps = {
    section: 'codexEntries' as const,
    open: true,
    pinned: false,
    onTogglePin: vi.fn(),
    onEscape: vi.fn(),
    onPointerEnter: vi.fn(),
    onPointerLeave: vi.fn(),
    onFocusCapture: vi.fn(),
    onBlurCapture: vi.fn(),
  }

  it('renders tasks before issue cards', () => {
    render(
      <CommentRail
        {...baseProps}
        issues={[openIssue]}
        tasks={<div data-testid="task-secret">秘密待确认</div>}
        renderIssueCard={(issue) => <div data-testid={`card-${issue.id}`}>{issue.description}</div>}
      />,
    )
    const task = screen.getByTestId('task-secret')
    const card = screen.getByTestId('card-open-1')
    expect(
      task.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('suppresses the empty label when tasks exist without issues', () => {
    render(
      <CommentRail
        {...baseProps}
        issues={[]}
        tasks={<div data-testid="task-secret">秘密待确认</div>}
        renderIssueCard={() => null}
      />,
    )
    expect(screen.getByTestId('task-secret')).toBeInTheDocument()
    expect(screen.queryByText('本节无评论')).toBeNull()
  })
})
