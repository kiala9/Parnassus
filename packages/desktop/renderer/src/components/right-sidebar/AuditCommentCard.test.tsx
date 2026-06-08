// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditCommentCard } from './AuditCommentCard'

afterEach(() => cleanup())

const issue = {
  id: 'issue-1',
  severity: 'warn' as const,
  dimension: 'Hook Check',
  description: '断章钩子偏弱',
  suggestion: '加强悬念',
  evidence: '他转身离开。',
}

describe('AuditCommentCard', () => {
  it('renders embed placement with severity, dimension, body fields, and stale hint', () => {
    const { container } = render(
      <AuditCommentCard
        issue={issue}
        placement="embed"
        isStale
        onResolve={vi.fn()}
      />,
    )
    expect(container.querySelector('.rs-audit-card--embed')).toBeInTheDocument()
    expect(screen.getByText('警告')).toBeInTheDocument()
    expect(screen.getByText('Hook Check')).toBeInTheDocument()
    expect(screen.getByText('未解决')).toBeInTheDocument()
    expect(screen.getByText('断章钩子偏弱')).toBeInTheDocument()
    expect(screen.getByText('加强悬念')).toBeInTheDocument()
    expect(screen.getByText('他转身离开。')).toBeInTheDocument()
    expect(screen.getByText('基于上次审稿')).toBeInTheDocument()
    expect(screen.queryByText('无法定位原文')).not.toBeInTheDocument()
  })

  it('renders unplaced placement with locate hint and skip button', () => {
    const { container } = render(
      <AuditCommentCard
        issue={issue}
        placement="unplaced"
        onResolve={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    expect(container.querySelector('.rs-audit-card--unplaced')).toBeInTheDocument()
    expect(screen.getByText('无法定位原文')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '跳过' })).toBeInTheDocument()
  })

  it('calls resolve handler optimistically', () => {
    const onResolve = vi.fn()
    render(
      <AuditCommentCard
        issue={issue}
        placement="embed"
        onResolve={onResolve}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '已解决 ✓' }))
    expect(onResolve).toHaveBeenCalledTimes(1)
  })

  it('shows Chinese severity labels for block and info', () => {
    render(
      <AuditCommentCard
        issue={{ ...issue, severity: 'block' }}
        placement="embed"
        onResolve={vi.fn()}
      />,
    )
    expect(screen.getByText('阻断')).toBeInTheDocument()

    cleanup()
    render(
      <AuditCommentCard
        issue={{ ...issue, severity: 'info' }}
        placement="embed"
        onResolve={vi.fn()}
      />,
    )
    expect(screen.getByText('提示')).toBeInTheDocument()
  })
})
