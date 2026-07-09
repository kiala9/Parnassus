// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { TimelineView } from './TimelineView.js'
import { WorkshopProvider } from '../workshop-context.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const now = '2026-01-01T00:00:00Z'

class RO {
  observe() {}
  disconnect() {}
  unobserve() {}
}

beforeEach(() => {
  globalThis.ResizeObserver = RO as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return 1200
    },
  })
  HTMLElement.prototype.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  delete (HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth
  delete (HTMLElement.prototype as unknown as { scrollTo?: unknown }).scrollTo
  vi.restoreAllMocks()
})

function chap(id: string, n: number, over: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id,
    type: 'chapter',
    version: 0,
    title: `Chapter ${n}`,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [
        { id: 'b1', kind: 'premise', text: 'x', codexLinkIds: [], provenance: { source: 'human' } },
      ],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'certified',
    },
    contentStatus: 'drafted',
    provenance: { source: 'human' },
    children: [],
    pipelineChapter: n,
    wordCount: 2771,
    createdAt: now,
    updatedAt: now,
    ...over,
  } as OutlineNode
}

function docWith(node: OutlineNode): OutlineDocument {
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version: 0,
    rootId: 'root',
    nodes: {
      root: {
        id: 'root',
        type: 'book',
        version: 0,
        title: 'Book',
        synopsis: {
          synopsisTemplate: 'volume-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'human_draft',
        },
        contentStatus: 'planned',
        provenance: { source: 'human' },
        children: [node.id],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      } as OutlineNode,
      [node.id]: node,
    },
    plans: {},
    certifications: {},
    proposals: {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  } as OutlineDocument
}

