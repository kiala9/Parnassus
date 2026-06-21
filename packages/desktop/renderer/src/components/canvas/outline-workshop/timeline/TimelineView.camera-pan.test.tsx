// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { TimelineView } from './TimelineView.js'
import { WorkshopProvider } from '../workshop-context.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

const now = '2026-01-01T00:00:00Z'
class RO { observe(){} disconnect(){} unobserve(){} }
const scrollTo = vi.fn()
beforeEach(() => {
  globalThis.ResizeObserver = RO as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(){ return 1200 } })
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get(){ return 4000 } })
  HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo
})
afterEach(() => {
  cleanup(); scrollTo.mockClear()
  delete (HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth
  delete (HTMLElement.prototype as unknown as { scrollWidth?: number }).scrollWidth
})

function chap(id: string, n: number): OutlineNode {
  return { id, type: 'chapter', version: 0, title: `第${n}章`, synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' }, contentStatus: 'planned', provenance: { source: 'human' }, children: [], pipelineChapter: n, wordCount: 0, createdAt: now, updatedAt: now } as OutlineNode
}
function doc(): OutlineDocument {
  return { schemaVersion: 1, bookId: 'b1', version: 0, rootId: 'root',
    nodes: {
      root: { id: 'root', type: 'book', version: 0, title: 'Book', synopsis: { synopsisTemplate: 'book-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' }, contentStatus: 'planned', provenance: { source: 'human' }, children: ['v1'], wordCount: 0, createdAt: now, updatedAt: now } as OutlineNode,
      v1: { id: 'v1', type: 'volume', version: 0, title: '第3卷', synopsis: { synopsisTemplate: 'volume-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' }, contentStatus: 'planned', provenance: { source: 'human' }, children: ['c1'], wordCount: 0, createdAt: now, updatedAt: now } as OutlineNode,
      c1: chap('c1', 1),
    },
    plans: {}, certifications: {}, proposals: {}, transactionJournals: {}, proposalImpacts: {}, codexLinks: {}, synopsisTemplates: {}, createdAt: now, updatedAt: now } as OutlineDocument
}
function renderTL(extra: Record<string, unknown>) {
  return render(<WorkshopProvider><TimelineView bookId="b1" doc={doc()} {...extra} /></WorkshopProvider>)
}

describe('TimelineView — camera pan to running spinner', () => {
  it('volume-expand start → scrolls smoothly to center the spinner', () => {
    renderTL({ volumeRunningId: 'v1', volumeRunningLabel: '第3卷展开中…' })
    expect(scrollTo).toHaveBeenCalled()
    const arg = scrollTo.mock.calls[0]![0] as { left: number; behavior: string }
    expect(arg.behavior).toBe('smooth')
    expect(typeof arg.left).toBe('number')
    expect(arg.left).toBeGreaterThanOrEqual(0)
  })

  it('idle (no run) → does not scroll', () => {
    renderTL({})
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
