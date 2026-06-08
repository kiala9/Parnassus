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
  it('renders severity, dimension, body fields, and hints', () => {
    render(
      <AuditCommentCard
        issue={issue}
        rect={{ top: 100, left: 80, width: 0, height: 18 }}
        isStale
        isUnplaced
        locked={false}
        onResolve={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    expect(screen.getByText('warn')).toBeInTheDocument()
    expect(screen.getByText('Hook Check')).toBeInTheDocument()
    expect(screen.getByText('未解决')).toBeInTheDocument()
    expect(screen.getByText('断章钩子偏弱')).toBeInTheDocument()
    expect(screen.getByText('加强悬念')).toBeInTheDocument()
    expect(screen.getByText('他转身离开。')).toBeInTheDocument()
    expect(screen.getByText('基于上次审稿')).toBeInTheDocument()
    expect(screen.getByText('无法定位原文')).toBeInTheDocument()
  })

  it('calls skip and resolve handlers', () => {
    const onResolve = vi.fn()
    const onSkip = vi.fn()
    render(
      <AuditCommentCard
        issue={issue}
        rect={{ top: 100, left: 80, width: 0, height: 18 }}
        isStale={false}
        isUnplaced={false}
        locked={false}
        onResolve={onResolve}
        onSkip={onSkip}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '跳过 → 下一条' }))
    fireEvent.click(screen.getByRole('button', { name: '已解决 ✓' }))
    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(onResolve).toHaveBeenCalledTimes(1)
  })

  it('disables resolve only when locked', () => {
    render(
      <AuditCommentCard
        issue={issue}
        rect={{ top: 100, left: 80, width: 0, height: 18 }}
        isStale={false}
        isUnplaced={false}
        locked
        onResolve={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '已解决 ✓' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '跳过 → 下一条' })).toBeEnabled()
  })
})
