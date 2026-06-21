import type { OutlineDocument, OutlineNode, ProposalImpact } from '@muses/writing-contracts'

export type ContentVisual = 'planned' | 'certifiedOutline' | 'written'
export type ReviewBadge = 'stale' | null

export interface NodeVisualState {
  readonly contentVisual: ContentVisual
  readonly reviewBadge: ReviewBadge
  readonly isPinned: boolean
  /**
   * Cascade-impact badge (guardrail #10): true when at least one
   * unacknowledged ProposalImpact targets this node. Distinct from
   * stale (gray) — cascade uses amber/warning styling. Derived from
   * doc.proposalImpacts, not from the node itself, so the caller must
   * pass the impacts record (or a pre-filtered list for this node).
   */
  readonly cascadeAffected: boolean
  readonly impactCount: number
}

export interface AdvisoryChip {
  readonly id: 'reference' | 'premise' | 'setting' | 'outline' | 'firstChapter'
  readonly label: string
  readonly done: boolean
}

// Overload kept for the existing single-arg call sites (TimelineView's
// card render passes just node + pinnedNodeId). Cascade fields default
// to off when impacts aren't supplied, so no caller is forced to thread
// the impacts record through every render path.
export function deriveNodeVisualState(
  node: OutlineNode,
  pinnedNodeId?: string | null,
): NodeVisualState
export function deriveNodeVisualState(
  node: OutlineNode,
  pinnedNodeId: string | null | undefined,
  impacts: ReadonlyArray<ProposalImpact>,
): NodeVisualState
export function deriveNodeVisualState(
  node: OutlineNode,
  pinnedNodeId?: string | null,
  impacts?: ReadonlyArray<ProposalImpact>,
): NodeVisualState {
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

  // Cascade impacts: count unacknowledged impacts (reviewedAt unset)
  // that target this node. Acknowledged impacts (reviewedAt present)
  // are cleared from the badge per tuna N1 (click acks all impacts for
  // that node — batch operation).
  const nodeImpacts = impacts?.filter(
    (imp) => imp.affectedNodeId === node.id && imp.reviewedAt == null,
  )
  const impactCount = nodeImpacts?.length ?? 0
  const cascadeAffected = impactCount > 0

  return { contentVisual, reviewBadge, isPinned, cascadeAffected, impactCount }
}

export function deriveAdvisoryChips(doc: OutlineDocument, hasStoryFrame: boolean): readonly AdvisoryChip[] {
  const root = doc.nodes[doc.rootId]
  let hasVolumeBeats = false
  let hasCertifiedChapter = false
  let firstChapter: OutlineNode | undefined

  for (const node of Object.values(doc.nodes)) {
    if (node.type === 'volume' && node.synopsis.beats.length > 0) {
      hasVolumeBeats = true
    }

    if (node.type === 'chapter') {
      if (node.synopsis.reviewState === 'certified') {
        hasCertifiedChapter = true
      }

      if (
        node.pipelineChapter !== undefined &&
        (firstChapter === undefined || node.pipelineChapter < (firstChapter.pipelineChapter ?? Number.POSITIVE_INFINITY))
      ) {
        firstChapter = node
      }
    }
  }

  const firstChapterDone =
    firstChapter?.contentStatus === 'drafted' ||
    firstChapter?.contentStatus === 'revised' ||
    firstChapter?.contentStatus === 'completed'

  return [
    { id: 'reference', label: '参考积累', done: hasStoryFrame },
    { id: 'premise', label: '故事前提', done: (root?.synopsis.summary.trim().length ?? 0) > 0 },
    { id: 'setting', label: '设定', done: hasVolumeBeats },
    { id: 'outline', label: '大纲', done: hasCertifiedChapter },
    { id: 'firstChapter', label: '第 1 章', done: firstChapterDone },
  ]
}
