// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditEyeMenu } from './AuditEyeMenu'

afterEach(() => cleanup())

const baseProps = {
  unresolvedCount: 2,
  hasReport: true,
  auditOpen: true,
  onToggle: vi.fn(),
  visibleSeverities: { block: true, warn: true, info: true },
  onToggleSeverity: vi.fn(),
  activeTab: 'placed' as const,
  onTab: vi.fn(),
  placed: [{
    issueId: 'p1',
    severity: 'warn' as const,
    dimension: 'Hook',
    snippet: '断章偏弱…',
    line: 12,
  }],
  unplacedIssues: [{
    id: 'u1',
    severity: 'info' as const,
    dimension: 'Tone',
    description: '语气突兀的描述',
  }],
  onLocate: vi.fn(),
  onResolveUnplaced: vi.fn(),
  isStale: false,
}

describe('AuditEyeMenu', () => {
  it('disables the eye button when there is no report', () => {
    render(
      <AuditEyeMenu
        {...baseProps}
        hasReport={false}
        unresolvedCount={0}
      />,
    )
    expect(screen.getByRole('button', { name: '审稿批注' })).toBeDisabled()
  })

  it('filter toggle calls onToggleSeverity', () => {
    const onToggleSeverity = vi.fn()
    const { container } = render(
      <AuditEyeMenu
        {...baseProps}
        onToggleSeverity={onToggleSeverity}
      />,
    )

    fireEvent.mouseEnter(container.querySelector('.rs-editor-eye-wrap')!)
    fireEvent.click(screen.getByLabelText('提示'))
    expect(onToggleSeverity).toHaveBeenCalledWith('info')
  })

  it('tab switch calls onTab', () => {
    const onTab = vi.fn()
    const { container } = render(
      <AuditEyeMenu
        {...baseProps}
        onTab={onTab}
      />,
    )

    fireEvent.mouseEnter(container.querySelector('.rs-editor-eye-wrap')!)
    fireEvent.click(screen.getByRole('tab', { name: /无法定位/ }))
    expect(onTab).toHaveBeenCalledWith('unplaced')
  })

  it('placed row click calls onLocate with line', () => {
    const onLocate = vi.fn()
    const { container } = render(
      <AuditEyeMenu
        {...baseProps}
        onLocate={onLocate}
      />,
    )

    fireEvent.mouseEnter(container.querySelector('.rs-editor-eye-wrap')!)
    fireEvent.click(screen.getByText('Hook'))
    expect(onLocate).toHaveBeenCalledWith(12)
  })

  it('unplaced tab renders the full card and resolve calls onResolveUnplaced', () => {
    const onResolveUnplaced = vi.fn()
    const { container } = render(
      <AuditEyeMenu
        {...baseProps}
        activeTab="unplaced"
        onResolveUnplaced={onResolveUnplaced}
      />,
    )

    fireEvent.mouseEnter(container.querySelector('.rs-editor-eye-wrap')!)
    // the full card (not just a one-line row) is shown so the comment is readable
    expect(screen.getByText('语气突兀的描述')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /已解决/ }))
    expect(onResolveUnplaced).toHaveBeenCalledWith('u1')
  })
})
