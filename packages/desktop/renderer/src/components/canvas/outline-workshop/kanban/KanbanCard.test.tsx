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
    expect(container.querySelectorAll('.ow-kb-act').length).toBe(0)
  })

  it('renders no action buttons when all handlers are absent (drafted)', () => {
    const drafted = makeNode({ contentStatus: 'drafted', wordCount: 2400 })
    const { container } = render(<KanbanCard node={drafted} />)
    expect(container.querySelectorAll('.ow-kb-act').length).toBe(0)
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

describe('KanbanCard — written branch prose preview priority (bela #586 Fix C)', () => {
  // Written branch priority: prosePreview > beats > summary > "暂无大纲".
  // Prose preview is the most direct signal of what's on disk; the
  // outline cascade is the fallback while the IPC round-trip is in
  // flight and when resolution fails.

  it('renders the prose preview body when prosePreview is provided', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 2400,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: 'fallback summary text',
        beats: [
          {
            id: 'b1',
            kind: 'premise',
            text: 'fallback beat one',
            codexLinkIds: [],
            provenance: { source: 'human' },
          },
        ],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(
      <KanbanCard
        node={written}
        prosePreview={{
          text: '主角抵达山门，举目四望。',
          source: 'chapter-text',
          truncated: false,
        }}
      />,
    )
    const preview = container.querySelector('.ow-kb-prose-preview')
    expect(preview).not.toBeNull()
    expect(preview?.textContent).toBe('主角抵达山门，举目四望。')
    expect(preview?.getAttribute('data-prose-source')).toBe('chapter-text')
    // The fallback beat / summary must NOT render alongside the preview.
    expect(container.querySelector('.ow-kb-outline-item')).toBeNull()
    expect(container.querySelectorAll('.ow-kb-para').length).toBe(1)
  })

  it('prose preview takes priority over the outline summary fallback', () => {
    const written = makeNode({
      contentStatus: 'drafted',
      wordCount: 1500,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: 'summary should NOT show when preview is present',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(
      <KanbanCard
        node={written}
        // main's buildChapterPreview already appended the ellipsis when
        // truncated=true; the renderer renders the text verbatim and
        // must NOT append a second one.
        prosePreview={{ text: 'prose wins…', source: 'draft', truncated: true }}
      />,
    )
    const preview = container.querySelector('.ow-kb-prose-preview')
    expect(preview?.textContent).toBe('prose wins…')
    expect(preview?.getAttribute('data-prose-source')).toBe('draft')
    expect(container.textContent).not.toContain('summary should NOT show')
  })

  it('prose preview takes priority over the "暂无大纲" empty-fallback', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 3000,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(
      <KanbanCard
        node={written}
        prosePreview={{ text: 'committed prose', source: 'chapter-text', truncated: false }}
      />,
    )
    expect(container.querySelector('.ow-kb-empty')).toBeNull()
    expect(container.querySelector('.ow-kb-prose-preview')?.textContent).toBe(
      'committed prose',
    )
  })

  it('absent prosePreview falls through to the existing beats > summary > 暂无大纲 cascade', () => {
    // No prosePreview → outline cascade governs. Sanity check that the
    // fallback path stays intact and the new prop is genuinely optional.
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 2400,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [
          {
            id: 'b1',
            kind: 'premise',
            text: 'beat one',
            codexLinkIds: [],
            provenance: { source: 'human' },
          },
        ],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(<KanbanCard node={written} />)
    expect(container.querySelector('.ow-kb-prose-preview')).toBeNull()
    expect(container.querySelector('.ow-kb-outline-item')?.textContent).toContain(
      'beat one',
    )
  })

  it('whitespace-only prosePreview text falls through to the fallback cascade', () => {
    // Defensive: if main returns whitespace-only text (legacy / edge),
    // don't render an empty preview box.
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 2400,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: 'summary fallback',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(
      <KanbanCard
        node={written}
        prosePreview={{ text: '   \n\t  ', source: 'chapter-text', truncated: false }}
      />,
    )
    expect(container.querySelector('.ow-kb-prose-preview')).toBeNull()
    expect(container.querySelector('.ow-kb-para')?.textContent).toBe('summary fallback')
  })
})

describe('KanbanCard — prose paragraph splitting', () => {
  it('splits multi-line prose preview into separate <p> paragraphs', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 2400,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(
      <KanbanCard
        node={written}
        prosePreview={{
          text: '第一段落文字。\n\n第二段落文字。\n第三段落文字。',
          source: 'chapter-text',
          truncated: false,
        }}
      />,
    )
    const paras = container.querySelectorAll('.ow-kb-prose-preview .ow-kb-para')
    expect(paras.length).toBe(3)
    expect(paras[0]?.textContent).toBe('第一段落文字。')
    expect(paras[1]?.textContent).toBe('第二段落文字。')
    expect(paras[2]?.textContent).toBe('第三段落文字。')
  })

  it('renders the ellipsis from main verbatim and does NOT append a second one', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 5000,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(
      <KanbanCard
        node={written}
        // main's buildChapterPreview already appended '…' to the last
        // paragraph when truncated. The renderer must render it verbatim
        // — appending a second one would produce '……'.
        prosePreview={{
          text: '第一段。\n\n第二段。…',
          source: 'chapter-text',
          truncated: true,
        }}
      />,
    )
    const paras = container.querySelectorAll('.ow-kb-prose-preview .ow-kb-para')
    expect(paras.length).toBe(2)
    expect(paras[0]?.textContent).toBe('第一段。')
    expect(paras[1]?.textContent).toBe('第二段。…')
    // No double ellipsis anywhere.
    expect(container.textContent).not.toContain('……')
  })

  it('does not append ellipsis when truncated=false', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 100,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(
      <KanbanCard
        node={written}
        prosePreview={{
          text: '短文本。',
          source: 'chapter-text',
          truncated: false,
        }}
      />,
    )
    const paras = container.querySelectorAll('.ow-kb-prose-preview .ow-kb-para')
    expect(paras.length).toBe(1)
    expect(paras[0]?.textContent).toBe('短文本。')
  })

  it('collapses whitespace-only lines from multi-line prose', () => {
    const written = makeNode({
      contentStatus: 'completed',
      wordCount: 200,
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(
      <KanbanCard
        node={written}
        prosePreview={{
          text: '实际内容。\n   \n\t\n另一段。',
          source: 'chapter-text',
          truncated: false,
        }}
      />,
    )
    const paras = container.querySelectorAll('.ow-kb-prose-preview .ow-kb-para')
    expect(paras.length).toBe(2)
    expect(paras[0]?.textContent).toBe('实际内容。')
    expect(paras[1]?.textContent).toBe('另一段。')
  })
})

describe('KanbanCard — Writer agent dropdown placeholder', () => {
  it('always renders a disabled Writer dropdown button', () => {
    const { container } = render(<KanbanCard node={makeNode()} />)
    const agent = container.querySelector('.ow-kb-agent')
    expect(agent).not.toBeNull()
    expect((agent as HTMLButtonElement).disabled).toBe(true)
  })

  it('renders the Writer dropdown even when no handlers are provided', () => {
    const { container } = render(<KanbanCard node={makeNode()} />)
    expect(container.querySelector('.ow-kb-agent')).not.toBeNull()
    expect(container.querySelectorAll('.ow-kb-act').length).toBe(0)
  })
})

describe('KanbanCard — icon-only action buttons', () => {
  it('primary button renders icon + text label', () => {
    const onStart = vi.fn()
    const { container } = render(
      <KanbanCard node={makeNode()} onStartPlanning={onStart} />,
    )
    const primary = container.querySelector('.ow-kb-act-primary')
    expect(primary).not.toBeNull()
    expect(primary?.querySelector('svg')).not.toBeNull()
    expect(primary?.textContent).toContain('开始计划')
  })

  it('non-primary 发送聊天 button is icon-only with title tooltip', () => {
    const onSend = vi.fn()
    const { container } = render(
      <KanbanCard node={makeNode()} onSendToChat={onSend} />,
    )
    const chatBtn = container.querySelector('.ow-kb-act-icon[title="发送聊天"]')
    expect(chatBtn).not.toBeNull()
    expect(chatBtn?.querySelector('svg')).not.toBeNull()
    // Icon-only: no text content beyond the icon
    expect(chatBtn?.textContent?.trim()).toBe('')
  })
})

describe('KanbanCard — replan action (hide-on-undef, non-planned only)', () => {
  it('renders 重新计划 icon-only button for non-planned chapters when onReplan is provided', () => {
    const drafted = makeNode({ contentStatus: 'drafted', wordCount: 2400 })
    const onReplan = vi.fn()
    const { container, getByRole } = render(
      <KanbanCard node={drafted} onReplan={onReplan} />,
    )
    const btn = getByRole('button', { name: '重新计划' })
    fireEvent.click(btn)
    expect(onReplan).toHaveBeenCalledWith('ch-1')
    expect(btn.classList.contains('ow-kb-act-icon')).toBe(true)
    expect(btn.querySelector('svg')).not.toBeNull()
  })

  it('does NOT render 重新计划 for planned chapters even when onReplan is provided', () => {
    const onReplan = vi.fn()
    const { queryByRole } = render(
      <KanbanCard node={makeNode()} onReplan={onReplan} />,
    )
    expect(queryByRole('button', { name: '重新计划' })).toBeNull()
  })

  it('does NOT render 重新计划 for non-planned chapters when onReplan is absent', () => {
    const drafted = makeNode({ contentStatus: 'drafted', wordCount: 2400 })
    const { queryByRole } = render(<KanbanCard node={drafted} />)
    expect(queryByRole('button', { name: '重新计划' })).toBeNull()
  })
})
