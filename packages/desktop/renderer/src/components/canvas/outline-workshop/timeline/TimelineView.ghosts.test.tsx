// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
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

  it('clicking 拒绝 dismisses one ghost from the stage', () => {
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
    const firstReject = container.querySelector('.ow-ghost-btn.reject')
    expect(firstReject).not.toBeNull()
    act(() => {
      fireEvent.click(firstReject!)
    })
    expect(container.querySelectorAll('.ow-ghost').length).toBe(3)
  })

  it('clicking 接受 on a non-destructive ghost dismisses it', () => {
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <ModeSwitch to="edit" />
        <TimelineView doc={makeDoc()} bookId="b1" useMockProposals={true} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('set-mode-edit'))
    })
    // First ghost in MOCK_PROPOSALS is "prop-create" which is non-destructive.
    const firstAccept = container.querySelector('.ow-ghost .ow-ghost-btn.accept')
    expect(firstAccept).not.toBeNull()
    act(() => {
      fireEvent.click(firstAccept!)
    })
    expect(container.querySelectorAll('.ow-ghost').length).toBe(3)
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
