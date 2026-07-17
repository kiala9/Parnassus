// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { MarkerIssueCard } from './MarkerIssueCard'

const issue: MarkerIssue = {
  id: 'issue-1',
  dimension: '角色区分度',
  severity: 'warn',
  section: 'roles',
  evidence: 'old role',
  description: 'needs stronger contrast',
  suggestion: 'rewrite role tags',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 8 },
}

afterEach(() => {
  cleanup()
})

describe('MarkerIssueCard closed-history rail presentation', () => {
  it('accepted rail cards are read-only and do not locate', async () => {
    const onSelect = vi.fn()
    const onReopen = vi.fn()
    render(
      <MarkerIssueCard
        issue={issue}
        status="accepted"
        variant="rail"
        onSelect={onSelect}
        onReopen={onReopen}
        onManualEdit={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    expect(screen.getByText('已采纳')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重新打开' })).toBeNull()
    expect(screen.queryByRole('button', { name: '忽略' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'AI 改' })).toBeNull()

    const select = screen.getByRole('button', { name: /needs stronger contrast/i })
    expect(select).toBeDisabled()
    await userEvent.click(select)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('dismissed rail cards may reopen and do not locate', async () => {
    const onSelect = vi.fn()
    const onReopen = vi.fn()
    render(
      <MarkerIssueCard
        issue={issue}
        status="dismissed"
        variant="rail"
        onSelect={onSelect}
        onReopen={onReopen}
        onManualEdit={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    expect(screen.getByText('已忽略')).toBeInTheDocument()
    const select = screen.getByRole('button', { name: /needs stronger contrast/i })
    expect(select).toBeDisabled()
    await userEvent.click(select)
    expect(onSelect).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: '重新打开' }))
    expect(onReopen).toHaveBeenCalledTimes(1)
  })

  it('accepted inline cards stay read-only even when onReopen is supplied', () => {
    render(
      <MarkerIssueCard
        issue={issue}
        status="accepted"
        variant="inline"
        onReopen={vi.fn()}
      />,
    )
    expect(screen.getByText(/已采纳/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重新打开' })).toBeNull()
  })
})
