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

describe('KanbanCard — written branch surfaces planning signal', () => {
  // sumi merge-gate fix #3: Kanban written branch must show the
  // chapter's planning signal (beats > summary), not just word count.
  // Word count stays in the meta line; the body never collapses to
  // "暂无正文" while beats/summary exist on the node.
  it('renders beats when the chapter is written and synopsis has beats', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 2400,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [
          {
            id: 'b-1',
            kind: 'premise',
            text: '主角抵达山门',
            codexLinkIds: [],
            provenance: { source: 'human' },
          },
          {
            id: 'b-2',
            kind: 'twist',
            text: '宗门长老揭示真相',
            codexLinkIds: [],
            provenance: { source: 'human' },
          },
        ],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    } as Partial<OutlineNode>)
    const { container } = render(<KanbanCard node={written} />)
    const items = container.querySelectorAll('.ow-kb-outline-item')
    expect(items.length).toBe(2)
    expect(items[0]?.textContent).toContain('主角抵达山门')
    expect(items[1]?.textContent).toContain('宗门长老揭示真相')
    // Word count still appears in the meta line, not the body.
    expect(container.querySelector('.ow-kb-meta')?.textContent).toContain('2,400')
  })

  it('falls back to synopsis.summary when written + beats empty', () => {
    const written = makeNode({
      contentStatus: 'drafted',
      wordCount: 1200,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '主角与对手在剑冢初次交锋。',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    } as Partial<OutlineNode>)
    const { container } = render(<KanbanCard node={written} />)
    expect(container.querySelectorAll('.ow-kb-outline-item').length).toBe(0)
    const summary = container.querySelector('.ow-kb-para')
    expect(summary).not.toBeNull()
    expect(summary?.textContent).toContain('主角与对手在剑冢初次交锋。')
    expect(container.querySelector('.ow-kb-meta')?.textContent).toContain('1,200')
  })

  it('renders 暂无大纲 only when both beats AND summary are empty', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 3000,
      // beats:[] + summary:'' by default makeNode shape — re-assert here
      // so the intent is explicit.
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    } as Partial<OutlineNode>)
    const { container } = render(<KanbanCard node={written} />)
    expect(container.querySelector('.ow-kb-empty')?.textContent).toBe('暂无大纲')
    // The word count still goes to meta — not the body.
    expect(container.querySelector('.ow-kb-meta')?.textContent).toContain('3,000')
  })

  // adversarial pre-review finding (edge-cases): whitespace-only
  // summary (legacy data shape) should collapse to 暂无大纲, not
  // render an empty paragraph.
  it('treats whitespace-only synopsis.summary as empty (falls back to 暂无大纲)', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 2400,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '   \n  ',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    } as Partial<OutlineNode>)
    const { container } = render(<KanbanCard node={written} />)
    // No paragraph rendered for whitespace-only.
    expect(container.querySelector('.ow-kb-para')).toBeNull()
    expect(container.querySelector('.ow-kb-empty')?.textContent).toBe('暂无大纲')
  })

  // adversarial pre-review finding (edge-cases): empty-string label
  // on a beat with empty text shouldn't render literal `[]`. Falls
  // through to the canonical kind enum.
  it('beat with empty text + empty-string label falls through to [kind]', () => {
    const outlined = makeNode({
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [
          {
            id: 'b-x',
            kind: 'turn' as const,
            text: '',
            label: '',
            codexLinkIds: [],
            provenance: { source: 'human' as const },
          },
        ],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    } as unknown as Partial<OutlineNode>)
    const { container } = render(<KanbanCard node={outlined} />)
    const item = container.querySelector('.ow-kb-outline-item')
    expect(item?.textContent).toContain('[turn]')
    expect(item?.textContent).not.toContain('[]')
  })

  it('beat with empty text + empty-string label falls through to [kind] in written branch too', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 1800,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [
          {
            id: 'b-x',
            kind: 'climax' as const,
            text: '',
            label: '',
            codexLinkIds: [],
            provenance: { source: 'human' as const },
          },
        ],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    } as unknown as Partial<OutlineNode>)
    const { container } = render(<KanbanCard node={written} />)
    const item = container.querySelector('.ow-kb-outline-item')
    expect(item?.textContent).toContain('[climax]')
    expect(item?.textContent).not.toContain('[]')
  })
})
