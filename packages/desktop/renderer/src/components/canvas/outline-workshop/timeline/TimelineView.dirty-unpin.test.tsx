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
  HTMLElement.prototype.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  globalThis.ResizeObserver = originalResizeObserver
  delete (HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth
  delete (HTMLElement.prototype as unknown as { scrollTo?: unknown }).scrollTo
  vi.restoreAllMocks()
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
      beats: [
        {
          id: `${id}-b1`,
          kind: 'premise',
          text: 'p',
          codexLinkIds: [],
          provenance: { source: 'human' },
        },
      ],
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
        children: ['ch-1'],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      } as OutlineNode,
      'ch-1': makeChapter('ch-1', 1),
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

// Drives a pin + dirty seed through the same workshop context the
// TimelineView reads, then exposes state to the test.
function Bootstrap({
  onState,
  seedDirty,
}: {
  readonly onState: (s: ReturnType<typeof useWorkshop>['state']) => void
  readonly seedDirty: boolean
}) {
  const { state, dispatch } = useWorkshop()
  onState(state)
  return (
    <button
      type="button"
      data-testid="seed"
      onClick={() => {
        dispatch({ type: 'PIN_NODE', nodeId: 'ch-1' })
        if (seedDirty) {
          dispatch({
            type: 'SET_EDIT_BUFFER',
            nodeId: 'ch-1',
            beats: [
              {
                id: 'ch-1-b1',
                kind: 'premise',
                text: 'edited',
                codexLinkIds: [],
                provenance: { source: 'human' },
              },
            ],
          })
        }
      }}
    >
      seed
    </button>
  )
}

describe('TimelineView — dirty unpin via close/backdrop', () => {
  it('backdrop click without dirty just unpins', () => {
    let latest: ReturnType<typeof useWorkshop>['state'] | null = null
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <Bootstrap onState={(s) => { latest = s }} seedDirty={false} />
        <TimelineView doc={makeDoc()} bookId="b1" confirmDiscard={() => true} />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('seed'))
    })
    expect(latest!.pinnedNodeId).toBe('ch-1')
    const backdrop = container.querySelector('.ow-tl-backdrop')
    expect(backdrop).not.toBeNull()
    act(() => {
      fireEvent.click(backdrop!)
    })
    expect(latest!.pinnedNodeId).toBeNull()
  })

  it('backdrop click WITH dirty + decline keeps pin and buffer', () => {
    let latest: ReturnType<typeof useWorkshop>['state'] | null = null
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <Bootstrap onState={(s) => { latest = s }} seedDirty={true} />
        <TimelineView
          doc={makeDoc()}
          bookId="b1"
          confirmDiscard={() => false}
        />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('seed'))
    })
    expect(latest!.editBuffers.has('ch-1')).toBe(true)
    const backdrop = container.querySelector('.ow-tl-backdrop')
    act(() => {
      fireEvent.click(backdrop!)
    })
    // Pin stays, buffer stays, dirty stays.
    expect(latest!.pinnedNodeId).toBe('ch-1')
    expect(latest!.editBuffers.has('ch-1')).toBe(true)
    expect(latest!.dirtyNodeIds.has('ch-1')).toBe(true)
  })

  it('backdrop click WITH dirty + accept clears buffer AND unpins atomically', () => {
    let latest: ReturnType<typeof useWorkshop>['state'] | null = null
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <Bootstrap onState={(s) => { latest = s }} seedDirty={true} />
        <TimelineView
          doc={makeDoc()}
          bookId="b1"
          confirmDiscard={() => true}
        />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('seed'))
    })
    const backdrop = container.querySelector('.ow-tl-backdrop')
    act(() => {
      fireEvent.click(backdrop!)
    })
    expect(latest!.pinnedNodeId).toBeNull()
    expect(latest!.editBuffers.has('ch-1')).toBe(false)
    expect(latest!.dirtyNodeIds.has('ch-1')).toBe(false)
  })

  it('panel × button goes through the same dirty guard', () => {
    let latest: ReturnType<typeof useWorkshop>['state'] | null = null
    const { container, getByTestId } = render(
      <WorkshopProvider>
        <Bootstrap onState={(s) => { latest = s }} seedDirty={true} />
        <TimelineView
          doc={makeDoc()}
          bookId="b1"
          confirmDiscard={() => false}
        />
      </WorkshopProvider>,
    )
    act(() => {
      fireEvent.click(getByTestId('seed'))
    })
    const closeBtn = container.querySelector('.ow-panel-close')
    expect(closeBtn).not.toBeNull()
    act(() => {
      fireEvent.click(closeBtn!)
    })
    // Decline → still pinned and still dirty.
    expect(latest!.pinnedNodeId).toBe('ch-1')
    expect(latest!.dirtyNodeIds.has('ch-1')).toBe(true)
  })
})
