// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { ChapterPeekCard } from './ChapterPeekCard.js'
import type { OutlineNode } from '@muses/writing-contracts'

const now = '2026-01-01T00:00:00Z'

function makeNode(overrides: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id: 'ch-1',
    type: 'chapter',
    version: 0,
    title: '第二章 · 雪夜来客',
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '陌生访客冒雪叩门。',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'certified',
    },
    contentStatus: 'drafted',
    provenance: { source: 'human' },
    children: [],
    pipelineChapter: 2,
    wordCount: 3108,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as OutlineNode
}

describe('ChapterPeekCard — T6b toto .more skin', () => {
  it('renders the synopsis summary and the word-count foot chip', () => {
    const { container } = render(
      <ChapterPeekCard node={makeNode()} x={100} top={0} cardHeight={110} />,
    )
    expect(container.querySelector('.ow-peek-summary')?.textContent).toBe('陌生访客冒雪叩门。')
    const words = container.querySelector('.ow-peek-words')
    expect(words).not.toBeNull()
    expect(words?.textContent).toContain('3,108')
  })

  it('prefers the conflict beat text over synopsis.summary when a conflict beat exists', () => {
    const node = makeNode({
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: 'fallback summary',
        beats: [
          { id: 'b1', kind: 'conflict', text: '访客生命垂危。', codexLinkIds: [], provenance: { source: 'human' } },
        ],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'certified',
      },
    })
    const { container } = render(<ChapterPeekCard node={node} x={100} top={0} cardHeight={110} />)
    expect(container.querySelector('.ow-peek-summary')?.textContent).toBe('访客生命垂危。')
  })

  it('renders 前往看板 only when onGoKanban is provided, and calls it on click', () => {
    const onGoKanban = vi.fn()
    const { container, rerender } = render(
      <ChapterPeekCard node={makeNode()} x={100} top={0} cardHeight={110} />,
    )
    expect(container.querySelector('.ow-peek-action')).toBeNull()

    rerender(<ChapterPeekCard node={makeNode()} x={100} top={0} cardHeight={110} onGoKanban={onGoKanban} />)
    const btn = container.querySelector('.ow-peek-action') as HTMLButtonElement
    expect(btn).not.toBeNull()
    fireEvent.click(btn)
    expect(onGoKanban).toHaveBeenCalledTimes(1)
  })

  it('does not render a rating (★) or prev/next (◀▶▶) — no data source for either', () => {
    const { container } = render(
      <ChapterPeekCard node={makeNode()} x={100} top={0} cardHeight={110} />,
    )
    expect(container.textContent).not.toContain('★')
    expect(container.textContent).not.toContain('◀')
    expect(container.textContent).not.toContain('▶')
  })
})