describe('TimelineView panel viewport — stage height + focus follow', () => {
  it('stage height is 580px when no chapter is pinned', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(chap('ch-1', 1))} bookId="b1" />
      </WorkshopProvider>,
    )
    const stage = container.querySelector('.ow-tl-stage') as HTMLElement
    expect(stage.style.height).toBe('580px')
  })

  it('stage height grows to 1000px after pinning a chapter', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(chap('ch-1', 1))} bookId="b1" />
      </WorkshopProvider>,
    )
    const stage = container.querySelector('.ow-tl-stage') as HTMLElement
    expect(stage.style.height).toBe('580px')
    const card = container.querySelector('.ow-ch-card') as HTMLElement
    fireEvent.click(card)
    expect(stage.style.height).toBe('1000px')
  })

  it('T8: pinning grows the card ITSELF to ~336px wide (B1) and embeds the drawer inline (no independent panel geometry)', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(chap('ch-1', 1))} bookId="b1" />
      </WorkshopProvider>,
    )
    const card = container.querySelector('.ow-ch-card') as HTMLElement
    expect(card.style.width).toBe('174px') // idle
    fireEvent.click(card)
    expect(card.style.width).toBe('336px') // pinned — B1
    expect(card.classList.contains('ow-ch-pinned')).toBe(true)
    // S5: z-index rises so the grown card floats over neighbors.
    expect(card.style.zIndex).toBe('15')
    // The drawer renders INSIDE the card, flowing — not a separately
    // positioned/absolute floating panel (T1's old model).
    const panel = card.querySelector('.ow-panel') as HTMLElement
    expect(panel).not.toBeNull()
    expect(panel.classList.contains('ow-panel--embedded')).toBe(true)
  })

  it('T8/S2: hovering (not pinning) grows the card to ~276px and shows the inline .more, without touching height (jsdom: inline "auto")', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(chap('ch-1', 1))} bookId="b1" />
      </WorkshopProvider>,
    )
    const card = container.querySelector('.ow-ch-card') as HTMLElement
    fireEvent.mouseEnter(card)
    expect(card.style.width).toBe('276px')
    expect(card.style.height).toBe('auto')
    expect(card.style.zIndex).toBe('10')
    expect(card.querySelector('.ow-peek-summary')).not.toBeNull()
    // Hover-only never mounts the drawer.
    expect(card.querySelector('.ow-panel')).toBeNull()
  })

  it('T8/B2: an edge card (x near 0) clamps left to 12px instead of overflowing off-stage when it widens', () => {
    // pipelineChapter/index 0 → card.x = startOffset (150), well inside
    // half of the 336px pinned width (168) — the naive x-width/2 center
    // would go negative without the clamp.
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(chap('ch-1', 1))} bookId="b1" />
      </WorkshopProvider>,
    )
    const card = container.querySelector('.ow-ch-card') as HTMLElement
    fireEvent.click(card)
    expect(parseFloat(card.style.left)).toBe(12)
  })

  it('T8/S6: unpinning clears stale hoverNodeId — the card returns to idle width, not stuck at hover width', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(chap('ch-1', 1))} bookId="b1" />
      </WorkshopProvider>,
    )
    const card = container.querySelector('.ow-ch-card') as HTMLElement
    // Hover then pin WITHOUT an intervening mouseleave — while pinned,
    // onMouseLeave is gated off (S6), so hoverNodeId would stay stale at
    // this card's id if UNPIN didn't explicitly clear it.
    fireEvent.mouseEnter(card)
    fireEvent.click(card)
    const closeBtn = container.querySelector('.ow-panel-close') as HTMLElement
    fireEvent.click(closeBtn)
    expect(card.style.width).toBe('174px')
    expect(card.querySelector('.ow-peek-summary')).toBeNull()
  })

  it('calls scrollTo to bring the pinned card into view', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(chap('ch-1', 1))} bookId="b1" />
      </WorkshopProvider>,
    )
    const card = container.querySelector('.ow-ch-card') as HTMLElement
    fireEvent.click(card)
    expect(HTMLElement.prototype.scrollTo).toHaveBeenCalled()
    const scrollCalls = (HTMLElement.prototype.scrollTo as ReturnType<typeof vi.fn>).mock.calls
    const call = scrollCalls[0]?.[0] as { top: number; behavior: string }
    expect(call.top).toBeGreaterThanOrEqual(0)
    expect(call.behavior).toBe('smooth')
  })

  it('T8/B3: a pinned card that scrolls outside the viewport-culled range still renders (drawer stays mounted)', () => {
    // 20 chapters spaced 185px apart (cardSpacing) — enough that scrolling
    // deep into the book culls the early ones out of layout.visibleRange.
    const chapters = Array.from({ length: 20 }, (_, i) => chap(`ch-${i + 1}`, i + 1))
    const nodes: Record<string, OutlineNode> = {}
    for (const c of chapters) nodes[c.id] = c
    const manyDoc: OutlineDocument = {
      schemaVersion: 1,
      bookId: 'b1',
      version: 0,
      rootId: 'root',
      nodes: {
        root: {
          id: 'root', type: 'book', version: 0, title: 'Book',
          synopsis: { synopsisTemplate: 'volume-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
          contentStatus: 'planned', provenance: { source: 'human' }, children: chapters.map((c) => c.id),
          wordCount: 0, createdAt: now, updatedAt: now,
        } as OutlineNode,
        ...nodes,
      },
      plans: {}, certifications: {}, proposals: {}, transactionJournals: {}, proposalImpacts: {}, codexLinks: {}, synopsisTemplates: {}, createdAt: now, updatedAt: now,
    } as OutlineDocument

    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={manyDoc} bookId="b1" />
      </WorkshopProvider>,
    )
    // Pin the FIRST chapter (leftmost, x=150) while it's still on-screen.
    const firstCard = container.querySelector('.ow-ch-card') as HTMLElement
    fireEvent.click(firstCard)
    expect(container.querySelector('.ow-ch-pinned')).not.toBeNull()

    // Scroll deep enough that chapter 1's card.x (150) falls well outside
    // the culled visibleRange (startIndex climbs past index 0).
    const scrollEl = container.querySelector<HTMLDivElement>('.ow-tl-scroll')
    if (!scrollEl) throw new Error('scroll container missing')
    act(() => {
      Object.defineProperty(scrollEl, 'scrollLeft', { configurable: true, value: 3000 })
      fireEvent.scroll(scrollEl)
    })

    // Without the B3 union, the pinned card (+ its drawer) would have
    // unmounted here even though the backdrop (and pinnedNodeId) are
    // still live.
    expect(container.querySelector('.ow-ch-pinned')).not.toBeNull()
    expect(container.querySelector('.ow-ch-pinned .ow-panel')).not.toBeNull()
  })
})
