// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { ChapterPanel } from './ChapterPanel.js'
import { WorkshopProvider } from '../workshop-context.js'
import type {
  OutlineDocument,
  OutlineNode,
  OutlineNodePlan,
} from '@muses/writing-contracts'

// sumi merge-gate finding #1 — fallback display (no schema mutation):
// when synopsis.beats is empty but node.activePlanId points at a real
// plan record, ChapterPanel's Outline tab surfaces the planner memo +
// goal as a read-only "legacy plan" section so the author can migrate
// the planner record into proper beats. Synopsis itself stays canonical
// and untouched.

const now = '2026-01-01T00:00:00Z'

function makeChapter(overrides: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id: 'ch-1',
    type: 'chapter',
    version: 0,
    title: 'Chapter One',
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
    pipelineChapter: 1,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as OutlineNode
}

function makePlan(overrides: Partial<OutlineNodePlan> = {}): OutlineNodePlan {
  return {
    id: 'plan-1',
    nodeId: 'ch-1',
    memo: '',
    goal: '',
    threadRefs: [],
    status: 'draft',
    derivedFromNodeVersion: 0,
    resolvedCodexSnapshot: {},
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    source: 'planner',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as OutlineNodePlan
}

function makeDoc(node: OutlineNode, plans: Record<string, OutlineNodePlan>): OutlineDocument {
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
    plans,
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

function renderPanel(node: OutlineNode, plans: Record<string, OutlineNodePlan>) {
  const doc = makeDoc(node, plans)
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

describe('ChapterPanel — legacy plan fallback (sumi merge-gate fix #1)', () => {
  it('renders the fallback for planner-source plans with memo + goal', () => {
    const node = makeChapter({ activePlanId: 'plan-1' })
    const plans = {
      'plan-1': makePlan({
        source: 'planner',
        memo: '主线推动：触发宗门内乱',
        goal: '让主角拿到宗门暗令',
      }),
    }
    const { container } = renderPanel(node, plans)
    const section = container.querySelector('.ow-panel-legacy-plan')
    expect(section).not.toBeNull()
    expect(section?.querySelector('.ow-panel-legacy-plan-label')?.textContent).toBe(
      'Planner 记录',
    )
    expect(section?.querySelector('.ow-panel-legacy-plan-goal')?.textContent).toContain(
      '让主角拿到宗门暗令',
    )
    expect(section?.querySelector('.ow-panel-legacy-plan-memo')?.textContent).toContain(
      '主线推动：触发宗门内乱',
    )
  })

  it('labels the fallback "Legacy Plan" for legacy-staged-outline-source plans', () => {
    const node = makeChapter({ activePlanId: 'plan-1' })
    const plans = {
      'plan-1': makePlan({
        source: 'legacy-staged-outline',
        memo: '原 .swarm 旧脚本备注',
      }),
    }
    const { container } = renderPanel(node, plans)
    expect(
      container.querySelector('.ow-panel-legacy-plan-label')?.textContent,
    ).toBe('Legacy Plan')
  })

  it('does NOT render the fallback when node has no activePlanId', () => {
    const node = makeChapter()
    const { container } = renderPanel(node, {})
    expect(container.querySelector('.ow-panel-legacy-plan')).toBeNull()
  })

  it('does NOT render the fallback when synopsis.beats already has entries', () => {
    // Beat-bearing nodes mean the author has already migrated; legacy
    // memo would just be noise.
    const node = makeChapter({
      activePlanId: 'plan-1',
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [
          {
            id: 'b1',
            kind: 'premise',
            text: 'has a beat already',
            codexLinkIds: [],
            provenance: { source: 'human' },
          },
        ],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
    } as Partial<OutlineNode>)
    const plans = {
      'plan-1': makePlan({ memo: 'legacy memo content' }),
    }
    const { container } = renderPanel(node, plans)
    expect(container.querySelector('.ow-panel-legacy-plan')).toBeNull()
  })

  it('does NOT render the fallback when the referenced plan has empty memo AND empty goal', () => {
    // An activePlan with no content is effectively unmigrated noise;
    // we hide the section entirely so the panel doesn't show an
    // empty labeled box.
    const node = makeChapter({ activePlanId: 'plan-1' })
    const plans = {
      'plan-1': makePlan({ memo: '', goal: '' }),
    }
    const { container } = renderPanel(node, plans)
    expect(container.querySelector('.ow-panel-legacy-plan')).toBeNull()
  })

  it('renders only the populated fields (goal-only plan has no empty memo div)', () => {
    const node = makeChapter({ activePlanId: 'plan-1' })
    const plans = {
      'plan-1': makePlan({ goal: '只有 goal 没有 memo', memo: '' }),
    }
    const { container } = renderPanel(node, plans)
    expect(container.querySelector('.ow-panel-legacy-plan-goal')?.textContent).toContain(
      '只有 goal 没有 memo',
    )
    expect(container.querySelector('.ow-panel-legacy-plan-memo')).toBeNull()
  })

  it('does NOT render the fallback when doc.plans is missing the referenced plan id', () => {
    // Defensive — if the schema invariant has drifted (e.g. mid-write
    // race), we shouldn't crash; we just hide the section.
    const node = makeChapter({ activePlanId: 'plan-missing' })
    const { container } = renderPanel(node, {})
    expect(container.querySelector('.ow-panel-legacy-plan')).toBeNull()
  })

  // adversarial pre-review finding (edge-cases): whitespace-only
  // memo + goal would otherwise render a labeled empty box.
  it('does NOT render the fallback when memo + goal are whitespace-only', () => {
    const node = makeChapter({ activePlanId: 'plan-1' })
    const plans = {
      'plan-1': makePlan({ memo: '   \n  ', goal: '\t' }),
    }
    const { container } = renderPanel(node, plans)
    expect(container.querySelector('.ow-panel-legacy-plan')).toBeNull()
  })

  // adversarial pre-review finding (edge-cases): once the author has
  // typed beats into the BeatEditor (editBuffer non-empty), the
  // legacy block should hide — even though synopsis.beats on disk is
  // still empty. Otherwise mid-edit users see both their fresh beats
  // AND the old planner record stacked.
  it('hides the fallback once the author has typed any beat into the editor', () => {
    const node = makeChapter({ activePlanId: 'plan-1' })
    const plans = {
      'plan-1': makePlan({ memo: 'legacy memo', goal: 'legacy goal' }),
    }
    const { container } = renderPanel(node, plans)
    // Block visible before any edit.
    expect(container.querySelector('.ow-panel-legacy-plan')).not.toBeNull()

    // Click "+ 添加 beat" to seed an entry in the buffer, then type into
    // the resulting textarea. Both must exist for the test to be
    // meaningful — assert their presence so a future refactor of the
    // BeatEditor markup fails this test loudly instead of skipping it.
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('添加 beat'),
    )
    expect(addBtn).toBeDefined()
    act(() => {
      fireEvent.click(addBtn!)
    })
    const textarea = container.querySelector<HTMLTextAreaElement>('.ow-beat-text')
    expect(textarea).not.toBeNull()
    act(() => {
      fireEvent.change(textarea!, { target: { value: 'fresh beat from author' } })
    })
    // After buffer becomes non-empty the fallback hides — even though
    // synopsis.beats on disk is still empty.
    expect(container.querySelector('.ow-panel-legacy-plan')).toBeNull()
  })
})
