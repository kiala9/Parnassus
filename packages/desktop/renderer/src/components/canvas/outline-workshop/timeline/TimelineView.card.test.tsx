// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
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

function chap(id: string, n: number, over: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id, type: 'chapter', version: 0, title: `Chapter ${n}`,
    synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [
      { id: 'b1', kind: 'premise', text: 'x', codexLinkIds: [], provenance: { source: 'human' } },
    ], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'certified' },
    contentStatus: 'drafted', provenance: { source: 'human' }, children: [],
    pipelineChapter: n, wordCount: 2771, createdAt: now, updatedAt: now, ...over,
  } as OutlineNode
}
function doc(): OutlineDocument {
  return {
    schemaVersion: 1, bookId: 'b1', version: 0, rootId: 'root',
    nodes: {
      root: { id: 'root', type: 'book', version: 0, title: 'Book',
        synopsis: { synopsisTemplate: 'volume-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
        contentStatus: 'planned', provenance: { source: 'human' }, children: ['ch-1'], wordCount: 0, createdAt: now, updatedAt: now } as OutlineNode,
      'ch-1': chap('ch-1', 1),
    },
    plans: {}, certifications: {}, proposals: {}, transactionJournals: {}, proposalImpacts: {}, codexLinks: {}, synopsisTemplates: {}, createdAt: now, updatedAt: now,
  } as OutlineDocument
}

function docWith(node: OutlineNode): OutlineDocument {
  return {
    ...doc(),
    nodes: {
      root: { id: 'root', type: 'book', version: 0, title: 'Book',
        synopsis: { synopsisTemplate: 'volume-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
        contentStatus: 'planned', provenance: { source: 'human' }, children: [node.id], wordCount: 0, createdAt: now, updatedAt: now } as OutlineNode,
      [node.id]: node,
    },
  } as OutlineDocument
}

describe('TimelineView — unified resting card', () => {
  it('renders no beat chips and no text review badge on the card', () => {
    const { container } = render(<WorkshopProvider><TimelineView doc={doc()} bookId="b1" /></WorkshopProvider>)
    expect(container.querySelector('.ow-ch-edit-beats')).toBeNull()
    expect(container.querySelector('.ow-ch-beat-chip')).toBeNull()
    expect(container.querySelector('.ow-ch-review-badge')).toBeNull()
    expect(container.querySelector('.ow-ch-provenance')).toBeNull()
  })
  it('certified OUTLINE (planned + certified, 已起纲) keeps the green cue', () => {
    // contentVisual='certifiedOutline' → green left bar is correct here.
    const certifiedOutline = chap('ch-1', 1, { contentStatus: 'planned' }) // planned + certified(default) + beats
    const { container } = render(<WorkshopProvider><TimelineView doc={docWith(certifiedOutline)} bookId="b1" /></WorkshopProvider>)
    expect(container.querySelector('.ow-ch-card.ow-rv-certified')).not.toBeNull()
  })

  it('written chapter (已成稿) shows the written cue, not the certified green — regardless of prior reviewState', () => {
    // bug: a written+certified chapter kept the certified GREEN cue (same as
    // 已起纲), inconsistent with a written+human_draft chapter (blue). After
    // approval the left bar must show a consistent written cue (blue), so 已成稿
    // is visually distinct from 已起纲.
    const writtenCertified = chap('ch-1', 1) // drafted + certified → contentVisual 'written'
    const { container } = render(<WorkshopProvider><TimelineView doc={docWith(writtenCertified)} bookId="b1" /></WorkshopProvider>)
    expect(container.querySelector('.ow-ch-card.ow-rv-draft')).not.toBeNull()
    expect(container.querySelector('.ow-ch-card.ow-rv-certified')).toBeNull()
  })

  it('stale review still wins on a written card (do not swallow the staleness warning)', () => {
    const writtenStale = chap('ch-1', 1, {
      synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [
        { id: 'b1', kind: 'premise', text: 'x', codexLinkIds: [], provenance: { source: 'human' } },
      ], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'stale' },
    })
    const { container } = render(<WorkshopProvider><TimelineView doc={docWith(writtenStale)} bookId="b1" /></WorkshopProvider>)
    expect(container.querySelector('.ow-ch-card.ow-rv-stale')).not.toBeNull()
  })
})

describe('Task ① — planned-but-has-outline card shows title', () => {
  it('shows title + 待起纲 status chip (not 00/待规划) when planned + has beats', () => {
    // contentStatus='planned' + reviewState='human_draft' → contentVisual='planned'.
    // beats non-empty → NOT an empty planned slot → card shows title branch.
    // T6: the status chip must read 待起纲 here (uncertified) — the old
    // hardcoded "已起纲" tag showed regardless of certification, a mislabel
    // this fixture exists specifically to catch.
    const plannedWithBeats: OutlineNode = {
      id: 'ch-draft', type: 'chapter', version: 0, title: '第2章 例行故障',
      synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [
        { id: 'b1', kind: 'premise', text: 'beat text', codexLinkIds: [], provenance: { source: 'human' } },
      ], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
      contentStatus: 'planned', provenance: { source: 'human' }, children: [],
      wordCount: 0, createdAt: now, updatedAt: now,
    } as OutlineNode
    const { container } = render(
      <WorkshopProvider><TimelineView doc={docWith(plannedWithBeats)} bookId="b1" /></WorkshopProvider>,
    )
    // Should NOT render the big "00" placeholder.
    expect(container.querySelector('.ow-ch-num-big')).toBeNull()
    expect(container.querySelector('.ow-ch-hint')?.textContent).not.toBe('待规划')
    // Should render the title and an accurate 待起纲 status chip.
    expect(container.querySelector('.ow-ch-title')?.textContent).toBe('第2章 例行故障')
    const chip = container.querySelector('.ow-ch-status-chip')
    expect(chip?.textContent).toBe('待起纲')
    expect(chip?.classList.contains('ow-ch-status-chip--planned')).toBe(true)
  })

  it('still shows 00/待规划 for truly empty planned chapter (no beats, no summary)', () => {
    const plannedEmpty: OutlineNode = {
      id: 'ch-empty', type: 'chapter', version: 0, title: 'Chapter 0',
      synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [],
        constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
      contentStatus: 'planned', provenance: { source: 'human' }, children: [],
      wordCount: 0, createdAt: now, updatedAt: now,
    } as OutlineNode
    const { container } = render(
      <WorkshopProvider><TimelineView doc={docWith(plannedEmpty)} bookId="b1" /></WorkshopProvider>,
    )
    expect(container.querySelector('.ow-ch-num-big')).not.toBeNull()
    expect(container.querySelector('.ow-ch-hint')?.textContent).toBe('待规划')
  })
})

describe('Purge trash button — non-written (待起纲/已起纲) cards', () => {
  function plannedWithBeats(): OutlineNode {
    return {
      id: 'ch-draft', type: 'chapter', version: 0, title: '第2章 例行故障',
      synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [
        { id: 'b1', kind: 'premise', text: 'beat text', codexLinkIds: [], provenance: { source: 'human' } },
      ], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
      contentStatus: 'planned', provenance: { source: 'human' }, children: [],
      wordCount: 0, createdAt: now, updatedAt: now,
    } as OutlineNode
  }

  it('renders the trash button on a 待起纲 card when onPurgeChapter is provided', () => {
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(plannedWithBeats())} bookId="b1" onPurgeChapter={() => {}} />
      </WorkshopProvider>,
    )
    expect(container.querySelector('.ow-ch-status-chip')?.textContent).toBe('待起纲')
    expect(container.querySelector('.ow-ch-purge')).not.toBeNull()
  })

  it('does NOT render the trash button on a written (字数) card', () => {
    // contentStatus='drafted' + certified → contentVisual='written' → 字数 branch.
    const written = chap('ch-written', 1)
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(written)} bookId="b1" onPurgeChapter={() => {}} />
      </WorkshopProvider>,
    )
    expect(container.querySelector('.ow-ch-words')).not.toBeNull()
    expect(container.querySelector('.ow-ch-purge')).toBeNull()
  })

  it('does NOT render the trash button on a truly empty planned slot', () => {
    const plannedEmpty: OutlineNode = {
      id: 'ch-empty', type: 'chapter', version: 0, title: 'Chapter 0',
      synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [],
        constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
      contentStatus: 'planned', provenance: { source: 'human' }, children: [],
      wordCount: 0, createdAt: now, updatedAt: now,
    } as OutlineNode
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(plannedEmpty)} bookId="b1" onPurgeChapter={() => {}} />
      </WorkshopProvider>,
    )
    expect(container.querySelector('.ow-ch-purge')).toBeNull()
  })

  it('clicking the trash button calls onPurgeChapter with the node id and does NOT pin the card', () => {
    const onPurge = vi.fn()
    const { container } = render(
      <WorkshopProvider>
        <TimelineView doc={docWith(plannedWithBeats())} bookId="b1" onPurgeChapter={onPurge} />
      </WorkshopProvider>,
    )
    const btn = container.querySelector('.ow-ch-purge') as HTMLButtonElement
    expect(btn).not.toBeNull()
    fireEvent.click(btn)
    expect(onPurge).toHaveBeenCalledTimes(1)
    expect(onPurge).toHaveBeenCalledWith('ch-draft')
    // stopPropagation: the card did not pin, so no ChapterPanel mounted.
    expect(container.querySelector('.ow-ch-pinned')).toBeNull()
  })
})

