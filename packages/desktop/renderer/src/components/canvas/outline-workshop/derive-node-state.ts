import type { OutlineNode } from '@muses/writing-contracts'

export type ContentVisual = 'planned' | 'certifiedOutline' | 'written'
export type ReviewBadge = 'stale' | null

export interface NodeVisualState {
  readonly contentVisual: ContentVisual
  readonly reviewBadge: ReviewBadge
  readonly isPinned: boolean
}

export function deriveNodeVisualState(node: OutlineNode, pinnedNodeId?: string | null): NodeVisualState {
  const { contentStatus } = node
  const { reviewState } = node.synopsis

  let contentVisual: ContentVisual
  if (contentStatus === 'drafted' || contentStatus === 'revised' || contentStatus === 'completed') {
    contentVisual = 'written'
  } else if (contentStatus === 'planned' && reviewState === 'certified') {
    contentVisual = 'certifiedOutline'
  } else {
    contentVisual = 'planned'
  }

  const reviewBadge: ReviewBadge = reviewState === 'stale' ? 'stale' : null
  const isPinned = pinnedNodeId != null && node.id === pinnedNodeId

  return { contentVisual, reviewBadge, isPinned }
}
