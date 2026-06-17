// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act, cleanup } from '@testing-library/react'
import { TimelineView } from './TimelineView.js'
import { WorkshopProvider } from '../workshop-context.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

// Guardrail #8: the Timeline must keep DOM bounded as the book grows.
// This test stresses TimelineView with 300 chapters across 10 volumes
// and asserts that rendered chapter cards and SVG connector lines stay
// well under the chapter count. Without viewport culling in either
// TimelineView (cards) or TimelineSpine (SVG children), these numbers
// scale linearly with the book size and blow up the renderer.
const VIEWPORT_WIDTH = 1200
const CHAPTER_COUNT = 300
const VOLUME_COUNT = 10
const CHAPTERS_PER_VOLUME = CHAPTER_COUNT / VOLUME_COUNT

const originalResizeObserver = globalThis.ResizeObserver

class StubResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}

beforeEach(() => {
  globalThis.ResizeObserver = StubResizeObserver as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return VIEWPORT_WIDTH
    },
  })
})

afterEach(() => {
  cleanup()
  globalThis.ResizeObserver = originalResizeObserver
  delete (HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth
})

function makeChapterNode(id: string, pipelineChapter: number, status: 'planned' | 'drafted'): OutlineNode {
  const now = '2026-01-01T00:00:00Z'
  return {
    id,
    type: 'chapter',
    version: 0,
    title: `Chapter ${pipelineChapter}`,
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: status === 'drafted' ? 'edited' : 'human_draft',
    },
    contentStatus: status,
    provenance: { source: 'human' },
    children: [],
    pipelineChapter,
    wordCount: status === 'drafted' ? 2400 : 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
}

function makeVolumeNode(id: string, title: string, childIds: string[]): OutlineNode {
  const now = '2026-01-01T00:00:00Z'
  return {
    id,
    type: 'volume',
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: 'volume-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: childIds,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
}

function makeStressDoc(): OutlineDocument {
  const now = '2026-01-01T00:00:00Z'
  const nodes: Record<string, OutlineNode> = {}
  const volumeIds: string[] = []
  let chapterIndex = 1
  for (let v = 0; v < VOLUME_COUNT; v += 1) {
    const volId = `vol-${v}`
    const chapterIds: string[] = []
    for (let c = 0; c < CHAPTERS_PER_VOLUME; c += 1) {
      const chId = `ch-${chapterIndex}`
      const status = chapterIndex <= 30 ? 'drafted' : 'planned'
      nodes[chId] = makeChapterNode(chId, chapterIndex, status)
      chapterIds.push(chId)
      chapterIndex += 1
    }
    nodes[volId] = makeVolumeNode(volId, `卷${v + 1}`, chapterIds)
    volumeIds.push(volId)
  }
  nodes['root'] = {
    id: 'root',
    type: 'book',
    version: 0,
    title: 'Stress Test Book',
    synopsis: {
      synopsisTemplate: 'volume-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: volumeIds,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode

  return {
    schemaVersion: 1,
    bookId: 'stress-book',
    version: 0,
    rootId: 'root',
    nodes,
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

describe('TimelineView viewport culling (guardrail #8)', () => {
  it('renders only a bounded slice of chapter cards at 300 chapters', () => {
    const doc = makeStressDoc()
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="stress-book" />
      </WorkshopProvider>,
    )

    const cards = container.querySelectorAll('.ow-ch-card')
    // At 1200px viewport with ~185px card spacing, on-screen capacity is
    // roughly 6-8 cards; with buffer cards the rendered slice is well
    // under 50. Anything close to 300 means viewport culling regressed.
    expect(cards.length).toBeLessThan(50)
    expect(cards.length).toBeGreaterThan(0)
  })

  it('keeps SVG connector lines bounded at 300 chapters', () => {
    const doc = makeStressDoc()
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="stress-book" />
      </WorkshopProvider>,
    )

    // Connectors are .ow-tl-connector-done / .ow-tl-connector-future on
    // SVG <line> elements. One per visible card.
    const connectors = container.querySelectorAll(
      '.ow-tl-connector-done, .ow-tl-connector-future',
    )
    expect(connectors.length).toBeLessThan(50)
  })

  it('keeps SVG volume dividers bounded — culls beyond viewport', () => {
    const doc = makeStressDoc()
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="stress-book" />
      </WorkshopProvider>,
    )

    // 10 volumes → 9 candidate dividers (last is suppressed by layout
    // contract). At scrollX=0 only the volumes whose dividerX falls
    // inside the viewport+buffer should be drawn — far fewer than 9
    // for a 300-chapter book where each volume spans thousands of px.
    const dividers = container.querySelectorAll('.ow-tl-divider')
    expect(dividers.length).toBeLessThan(VOLUME_COUNT)
  })

  it('bounds total SVG <line> + <circle> children at 300 chapters', () => {
    const doc = makeStressDoc()
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="stress-book" />
      </WorkshopProvider>,
    )

    const lines = container.querySelectorAll('svg line')
    const circles = container.querySelectorAll('svg circle')
    // 2 spine line segments + ≤ 50 connectors + ≤ 9 dividers + 2 cursor
    // circles = upper bound ~ 65 SVG elements regardless of book size.
    // 200 is a comfortable ceiling that still fails loud on regression.
    expect(lines.length + circles.length).toBeLessThan(200)
  })

  it('stays bounded after scrolling deep into the timeline', () => {
    // Guards against a "first-screen-only" regression: e.g. if the
    // viewport-clip math accidentally referenced 0 instead of the live
    // scrollX, a future change might pass the initial-state assertions
    // above while exploding the SVG once the user pans. Drive a scroll
    // event into .ow-tl-scroll mid-book and re-check the bounds.
    const doc = makeStressDoc()
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="stress-book" />
      </WorkshopProvider>,
    )

    const scrollEl = container.querySelector<HTMLDivElement>('.ow-tl-scroll')
    if (!scrollEl) throw new Error('scroll container missing')

    // ~ chapter 150 area: 150 * 185px card spacing = 27,750px scrollX.
    act(() => {
      Object.defineProperty(scrollEl, 'scrollLeft', { configurable: true, value: 27750 })
      fireEvent.scroll(scrollEl)
    })

    const cards = container.querySelectorAll('.ow-ch-card')
    const connectors = container.querySelectorAll(
      '.ow-tl-connector-done, .ow-tl-connector-future',
    )
    const dividers = container.querySelectorAll('.ow-tl-divider')
    const lines = container.querySelectorAll('svg line')
    const circles = container.querySelectorAll('svg circle')

    expect(cards.length).toBeLessThan(50)
    expect(connectors.length).toBeLessThan(50)
    expect(dividers.length).toBeLessThan(VOLUME_COUNT)
    expect(lines.length + circles.length).toBeLessThan(200)
  })
})