describe('T6 — status chip 3-state mapping (aligned to deriveNodeVisualState.contentVisual)', () => {
  it('planned + uncertified → 待起纲', () => {
    const node: OutlineNode = {
      id: 'ch-1', type: 'chapter', version: 0, title: 'Chapter 1',
      synopsis: { synopsisTemplate: 'chapter-default', summary: '', beats: [
        { id: 'b1', kind: 'premise', text: 'x', codexLinkIds: [], provenance: { source: 'human' } },
      ], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
      contentStatus: 'planned', provenance: { source: 'human' }, children: [],
      wordCount: 0, createdAt: now, updatedAt: now,
    } as OutlineNode
    const { container } = render(<WorkshopProvider><TimelineView doc={docWith(node)} bookId="b1" /></WorkshopProvider>)
    const chip = container.querySelector('.ow-ch-status-chip')
    expect(chip?.textContent).toBe('待起纲')
    expect(chip?.classList.contains('ow-ch-status-chip--planned')).toBe(true)
  })

  it('planned + certified → 已起纲', () => {
    const node = chap('ch-1', 1, { contentStatus: 'planned' }) // chap() defaults reviewState to certified
    const { container } = render(<WorkshopProvider><TimelineView doc={docWith(node)} bookId="b1" /></WorkshopProvider>)
    const chip = container.querySelector('.ow-ch-status-chip')
    expect(chip?.textContent).toBe('已起纲')
    expect(chip?.classList.contains('ow-ch-status-chip--certifiedOutline')).toBe(true)
  })

  it('drafted/revised/completed → 已完成 regardless of reviewState', () => {
    const node = chap('ch-1', 1) // chap() defaults contentStatus to drafted + certified
    const { container } = render(<WorkshopProvider><TimelineView doc={docWith(node)} bookId="b1" /></WorkshopProvider>)
    const chip = container.querySelector('.ow-ch-status-chip')
    expect(chip?.textContent).toBe('已完成')
    expect(chip?.classList.contains('ow-ch-status-chip--written')).toBe(true)
  })
})
