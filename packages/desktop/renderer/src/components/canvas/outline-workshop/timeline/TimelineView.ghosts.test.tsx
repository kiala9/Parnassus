// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act, cleanup } from '@testing-library/react'
import { TimelineView } from './TimelineView.js'
import { WorkshopProvider, useWorkshop } from '../workshop-context.js'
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

function ModeSwitch({ to }: { readonly to: 'browse' | 'edit' }) {
  const { dispatch } = useWorkshop()
  return (
    <button
      type="button"
      data-testid={`set-mode-${to}`}
      onClick={() => dispatch({ type: 'SET_MODE', mode: to })}
    >
      {to}
    </button>
  )
}

describe('TimelineView — Batch 4 ghost wiring', () => {
  it('renders zero ghosts in browse mode even with mocks enabled', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={makeDoc()} bookId="b1" useMockProposals={true} />
      </WorkshopProvider>,
    )
    expect(container.querySelectorAll('.ow-ghost').length).toBe(0)
  })

  it('renders the four mock ghosts in edit mode when mocks are enabled', () => {
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={makeDoc()} bookId="b1" useMockProposals={true} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
  })

  it('renders zero ghosts when useMockProposals is false', () => {
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={makeDoc()} bookId="b1" useMockProposals={false} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    expect(container.querySelectorAll('.ow-ghost').length).toBe(0)
  })

  it('clicking a ghost fires onOpenReview with its proposalId (T4 degradation)', () => {
    const onOpenReview = vi.fn()
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView
          doc={makeDoc()}
          bookId="b1"
          useMockProposals={true}
          onOpenReview={onOpenReview}
        />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
    const firstGhost = container.querySelector('.ow-ghost') as HTMLElement
    act(() => {
      fireEvent.click(firstGhost)
    })
    expect(onOpenReview).toHaveBeenCalledTimes(1)
    // MOCK_PROPOSALS first entry is 'prop-create' (see __fixtures__).
    expect(onOpenReview.mock.calls[0]?.[0]).toBe('prop-create')
    // T4 contract: the ghost STAYS on stage after click — dismissal now
    // happens via StagedReviewPanel's resolve IPC (server-side), not a
    // client-side dismiss. So count remains 4.
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
  })

  it('ghost degrades to non-interactive indicator when onOpenReview is not wired (dead-control guard)', () => {
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={makeDoc()} bookId="b1" useMockProposals={true} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    const firstGhost = container.querySelector('.ow-ghost') as HTMLElement
    // No onOpenReview prop -> ghost is a non-interactive indicator:
    // role=region (not button), no tabIndex, no 点击审查 hint.
    expect(firstGhost.getAttribute('role')).toBe('region')
    expect(firstGhost.tabIndex).toBe(-1)
    expect(firstGhost.querySelector('.ow-ghost-open-hint')).toBeNull()
    expect(firstGhost.className).toContain('static')
    // Ghost count unchanged — indicator still shows the AI intent.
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

    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={doc} bookId="b1" onOpenReview={vi.fn()} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    const ghost = container.querySelector('.ow-ghost') as HTMLElement
    expect(ghost).not.toBeNull()
    // ghostX = endX(335) + cardSpacing(185) = 520; left = 520 - cardWidth/2(87) = 433.
    expect(ghost.style.left).toBe('433px')
    // The single create ghost also gets a placeholder dot + connector on the
    // spine so it reads as a chapter slotted into the timeline.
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
    const bar = container.querySelector('.ow-vexpand-bar') as HTMLElement
    expect(bar).not.toBeNull()
    expect(bar.textContent).toContain('新增 3 章')
    fireEvent.click(bar)
    expect(onOpenReview).toHaveBeenCalledWith('vx')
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
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={collisionReal} bookId="b1" useMockProposals={true} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    // 3 surviving mock (update, delete, move) + 1 real = 4 total.
    expect(container.querySelectorAll('.ow-ghost').length).toBe(4)
    expect(container.textContent).toContain('REAL proposal')
  })
})
