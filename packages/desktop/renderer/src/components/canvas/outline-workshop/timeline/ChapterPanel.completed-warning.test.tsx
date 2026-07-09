// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { ChapterPanel } from './ChapterPanel.js'
import { WorkshopProvider } from '../workshop-context.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

// sumi merge-gate finding #2: chapters that already have prose
// (contentStatus in {completed, drafted, revised}) must surface an
// inline warning near 重开编辑 / BeatEditor so the author knows the
// outline edits do NOT modify the finished draft.
//
// The warning is shown in the Outline tab — it does not belong in
// Pipeline/Write tabs (those don't expose the BeatEditor).

const now = '2026-01-01T00:00:00Z'

function makeNode(contentStatus: OutlineNode['contentStatus'], id = 'ch-1'): OutlineNode {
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
      reviewState: 'certified',
    },
    contentStatus,
    provenance: { source: 'human' },
    children: [],
    pipelineChapter: 1,
    wordCount: contentStatus === 'planned' ? 0 : 2400,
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

beforeEach(() => {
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

const EXPECTED_WARNING = '本章已有正文。这里修改的是大纲记录，不会改动已写正文。'

function renderPanel(node: OutlineNode) {
  const doc = makeDoc(node)
  return render(
    <WorkshopProvider>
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
}

describe('ChapterPanel — completed-prose edit warning (sumi merge-gate fix #2)', () => {
  it('renders the warning when contentStatus is completed', () => {
    const { container } = renderPanel(makeNode('completed'))
    const note = container.querySelector('.ow-panel-edit-note')
    expect(note).not.toBeNull()
    expect(note?.textContent).toBe(EXPECTED_WARNING)
  })

  it('renders the warning when contentStatus is drafted', () => {
    const { container } = renderPanel(makeNode('drafted'))
    const note = container.querySelector('.ow-panel-edit-note')
    expect(note).not.toBeNull()
    expect(note?.textContent).toBe(EXPECTED_WARNING)
  })

  it('renders the warning when contentStatus is revised', () => {
    const { container } = renderPanel(makeNode('revised'))
    const note = container.querySelector('.ow-panel-edit-note')
    expect(note).not.toBeNull()
    expect(note?.textContent).toBe(EXPECTED_WARNING)
  })

  it('does NOT render the warning when contentStatus is planned', () => {
    const { container } = renderPanel(makeNode('planned'))
    expect(container.querySelector('.ow-panel-edit-note')).toBeNull()
  })

  it('warning only appears in the Outline tab, not Pipeline or Write', () => {
    const { container } = renderPanel(makeNode('completed'))
    // Outline tab is the default — warning visible.
    expect(container.querySelector('.ow-panel-edit-note')).not.toBeNull()

    // Switch to Pipeline tab.
    const pipelineTab = Array.from(container.querySelectorAll('button.ow-panel-tab')).find(
      (b) => b.textContent?.includes('Pipeline'),
    ) as HTMLButtonElement | undefined
    expect(pipelineTab).toBeDefined()
    act(() => {
      fireEvent.click(pipelineTab!)
    })
    expect(container.querySelector('.ow-panel-edit-note')).toBeNull()

    // Switch to Write tab.
    const writeTab = Array.from(container.querySelectorAll('button.ow-panel-tab')).find(
      (b) => b.textContent?.includes('Write'),
    ) as HTMLButtonElement | undefined
    expect(writeTab).toBeDefined()
    act(() => {
      fireEvent.click(writeTab!)
    })
    expect(container.querySelector('.ow-panel-edit-note')).toBeNull()
  })

  it('warning sits above BeatEditor so the user reads it before editing', () => {
    const { container } = renderPanel(makeNode('completed'))
    const note = container.querySelector('.ow-panel-edit-note')
    const editor = container.querySelector('.ow-beat-editor, .ow-beat-text, .ow-beat-body-text')
    expect(note).not.toBeNull()
    expect(editor).not.toBeNull()
    // DOM order: warning precedes BeatEditor (or its textarea).
    const noteIdx = Array.from(container.querySelectorAll('*')).indexOf(note as Element)
    const editorIdx = Array.from(container.querySelectorAll('*')).indexOf(editor as Element)
    expect(noteIdx).toBeLessThan(editorIdx)
  })

  // adversarial pre-review finding (edge-cases): warning should be
  // role="status" aria-live="polite" so screen readers announce it
  // when the panel switches between chapters of different status
  // (the panel itself doesn't unmount on chapter switch).
  it('warning uses role="status" aria-live="polite" for SR announcement', () => {
    const { container } = renderPanel(makeNode('drafted'))
    const note = container.querySelector('.ow-panel-edit-note')
    expect(note?.getAttribute('role')).toBe('status')
    expect(note?.getAttribute('aria-live')).toBe('polite')
  })
})
