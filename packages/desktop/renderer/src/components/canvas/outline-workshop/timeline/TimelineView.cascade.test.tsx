// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act, cleanup } from '@testing-library/react'
import { TimelineView } from './TimelineView.js'
import { WorkshopProvider, useWorkshop } from '../workshop-context.js'
import type {
  OutlineDocument,
  OutlineNode,
  OutlinerProposal,
  ProposalImpact,
} from '@muses/writing-contracts'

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
  delete (window as unknown as { muses?: unknown }).muses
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

function makeDoc(
  overrides: {
    proposals?: Record<string, OutlinerProposal>
    proposalImpacts?: Record<string, ProposalImpact>
  } = {},
): OutlineDocument {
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
    proposals: overrides.proposals ?? {},
    transactionJournals: {},
    proposalImpacts: overrides.proposalImpacts ?? {},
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

describe('TimelineView T5 — all items + cascade badges', () => {
  it('renders N ghosts for an N-item proposal (not just items[0])', () => {
    const multiItemProposal: OutlinerProposal = {
      id: 'prop-multi',
      status: 'pending',
      mode: 'restructure',
      baseDocumentVersion: 0,
      items: [
        {
          id: 'item-1',
          kind: 'update',
          targetNodeId: 'ch-1',
          patch: {},
          reason: 'update ch-1',
          destructive: false,
          canApply: true,
          status: 'pending',
          dependsOn: [],
        },
        {
          id: 'item-2',
          kind: 'update',
          targetNodeId: 'ch-2',
          patch: {},
          reason: 'update ch-2',
          destructive: false,
          canApply: true,
          status: 'pending',
          dependsOn: [],
        },
        {
          id: 'item-3',
          kind: 'delete',
          targetNodeId: 'ch-2',
          patch: {},
          reason: 'delete ch-2',
          destructive: true,
          canApply: true,
          status: 'pending',
          dependsOn: [],
        },
      ],
      usedContext: {
        bibleSections: [],
        codexEntryIds: [],
        neighborNodes: [],
        chapterSummaries: [],
      },
      createdAt: now,
    } as OutlinerProposal

    const doc = makeDoc({ proposals: { 'prop-multi': multiItemProposal } })
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={doc} bookId="b1" useMockProposals={false} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    // 3 items -> 3 ghosts (old items[0] render would have shown 1).
    expect(container.querySelectorAll('.ow-ghost').length).toBe(3)
    // All three reasons visible (confirms each item rendered).
    expect(container.textContent).toContain('update ch-1')
    expect(container.textContent).toContain('update ch-2')
    expect(container.textContent).toContain('delete ch-2')
  })

  it('cascade badge shows on a card with an unacknowledged impact', () => {
    const impact: ProposalImpact = {
      id: 'imp-1',
      sourceProposalId: 'prop-x',
      sourceNodeId: 'ch-1',
      affectedNodeId: 'ch-2',
      severity: 'auto-staled',
      reason: 'ch-1 change staled ch-2',
      createdAt: now,
    } as ProposalImpact

    const doc = makeDoc({ proposalImpacts: { 'imp-1': impact } })
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={doc} bookId="b1" useMockProposals={false} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    // ch-2 has the un-acked impact -> badge present.
    expect(container.querySelector('[data-testid="ow-cascade-badge-ch-2"]')).not.toBeNull()
    // ch-1 (the source, not affected) has no badge.
    expect(container.querySelector('[data-testid="ow-cascade-badge-ch-1"]')).toBeNull()
  })

  it('clicking the cascade badge calls acknowledgeImpact IPC for each impact', () => {
    const mockAck = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window, 'muses', {
      value: {
        outline: {
          acknowledgeImpact: mockAck,
        },
      },
      writable: true,
      configurable: true,
    })

    // Two impacts targeting ch-2 — both should be acked on one click
    // (tuna N1: batch operation).
    const impacts: Record<string, ProposalImpact> = {
      'imp-1': {
        id: 'imp-1',
        sourceProposalId: 'prop-x',
        sourceNodeId: 'ch-1',
        affectedNodeId: 'ch-2',
        severity: 'auto-staled',
        reason: 'stale 1',
        createdAt: now,
      } as ProposalImpact,
      'imp-2': {
        id: 'imp-2',
        sourceProposalId: 'prop-y',
        sourceNodeId: 'ch-1',
        affectedNodeId: 'ch-2',
        severity: 'needs-review',
        reason: 'stale 2',
        createdAt: now,
      } as ProposalImpact,
    }

    const doc = makeDoc({ proposalImpacts: impacts })
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={doc} bookId="b1" useMockProposals={false} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    const badge = container.querySelector(
      '[data-testid="ow-cascade-badge-ch-2"]',
    ) as HTMLElement
    act(() => {
      fireEvent.click(badge)
    })
    // Both impacts acked.
    expect(mockAck).toHaveBeenCalledTimes(2)
    expect(mockAck).toHaveBeenCalledWith({
      bookId: 'b1',
      impactId: 'imp-1',
      expectedVersion: 0,
    })
    expect(mockAck).toHaveBeenCalledWith({
      bookId: 'b1',
      impactId: 'imp-2',
      expectedVersion: 0,
    })
  })

  it('acknowledged impact (reviewedAt set) does not show a badge', () => {
    const impact: ProposalImpact = {
      id: 'imp-1',
      sourceProposalId: 'prop-x',
      sourceNodeId: 'ch-1',
      affectedNodeId: 'ch-2',
      severity: 'auto-staled',
      reason: 'already reviewed',
      createdAt: now,
      reviewedAt: now,
    } as ProposalImpact

    const doc = makeDoc({ proposalImpacts: { 'imp-1': impact } })
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={doc} bookId="b1" useMockProposals={false} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    // reviewedAt set -> badge dismissed.
    expect(container.querySelector('[data-testid="ow-cascade-badge-ch-2"]')).toBeNull()
  })
})
