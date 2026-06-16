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

describe('GhostOverlay', () => {
  it('renders create kind with label', () => {
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create')}
        onAccept={vi.fn()}
        onReject={vi.fn()}
      />,
    )
    expect(screen.getByText('AI 建议新章')).toBeTruthy()
  })

  it('renders update kind with label', () => {
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('update')}
        onAccept={vi.fn()}
        onReject={vi.fn()}
      />,
    )
    expect(screen.getByText('AI 建议修改')).toBeTruthy()
  })

  it('renders delete kind with strikethrough text and destructive class', () => {
    const { container } = render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('delete', { destructive: true })}
        onAccept={vi.fn()}
        onReject={vi.fn()}
      />,
    )
    expect(screen.getByText('建议删除此章')).toBeTruthy()
    expect(container.querySelector('.ow-ghost.destructive')).not.toBeNull()
  })

  it('renders move kind with label', () => {
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('move')}
        onAccept={vi.fn()}
        onReject={vi.fn()}
      />,
    )
    expect(screen.getByText('AI 建议移动')).toBeTruthy()
  })

  it('accept calls onAccept for non-destructive', () => {
    const onAccept = vi.fn()
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create')}
        onAccept={onAccept}
        onReject={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByText('接受'))
    expect(onAccept).toHaveBeenCalledWith('p1')
  })

  it('destructive requires two-click confirmation', () => {
    const onAccept = vi.fn()
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('delete', { destructive: true })}
        onAccept={onAccept}
        onReject={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByText('接受'))
    expect(onAccept).not.toHaveBeenCalled()
    expect(screen.getByText('确认执行此破坏性操作？')).toBeTruthy()
    fireEvent.click(screen.getByText('确认接受'))
    expect(onAccept).toHaveBeenCalledWith('p1')
  })

  it('reject calls onReject without requiring confirmation', () => {
    const onReject = vi.fn()
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('update')}
        onAccept={vi.fn()}
        onReject={onReject}
      />,
    )
    fireEvent.click(screen.getByText('拒绝'))
    expect(onReject).toHaveBeenCalledWith('p1')
  })

  it('disables accept when canApply is false and surfaces notes via title', () => {
    const onAccept = vi.fn()
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create', { canApply: false, notes: '上下文过期' })}
        onAccept={onAccept}
        onReject={vi.fn()}
      />,
    )
    const btn = screen.getByText('接受') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(btn.title).toBe('上下文过期')
    fireEvent.click(btn)
    expect(onAccept).not.toHaveBeenCalled()
  })

  it('hides 调整 when no onAdjust handler is provided', () => {
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('create')}
        onAccept={vi.fn()}
        onReject={vi.fn()}
      />,
    )
    expect(screen.queryByText('调整')).toBeNull()
  })

  it('renders 调整 when onAdjust is provided and fires the handler', () => {
    const onAdjust = vi.fn()
    render(
      <GhostOverlay
        {...baseProps}
        item={makeItem('update')}
        onAccept={vi.fn()}
        onReject={vi.fn()}
        onAdjust={onAdjust}
      />,
    )
    fireEvent.click(screen.getByText('调整'))
    expect(onAdjust).toHaveBeenCalledWith('p1')
  })
})
