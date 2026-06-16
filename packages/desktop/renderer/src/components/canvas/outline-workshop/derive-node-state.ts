import type { OutlineDocument, OutlineNode } from '@muses/writing-contracts'

export type ContentVisual = 'planned' | 'certifiedOutline' | 'written'
export type ReviewBadge = 'stale' | null

export interface NodeVisualState {
  readonly contentVisual: ContentVisual
  readonly reviewBadge: ReviewBadge
  readonly isPinned: boolean
}

export interface AdvisoryChip {
  readonly id: 'reference' | 'premise' | 'setting' | 'outline' | 'firstChapter'
  readonly label: string
  readonly done: boolean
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
