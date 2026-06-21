// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, cleanup, act } from '@testing-library/react'
import { ChapterPanel } from './ChapterPanel.js'
import { WorkshopProvider, useWorkshop } from '../workshop-context.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const now = '2026-01-01T00:00:00Z'

function makeNode(id = 'ch-1'): OutlineNode {
  return {
    id,
    type: 'chapter',
    version: 0,
    title: 'Chapter One',
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [
        {
          id: 'b1',
          kind: 'premise',
          text: 'original premise',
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
    pipelineChapter: 1,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  } as OutlineNode
}

function makeDoc(node: OutlineNode): OutlineDocument {
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version: 7,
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

// Test helper that exposes the workshop state + dispatch so assertions
// can introspect the dirty / editBuffers maps without poking at React
// internals.
function StateProbe({ onState }: { onState: (s: ReturnType<typeof useWorkshop>['state']) => void }) {
  const { state } = useWorkshop()
  onState(state)
  return null
}

beforeEach(() => {
  // Calls inside ChapterPanel hit window.muses.outline; we don't drive
  // these here (the test exercises close/discard paths, not save), so a
  // minimal stub is enough.
  ;(window as unknown as { muses: unknown }).muses = {
    outline: {
      updateSynopsis: vi.fn().mockResolvedValue(undefined),
      certify: vi.fn().mockResolvedValue(undefined),
      markStale: vi.fn().mockResolvedValue(undefined),
    },
  }
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

describe('ChapterPanel — close / backdrop / conflict reload paths', () => {
  it('typing into BeatEditor stores the buffer in the reducer + flips dirty', () => {
    const node = makeNode()
    const doc = makeDoc(node)
    let latestState: ReturnType<typeof useWorkshop>['state'] | null = null
    const onClose = vi.fn()
    render(
      <WorkshopProvider>
        <StateProbe onState={(s) => { latestState = s }} />
        <ChapterPanel
          node={node}
          doc={doc}
          bookId="b1"
          x={400}
          top={100}
          cardHeight={110}
          stageWidth={2000}
          onClose={onClose}
        />
      </WorkshopProvider>,
    )

    const textarea = document.querySelector<HTMLTextAreaElement>('.ow-beat-text')
    expect(textarea).not.toBeNull()
    act(() => {
      fireEvent.change(textarea!, { target: { value: 'edited premise' } })
    })

    expect(latestState!.dirtyNodeIds.has('ch-1')).toBe(true)
    const buf = latestState!.editBuffers.get('ch-1')
    expect(buf?.[0]?.text).toBe('edited premise')
  })

  it('after save success the reducer drops both buffer + dirty atomically', async () => {
    const node = makeNode()
    const doc = makeDoc(node)
    let latestState: ReturnType<typeof useWorkshop>['state'] | null = null
    render(
      <WorkshopProvider>
        <StateProbe onState={(s) => { latestState = s }} />
        <ChapterPanel
          node={node}
          doc={doc}
          bookId="b1"
          x={400}
          top={100}
          cardHeight={110}
          stageWidth={2000}
          onClose={() => {}}
        />
      </WorkshopProvider>,
    )
    const textarea = document.querySelector<HTMLTextAreaElement>('.ow-beat-text')
    act(() => {
      fireEvent.change(textarea!, { target: { value: 'edited premise' } })
    })
    expect(latestState!.dirtyNodeIds.has('ch-1')).toBe(true)
    const saveBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('保存大纲'),
    )
    expect(saveBtn).toBeDefined()
    await act(async () => {
      fireEvent.click(saveBtn!)
      await Promise.resolve()
    })
    expect(latestState!.dirtyNodeIds.has('ch-1')).toBe(false)
    expect(latestState!.editBuffers.has('ch-1')).toBe(false)
  })

  it('version mismatch surfaces the conflict banner and "discard+reload" calls onReload', async () => {
    const node = makeNode()
    const doc = makeDoc(node)
    const updateSynopsis = vi.fn().mockRejectedValue(new Error('version mismatch'))
    ;(window as unknown as { muses: unknown }).muses = {
      outline: {
        updateSynopsis,
        certify: vi.fn(),
        markStale: vi.fn(),
      },
    }
    let latestState: ReturnType<typeof useWorkshop>['state'] | null = null
    const onReload = vi.fn().mockResolvedValue(undefined)
    render(
      <WorkshopProvider>
        <StateProbe onState={(s) => { latestState = s }} />
        <ChapterPanel
          node={node}
          doc={doc}
          bookId="b1"
          x={400}
          top={100}
          cardHeight={110}
          stageWidth={2000}
          onClose={() => {}}
          onReload={onReload}
        />
      </WorkshopProvider>,
    )

    const textarea = document.querySelector<HTMLTextAreaElement>('.ow-beat-text')
    act(() => {
      fireEvent.change(textarea!, { target: { value: 'edited premise' } })
    })
    const saveBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('保存大纲'),
    )
    await act(async () => {
      fireEvent.click(saveBtn!)
      await Promise.resolve()
    })

    const conflict = document.querySelector('.ow-cert-conflict')
    expect(conflict?.textContent).toContain('重新加载')
    const discardBtn = document.querySelector('.ow-cert-conflict-reload')
    expect(discardBtn).not.toBeNull()
    await act(async () => {
      fireEvent.click(discardBtn!)
      await Promise.resolve()
    })

    expect(onReload).toHaveBeenCalledTimes(1)
    expect(latestState!.dirtyNodeIds.has('ch-1')).toBe(false)
    expect(latestState!.editBuffers.has('ch-1')).toBe(false)
  })

  it('node.version bump drops the buffer + dirty even without an explicit click', () => {
    const node = makeNode()
    const doc = makeDoc(node)
    let latestState: ReturnType<typeof useWorkshop>['state'] | null = null
    const { rerender } = render(
      <WorkshopProvider>
        <StateProbe onState={(s) => { latestState = s }} />
        <ChapterPanel
          node={node}
          doc={doc}
          bookId="b1"
          x={400}
          top={100}
          cardHeight={110}
          stageWidth={2000}
          onClose={() => {}}
        />
      </WorkshopProvider>,
    )
    const textarea = document.querySelector<HTMLTextAreaElement>('.ow-beat-text')
    act(() => {
      fireEvent.change(textarea!, { target: { value: 'edited' } })
    })
    expect(latestState!.dirtyNodeIds.has('ch-1')).toBe(true)

    const bumped = { ...node, version: node.version + 1 }
    const bumpedDoc = makeDoc(bumped)
    rerender(
      <WorkshopProvider>
        <StateProbe onState={(s) => { latestState = s }} />
        <ChapterPanel
          node={bumped}
          doc={bumpedDoc}
          bookId="b1"
          x={400}
          top={100}
          cardHeight={110}
          stageWidth={2000}
          onClose={() => {}}
        />
      </WorkshopProvider>,
    )

    expect(latestState!.dirtyNodeIds.has('ch-1')).toBe(false)
    expect(latestState!.editBuffers.has('ch-1')).toBe(false)
  })
})
