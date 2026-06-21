import { describe, expect, it } from 'vitest'
import { deriveAdvisoryChips, deriveNodeVisualState } from './derive-node-state.js'
import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

function makeNode(
  overrides: Partial<Pick<OutlineNode, 'contentStatus'>> & {
    reviewState?: OutlineNode['synopsis']['reviewState']
  } = {},
): OutlineNode {
  const now = new Date().toISOString()

  return {
    id: 'test-node',
    type: 'chapter',
    version: 0,
    title: 'Test Chapter',
    synopsis: {
      synopsisTemplate: 'chapter-default',
      summary: '',
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: overrides.reviewState ?? 'human_draft',
    },
    contentStatus: overrides.contentStatus ?? 'planned',
    provenance: { source: 'human' },
    children: [],
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  }
}

function makeDoc(
  overrides: {
    hasStoryFrame?: boolean
    bookSummary?: string
    volumeWithBeats?: boolean
    certifiedChapterCount?: number
    firstChapterStatus?: OutlineNode['contentStatus']
  } = {},
): { doc: OutlineDocument; hasStoryFrame: boolean } {
  const now = new Date().toISOString()
  const rootId = 'root'

  const nodes: Record<string, OutlineNode> = {
    [rootId]: {
      id: rootId,
      type: 'book',
      version: 0,
      title: 'Book',
      synopsis: {
        synopsisTemplate: 'book-default',
        summary: overrides.bookSummary ?? '',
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
    },
    vol1: {
      id: 'vol1',
      type: 'volume',
      version: 0,
      title: 'Vol 1',
      synopsis: {
        synopsisTemplate: 'volume-default',
        summary: '',
        beats: overrides.volumeWithBeats
          ? [
              {
                id: 'beat1',
                kind: 'premise',
                text: 'The setting has a rule.',
                codexLinkIds: [],
                provenance: { source: 'human' },
              },
            ]
          : [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: 'human_draft',
      },
      contentStatus: 'planned',
      provenance: { source: 'human' },
      children: ['ch1'],
      wordCount: 0,
      createdAt: now,
      updatedAt: now,
    },
    ch1: {
      id: 'ch1',
      type: 'chapter',
      version: 0,
      title: 'Ch 1',
      synopsis: {
        synopsisTemplate: 'chapter-default',
        summary: '',
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: (overrides.certifiedChapterCount ?? 0) > 0 ? 'certified' : 'human_draft',
      },
      contentStatus: overrides.firstChapterStatus ?? 'planned',
      provenance: { source: 'human' },
      children: [],
      pipelineChapter: 1,
      wordCount: 0,
      createdAt: now,
      updatedAt: now,
    },
  }

  return {
    doc: {
      schemaVersion: 1,
      bookId: 'test-book',
      version: 0,
      rootId,
      nodes,
      plans: {},
      certifications: {},
      proposals: {},
      transactionJournals: {},
      proposalImpacts: {},
      codexLinks: {},
      synopsisTemplates: {},
      createdAt: now,
      updatedAt: now,
    },
    hasStoryFrame: overrides.hasStoryFrame ?? false,
  }
}

describe('deriveNodeVisualState', () => {
  it('returns planned for planned node with human_draft review', () => {
    const result = deriveNodeVisualState(makeNode())

    expect(result.contentVisual).toBe('planned')
    expect(result.reviewBadge).toBeNull()
  })

  it('returns planned for planned node with ai_draft review', () => {
    const result = deriveNodeVisualState(makeNode({ reviewState: 'ai_draft' }))

    expect(result.contentVisual).toBe('planned')
    expect(result.reviewBadge).toBeNull()
  })

  it('returns certifiedOutline for planned + certified', () => {
    const result = deriveNodeVisualState(makeNode({ reviewState: 'certified' }))

    expect(result.contentVisual).toBe('certifiedOutline')
    expect(result.reviewBadge).toBeNull()
  })

  it('returns written for drafted', () => {
    const result = deriveNodeVisualState(makeNode({ contentStatus: 'drafted' }))

    expect(result.contentVisual).toBe('written')
  })

  it('returns written for revised', () => {
    const result = deriveNodeVisualState(makeNode({ contentStatus: 'revised' }))

    expect(result.contentVisual).toBe('written')
  })

  it('returns written for completed', () => {
    const result = deriveNodeVisualState(makeNode({ contentStatus: 'completed' }))

    expect(result.contentVisual).toBe('written')
  })

  it('returns stale reviewBadge when reviewState is stale', () => {
    const result = deriveNodeVisualState(makeNode({ reviewState: 'stale' }))

    expect(result.reviewBadge).toBe('stale')
  })

  it('stale planned node returns planned contentVisual + stale badge', () => {
    const result = deriveNodeVisualState(makeNode({ reviewState: 'stale' }))

    expect(result.contentVisual).toBe('planned')
    expect(result.reviewBadge).toBe('stale')
  })

  it('stale written node returns written contentVisual + stale badge', () => {
    const result = deriveNodeVisualState(makeNode({ contentStatus: 'completed', reviewState: 'stale' }))

    expect(result.contentVisual).toBe('written')
    expect(result.reviewBadge).toBe('stale')
  })

  it('isPinned defaults to false', () => {
    const result = deriveNodeVisualState(makeNode())

    expect(result.isPinned).toBe(false)
  })

  it('isPinned is true when pinnedNodeId matches', () => {
    const node = makeNode()
    const result = deriveNodeVisualState(node, node.id)

    expect(result.isPinned).toBe(true)
  })
})

describe('deriveAdvisoryChips', () => {
  it('returns all incomplete for empty book', () => {
    const { doc } = makeDoc()
    const chips = deriveAdvisoryChips(doc, false)

    expect(chips.every((chip) => !chip.done)).toBe(true)
  })

  it('marks reference done when hasStoryFrame is true', () => {
    const { doc } = makeDoc({ hasStoryFrame: true })
    const chips = deriveAdvisoryChips(doc, true)

    expect(chips.find((chip) => chip.id === 'reference')?.done).toBe(true)
  })

  it('marks premise done when book root summary is non-empty', () => {
    const { doc } = makeDoc({ bookSummary: '  A story about costly promises.  ' })
    const chips = deriveAdvisoryChips(doc, false)

    expect(chips.find((chip) => chip.id === 'premise')?.done).toBe(true)
  })

  it('marks setting done when a volume has beats', () => {
    const { doc } = makeDoc({ volumeWithBeats: true })
    const chips = deriveAdvisoryChips(doc, false)

    expect(chips.find((chip) => chip.id === 'setting')?.done).toBe(true)
  })

  it('marks outline done when a chapter is certified', () => {
    const { doc } = makeDoc({ certifiedChapterCount: 1 })
    const chips = deriveAdvisoryChips(doc, false)

    expect(chips.find((chip) => chip.id === 'outline')?.done).toBe(true)
  })

  it('marks firstChapter done when first chapter is drafted', () => {
    const { doc } = makeDoc({ firstChapterStatus: 'drafted' })
    const chips = deriveAdvisoryChips(doc, false)

    expect(chips.find((chip) => chip.id === 'firstChapter')?.done).toBe(true)
  })

  it('marks all 5 chips done when all conditions are met', () => {
    const { doc } = makeDoc({
      hasStoryFrame: true,
      bookSummary: 'Story',
      volumeWithBeats: true,
      certifiedChapterCount: 1,
      firstChapterStatus: 'completed',
    })
    const chips = deriveAdvisoryChips(doc, true)

    expect(chips.every((chip) => chip.done)).toBe(true)
  })
})
