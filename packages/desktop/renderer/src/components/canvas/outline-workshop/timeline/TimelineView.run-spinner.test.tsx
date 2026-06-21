// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { TimelineView } from './TimelineView.js'
import { WorkshopProvider } from '../workshop-context.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const now = '2026-01-01T00:00:00Z'
class RO { observe(){} disconnect(){} unobserve(){} }
beforeEach(() => {
  globalThis.ResizeObserver = RO as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(){ return 1200 } })
})
afterEach(() => { cleanup(); delete (HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth })

function chap(id: string, n: number): OutlineNode {
  return {
    id, type: 'chapter', version: 0, title: `第${n}章`,
    synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
    contentStatus: 'planned', provenance: { source: 'human' }, children: [], pipelineChapter: n, wordCount: 0, createdAt: now, updatedAt: now,
  } as OutlineNode
}
function doc(): OutlineDocument {
  return {
    schemaVersion: 1, bookId: 'b1', version: 0, rootId: 'root',
    nodes: {
      root: { id: 'root', type: 'book', version: 0, title: 'Book', synopsis: { synopsisTemplate: 'book-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' }, contentStatus: 'planned', provenance: { source: 'human' }, children: ['v1'], wordCount: 0, createdAt: now, updatedAt: now } as OutlineNode,
      v1: { id: 'v1', type: 'volume', version: 0, title: '第3卷', synopsis: { synopsisTemplate: 'volume-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' }, contentStatus: 'planned', provenance: { source: 'human' }, children: ['c1'], wordCount: 0, createdAt: now, updatedAt: now } as OutlineNode,
      c1: chap('c1', 1),
    },
    plans: {}, certifications: {}, proposals: {}, transactionJournals: {}, proposalImpacts: {}, codexLinks: {}, synopsisTemplates: {}, createdAt: now, updatedAt: now,
  } as OutlineDocument
}

function renderTL(extra: Record<string, unknown>) {
  return render(
    <WorkshopProvider>
      <TimelineView doc={doc()} bookId="b1" {...extra} />
    </WorkshopProvider>,
  )
}

describe('TimelineView — unified run spinner', () => {
  it('volume-expand running → renders TimelineRunSpinner with the volume label; no header pill', () => {
    const { container, getByText } = renderTL({ volumeRunningId: 'v1', volumeRunningLabel: '第3卷展开中…' })
    expect(container.querySelector('.ow-run-spinner')).toBeTruthy()
    expect(getByText('第3卷展开中…')).toBeTruthy()
    // old header pill class is gone
    expect(container.querySelector('.ow-vol-action-running')).toBeNull()
  })

  it('chapter-create running → renders TimelineRunSpinner with the chapter label', () => {
    const { container, getByText } = renderTL({ addChapterRunning: true, addChapterRunningLabel: '第 2 章生成中…' })
    expect(container.querySelector('.ow-run-spinner')).toBeTruthy()
    expect(getByText('第 2 章生成中…')).toBeTruthy()
  })

  it('not running → no run spinner', () => {
    const { container } = renderTL({})
    expect(container.querySelector('.ow-run-spinner')).toBeNull()
  })

  it('volume-expand takes priority over chapter-create when both run (single spinner, volume label)', () => {
    const { getByText, container } = renderTL({
      volumeRunningId: 'v1', volumeRunningLabel: '第3卷展开中…',
      addChapterRunning: true, addChapterRunningLabel: '第 2 章生成中…',
    })
    // activeRun if/else-if → volume wins; exactly one spinner, carrying the volume label.
    expect(container.querySelectorAll('.ow-run-spinner').length).toBe(1)
    expect(getByText('第3卷展开中…')).toBeTruthy()
  })
})
