import { describe, expect, it } from 'vitest'
import { deriveNodeVisualState } from './derive-node-state.js'
import type { OutlineNode } from '@muses/writing-contracts'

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
