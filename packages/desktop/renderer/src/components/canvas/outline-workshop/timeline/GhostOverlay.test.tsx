// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import { GhostOverlay } from './GhostOverlay.js'
import type { OutlinerProposalItem } from '@muses/writing-contracts'

function makeItem(
  kind: OutlinerProposalItem['kind'],
  overrides: Partial<OutlinerProposalItem> = {},
): OutlinerProposalItem {
  return {
    kind,
    reason: `reason for ${kind}`,
    destructive: false,
    canApply: true,
    patch: {},
    ...overrides,
  } as OutlinerProposalItem
}

const baseProps = {
  proposalId: 'p1',
  x: 200,
  top: 100,
  width: 174,
  height: 110,
}

afterEach(() => {
  cleanup()
})

describe('GhostOverlay (degraded — opens StagedReviewPanel)', () => {
  it('does not render accept/reject/adjust buttons (degradation regression)', () => {
    const { container } = render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create')}
        onOpenReview={vi.fn()}
      />,
    )
    // No action buttons remain — the ghost is now an indicator only.
    expect(container.querySelector('.ow-ghost-actions')).toBeNull()
    expect(container.querySelector('.ow-ghost-btn')).toBeNull()
    expect(screen.queryByText('接受')).toBeNull()
    expect(screen.queryByText('拒绝')).toBeNull()
    expect(screen.queryByText('调整')).toBeNull()
    expect(screen.queryByText('确认接受')).toBeNull()
  })

  it('click anywhere on the ghost fires onOpenReview with proposalId', () => {
    const onOpenReview = vi.fn()
    const { container } = render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('update')}
        onOpenReview={onOpenReview}
      />,
    )
    const ghost = container.querySelector('.ow-ghost') as HTMLElement
    fireEvent.click(ghost)
    expect(onOpenReview).toHaveBeenCalledWith('p1')
    expect(onOpenReview).toHaveBeenCalledTimes(1)
  })

  it('Enter/Space key also fires onOpenReview (a11y)', () => {
    const onOpenReview = vi.fn()
    const { container } = render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create')}
        onOpenReview={onOpenReview}
      />,
    )
    const ghost = container.querySelector('.ow-ghost') as HTMLElement
    fireEvent.keyDown(ghost, { key: 'Enter' })
    expect(onOpenReview).toHaveBeenCalledWith('p1')
    fireEvent.keyDown(ghost, { key: ' ' })
    expect(onOpenReview).toHaveBeenCalledTimes(2)
  })

  it('destructive item preserves red-border indicator styling', () => {
    const { container } = render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('delete', { destructive: true })}
        onOpenReview={vi.fn()}
      />,
    )
    expect(container.querySelector('.ow-ghost.destructive')).not.toBeNull()
    // Delete kind still shows the strikethrough text indicator.
    expect(screen.getByText('建议删除此章')).toBeTruthy()
  })

  it('canApply=false item preserves cannot-apply visual styling + notes tooltip', () => {
    const { container } = render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create', { canApply: false, notes: '上下文过期' })}
        onOpenReview={vi.fn()}
      />,
    )
    const ghost = container.querySelector('.ow-ghost.cannot-apply') as HTMLElement
    expect(ghost).not.toBeNull()
    // Notes surfaced as title tooltip for the pre-glance hint.
    expect(ghost.title).toBe('上下文过期')
  })

  it('renders the kind label for all four kinds', () => {
    for (const kind of ['create', 'update', 'delete', 'move'] as const) {
      cleanup()
      render(
        <GhostOverlay
          {...baseProps}
          item={makeItem(kind)}
          onOpenReview={vi.fn()}
        />,
      )
      const labels: Record<typeof kind, string> = {
        create: 'AI 建议新章',
        update: 'AI 建议修改',
        delete: 'AI 建议删除',
        move: 'AI 建议移动',
      }
      expect(screen.getByText(labels[kind])).toBeTruthy()
    }
  })

  it('shows a click-to-review hint affordance when interactive', () => {
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create')}
        onOpenReview={vi.fn()}
      />,
    )
    expect(screen.getByText('点击审查')).toBeTruthy()
  })

  it('degrades to non-interactive indicator when onOpenReview is omitted (dead-control guard)', () => {
    const { container } = render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create')}
      />,
    )
    const ghost = container.querySelector('.ow-ghost') as HTMLElement
    // Non-interactive: role=region, no tabIndex, no click hint.
    expect(ghost.getAttribute('role')).toBe('region')
    expect(ghost.tabIndex).toBe(-1)
    expect(screen.queryByText('点击审查')).toBeNull()
    expect(ghost.className).toContain('static')
    // Click does nothing (no handler wired).
    expect(() => {
      fireEvent.click(ghost)
    }).not.toThrow()
  })
})
