// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { KanbanCard } from './KanbanCard.js'
import type { OutlineNode } from '@muses/writing-contracts'

const baseNow = '2026-01-01T00:00:00Z'

function makeNode(overrides: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id: 'ch-1',
    type: 'chapter',
    version: 0,
    title: 'Chapter One',
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    pipelineChapter: 1,
    wordCount: 0,
    createdAt: baseNow,
    updatedAt: baseNow,
    ...overrides,
  } as OutlineNode
}

afterEach(() => {
  cleanup()
})

describe('KanbanCard — dead-control hide-on-undef contract', () => {
  it('renders no action buttons when all handlers are absent (planned)', () => {
    const { container } = render(<KanbanCard node={makeNode()} />)
    expect(container.querySelectorAll('button').length).toBe(0)
  })

  it('renders no action buttons when all handlers are absent (drafted)', () => {
    const drafted = makeNode({ contentStatus: 'drafted', wordCount: 2400 })
    const { container } = render(<KanbanCard node={drafted} />)
    expect(container.querySelectorAll('button').length).toBe(0)
  })

  it('renders 开始计划 only when onStartPlanning is provided and node is planned', () => {
    const onStart = vi.fn()
    const { getByRole } = render(
      <KanbanCard node={makeNode()} onStartPlanning={onStart} />,
    )
    const btn = getByRole('button', { name: '开始计划' })
    fireEvent.click(btn)
    expect(onStart).toHaveBeenCalledWith('ch-1')
  })

  it('renders 打开编辑器 only when onOpenEditor is provided and node is drafted', () => {
    const drafted = makeNode({ contentStatus: 'drafted', wordCount: 2400 })
    const onOpen = vi.fn()
    const { getByRole } = render(
      <KanbanCard node={drafted} onOpenEditor={onOpen} />,
    )
    const btn = getByRole('button', { name: '打开编辑器' })
    fireEvent.click(btn)
    expect(onOpen).toHaveBeenCalledWith('ch-1')
  })

  it('does NOT render 开始计划 when node is drafted but onOpenEditor is also undefined', () => {
    const drafted = makeNode({ contentStatus: 'drafted', wordCount: 2400 })
    const onStart = vi.fn()
    // Drafted node uses onOpenEditor as its primary handler; onStartPlanning is
    // ignored here, so passing it must not surface a button.
    const { queryByRole } = render(
      <KanbanCard node={drafted} onStartPlanning={onStart} />,
    )
    expect(queryByRole('button', { name: '开始计划' })).toBeNull()
    expect(queryByRole('button', { name: '打开编辑器' })).toBeNull()
  })

  it('renders 发送聊天 only when onSendToChat is provided', () => {
    const onSend = vi.fn()
    const { getByRole } = render(
      <KanbanCard node={makeNode()} onSendToChat={onSend} />,
    )
    const btn = getByRole('button', { name: '发送聊天' })
    fireEvent.click(btn)
    expect(onSend).toHaveBeenCalledWith('ch-1')
  })

  it('still renders meta + status indicators without any handler', () => {
    const drafted = makeNode({ contentStatus: 'drafted', wordCount: 1234 })
    const { container } = render(<KanbanCard node={drafted} />)
    expect(container.textContent).toContain('1,234')
    expect(container.querySelector('.ow-kb-num')?.textContent).toContain('CH.1')
  })
})
