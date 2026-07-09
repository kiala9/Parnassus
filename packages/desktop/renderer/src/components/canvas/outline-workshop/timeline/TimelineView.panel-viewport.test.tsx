// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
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

  it('panel top attaches flush to the card bottom edge (no 12px gap) and width stays ~336', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(chap('ch-1', 1))} bookId="b1" />
      </WorkshopProvider>,
    )
    const card = container.querySelector('.ow-ch-card') as HTMLElement
    fireEvent.click(card)
    const cardTop = parseFloat(card.style.top)
    const cardHeight = 110 // DEFAULT_VIEWPORT.cardHeight (TimelineView.tsx)
    const panel = container.querySelector('.ow-panel') as HTMLElement
    expect(panel).not.toBeNull()
    expect(parseFloat(panel.style.top)).toBe(cardTop + cardHeight)
    expect(panel.style.width).toBe('336px')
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
})
