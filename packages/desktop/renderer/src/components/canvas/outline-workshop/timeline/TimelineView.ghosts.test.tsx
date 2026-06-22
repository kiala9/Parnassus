// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { TimelineView } from './TimelineView.js'
import { WorkshopProvider } from '../workshop-context.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const VIEWPORT_WIDTH = 1200
const now = '2026-01-01T00:00:00Z'

class StubResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}

const originalResizeObserver = globalThis.ResizeObserver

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

function makeChapter(id: string, pipelineChapter: number): OutlineNode {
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
      reviewState: 'human_draft',
    },
    contentStatus: 'planned',
    provenance: { source: 'human' },
    children: [],
    pipelineChapter,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
}

function makeDoc(): OutlineDocument {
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
        children: ['ch-1', 'ch-2'],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      } as OutlineNode,
      'ch-1': makeChapter('ch-1', 1),
      'ch-2': makeChapter('ch-2', 2),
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

describe('TimelineView — Batch 4 ghost wiring', () => {
  it('renders the four mock ghosts whenever mocks are enabled (no mode gate)', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={makeDoc()} bookId="b1" useMockProposals={true} />
      </WorkshopProvider>,
    )
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
  })

  it('renders zero ghosts when useMockProposals is false', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={makeDoc()} bookId="b1" useMockProposals={false} />
      </WorkshopProvider>,
    )
    expect(container.querySelectorAll('.ow-ghost').length).toBe(0)
  })

  it('clicking a ghost fires onOpenReview with its proposalId (T4 degradation)', () => {
    const onOpenReview = vi.fn()
    const { container } = render(
      <WorkshopProvider>
        <TimelineView
          doc={makeDoc()}
          bookId="b1"
          useMockProposals={true}
          onOpenReview={onOpenReview}
        />
      </WorkshopProvider>,
    )
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
    const firstGhost = container.querySelector('.ow-ghost') as HTMLElement
    fireEvent.click(firstGhost)
    expect(onOpenReview).toHaveBeenCalledTimes(1)
    expect(onOpenReview.mock.calls[0]?.[0]).toBe('prop-create')
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
  })

  it('ghost degrades to non-interactive indicator when onOpenReview is not wired (dead-control guard)', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={makeDoc()} bookId="b1" useMockProposals={true} />
      </WorkshopProvider>,
    )
    const firstGhost = container.querySelector('.ow-ghost') as HTMLElement
    expect(firstGhost.getAttribute('role')).toBe('region')
    expect(firstGhost.tabIndex).toBe(-1)
    expect(firstGhost.querySelector('.ow-ghost-open-hint')).toBeNull()
    expect(firstGhost.className).toContain('static')
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
  })

  it('anchors a volume-parent create ghost at the volume add-slot, not on the first chapter', () => {
    // 3-layer: root → vol1 → [ch1(idx0,x=150), ch2(idx1,x=335)]. A
    // chapter-create proposal for a NEW chapter under vol1 must anchor at the
    // volume's add-slot (after ch2: endX 335 + cardSpacing 185 = 520), NOT at
    // the volume label center (242.5, which sits on top of ch1 for a small
    // volume — the "still pinned at 第1章" bug).
    const doc: OutlineDocument = {
      ...makeDoc(),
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
          children: ['vol1'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        vol1: {
          id: 'vol1',
          type: 'volume',
          version: 0,
          title: '第一卷',
          synopsis: {
            synopsisTemplate: 'volume-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: ['ch-1', 'ch-2'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        'ch-1': makeChapter('ch-1', 1),
        'ch-2': makeChapter('ch-2', 2),
      },
      proposals: {
        'prop-new-ch': {
          id: 'prop-new-ch',
          status: 'pending',
          mode: 'chapter-create',
          baseDocumentVersion: 0,
          items: [
            {
              id: 'item-create-1',
              kind: 'create',
              patch: { type: 'chapter', parentId: 'vol1', title: '第3章' },
              reason: 'append after the volume',
              destructive: false,
              canApply: true,
              status: 'pending',
              dependsOn: [],
            },
          ],
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          createdAt: now,
        },
      },
    } as OutlineDocument

    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="b1" onOpenReview={vi.fn()} />
      </WorkshopProvider>,
    )
    const ghost = container.querySelector('.ow-ghost') as HTMLElement
    expect(ghost).not.toBeNull()
    expect(ghost.style.left).toBe('433px')
    const dot = container.querySelector('.ow-ghost-dummy-dot') as HTMLElement
    expect(dot).not.toBeNull()
    expect(container.querySelector('.ow-ghost-connector')).not.toBeNull()
  })

  it('volume-expand proposal renders one floating banner, not stacked inline ghosts', () => {
    const onOpenReview = vi.fn()
    const items = ['n1', 'n2', 'n3'].map((id, i) => ({
      id,
      kind: 'create' as const,
      patch: { type: 'chapter', parentId: 'root', title: `新章${i + 2}` },
      reason: 'r',
      destructive: false,
      canApply: true,
      status: 'pending' as const,
      dependsOn: [],
    }))
    const doc: OutlineDocument = {
      ...makeDoc(),
      proposals: {
        vx: {
          id: 'vx',
          status: 'pending',
          mode: 'volume-expand',
          baseDocumentVersion: 0,
          items,
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          createdAt: now,
        },
      },
    } as OutlineDocument
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="b1" onOpenReview={onOpenReview} />
      </WorkshopProvider>,
    )
    // No inline ghosts for volume-expand (they used to stack at one anchor →
    // garbled overlap). One aggregate floating banner instead.
    expect(container.querySelectorAll('.ow-ghost').length).toBe(0)
    const banner = container.querySelector('.ow-proposal-banner.review') as HTMLElement
    expect(banner).not.toBeNull()
    expect(banner.textContent).toContain('新增 3 章')
    // D#16: the review banner's 审查 → button opens the panel (the old
    // bar was click-anywhere; now it's an explicit button).
    const reviewBtn = banner.querySelector('.ow-pb-review-go') as HTMLButtonElement
    fireEvent.click(reviewBtn)
    expect(onOpenReview).toHaveBeenCalledWith('vx')
  })

  it('hides the volume-expand banner while the review panel is open (面板和 banner 互斥)', () => {
    const items = ['n1', 'n2'].map((id, i) => ({
      id,
      kind: 'create' as const,
      patch: { type: 'chapter', parentId: 'root', title: `新章${i + 2}` },
      reason: 'r',
      destructive: false,
      canApply: true,
      status: 'pending' as const,
      dependsOn: [],
    }))
    const doc: OutlineDocument = {
      ...makeDoc(),
      proposals: {
        vx: {
          id: 'vx',
          status: 'pending',
          mode: 'volume-expand',
          baseDocumentVersion: 0,
          items,
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          createdAt: now,
        },
      },
    } as OutlineDocument
    // Panel open (activeProposalId set) → the floating banner must NOT render;
    // only one of {panel, banner} exists at a time.
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="b1" onOpenReview={vi.fn()} activeProposalId="vx" />
      </WorkshopProvider>,
    )
    expect(container.querySelector('.ow-proposal-banner.review')).toBeNull()
  })

  it('disables the add-node pills while any proposal is pending (待审时全 block)', () => {
    const doc: OutlineDocument = {
      ...makeDoc(),
      proposals: {
        p1: {
          id: 'p1',
          status: 'pending',
          mode: 'chapter-create',
          baseDocumentVersion: 0,
          items: [],
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          createdAt: now,
        },
      },
    } as OutlineDocument
    const { getByText } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="b1" onAddChapter={vi.fn()} onAddChapterAI={vi.fn()} />
      </WorkshopProvider>,
    )
    expect((getByText(/手动/) as HTMLButtonElement).disabled).toBe(true)
    expect((getByText(/AI 起本节/) as HTMLButtonElement).disabled).toBe(true)
  })

  it('leaves the add-node pills active when no proposal is pending', () => {
    const { getByText } = render(
      <WorkshopProvider>
        <TimelineView doc={makeDoc()} bookId="b1" onAddChapter={vi.fn()} onAddChapterAI={vi.fn()} />
      </WorkshopProvider>,
    )
    expect((getByText(/手动/) as HTMLButtonElement).disabled).toBe(false)
  })

  it('disables a volume expand button while any proposal is pending', () => {
    const doc: OutlineDocument = {
      ...makeDoc(),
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
          children: ['vol1'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        vol1: {
          id: 'vol1',
          type: 'volume',
          version: 0,
          title: '第一卷',
          synopsis: {
            synopsisTemplate: 'volume-default',
            summary: '',
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: 'human_draft',
          },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          children: ['ch-1', 'ch-2'],
          wordCount: 0,
          createdAt: now,
          updatedAt: now,
        } as OutlineNode,
        'ch-1': makeChapter('ch-1', 1),
        'ch-2': makeChapter('ch-2', 2),
      },
      proposals: {
        p1: {
          id: 'p1',
          status: 'pending',
          mode: 'volume-expand',
          baseDocumentVersion: 0,
          items: [],
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          createdAt: now,
        },
      },
    } as OutlineDocument
    const { getByText } = render(
      <WorkshopProvider>
        <TimelineView doc={doc} bookId="b1" onExpandVolumeWithAI={vi.fn()} />
      </WorkshopProvider>,
    )
    expect((getByText('AI 展开本卷') as HTMLButtonElement).disabled).toBe(true)
  })

  it('real doc.proposals win over a mock with the same id (dedup)', () => {
    // Real proposals are inserted before mocks in the merge order, so
    // a colliding id renders the real one and drops the fixture.
    const doc = makeDoc()
    const collisionReal = {
      ...doc,
      proposals: {
        'prop-create': {
          id: 'prop-create',
          status: 'pending' as const,
          mode: 'cold-start' as const,
          baseDocumentVersion: 0,
          items: [
            {
              id: 'real-item-create-1',
              kind: 'create' as const,
              patch: {},
              reason: 'REAL proposal',
              destructive: false,
              canApply: true,
              status: 'pending' as const,
              dependsOn: [],
              diffPreview: { summary: 'Real proposal', affectedNodeIds: [] },
            },
          ],
          usedContext: {
            bibleSections: [],
            codexEntryIds: [],
            neighborNodes: [],
            chapterSummaries: [],
          },
          createdAt: now,
        },
      },
    }
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={collisionReal} bookId="b1" useMockProposals={true} />
      </WorkshopProvider>,
    )
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
    expect(container.textContent).toContain('REAL proposal')
  })
})
