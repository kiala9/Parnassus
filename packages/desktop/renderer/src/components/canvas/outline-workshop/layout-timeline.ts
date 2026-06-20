import type { ContentStatus, ReviewState, VolumeExpansion } from '@muses/writing-contracts'

export interface ViewportConfig {
  readonly scrollX: number
  readonly viewportWidth: number
  readonly cardWidth: number
  readonly cardSpacing: number
  readonly connectorLength: number
  readonly cardHeight: number
  readonly spineY: number
  readonly startOffset: number
  readonly buffer: number
}

export interface TimelineChapterInput {
  readonly nodeId: string
  readonly contentStatus: ContentStatus
  readonly reviewState: ReviewState
}

export interface TimelineVolumeInput {
  readonly volumeId: string
  readonly startChapterIndex: number
  readonly expansion?: VolumeExpansion
}

export interface TimelineInput {
  readonly chapters: readonly TimelineChapterInput[]
  readonly volumes: readonly TimelineVolumeInput[]
}

export interface TimelineCardLayout {
  readonly nodeId: string
  readonly x: number
  readonly row: 'above' | 'below'
  readonly volumeIndex: number
  readonly top: number
}

export interface TimelineVolumeLayout {
  readonly volumeId: string
  readonly startX: number
  readonly endX: number
  readonly labelX: number
  readonly dividerX: number
  readonly expansion?: VolumeExpansion
}

export interface TimelineLayout {
  readonly cards: readonly TimelineCardLayout[]
  readonly volumes: readonly TimelineVolumeLayout[]
  readonly progressX: number
  readonly spineStartX: number
  readonly spineEndX: number
  readonly addButtonX: number
  readonly stageWidth: number
  readonly visibleRange: { readonly startIndex: number; readonly endIndex: number }
}

const WRITTEN_STATUSES = new Set<ContentStatus>(['drafted', 'revised', 'completed'])

function clampIndex(index: number, max: number): number {
  return Math.min(max, Math.max(0, index))
}

export function layoutTimeline(input: TimelineInput, viewport: ViewportConfig): TimelineLayout {
  const { chapters, volumes } = input
  const {
    buffer,
    cardHeight,
    cardSpacing,
    cardWidth,
    connectorLength,
    scrollX,
    spineY,
    startOffset,
    viewportWidth,
  } = viewport

  if (chapters.length === 0) {
    return {
      cards: [],
      volumes: [],
      progressX: startOffset,
      spineStartX: startOffset,
      spineEndX: startOffset,
      addButtonX: startOffset,
      stageWidth: startOffset * 2,
      visibleRange: { startIndex: 0, endIndex: 0 },
    }
  }

  const cards: TimelineCardLayout[] = []
  let currentVolumeIndex = 0
  let lastProgressIndex = -1

  for (let index = 0; index < chapters.length; index++) {
    const chapter = chapters[index]
    if (chapter === undefined) {
      continue
    }

    while (currentVolumeIndex + 1 < volumes.length) {
      const nextVolume = volumes[currentVolumeIndex + 1]
      if (nextVolume === undefined || index < nextVolume.startChapterIndex) {
        break
      }
      currentVolumeIndex += 1
    }

    const x = startOffset + index * cardSpacing
    const row: TimelineCardLayout['row'] = index % 2 === 0 ? 'below' : 'above'
    const top = row === 'above' ? spineY - connectorLength - cardHeight : spineY + connectorLength

    cards.push({
      nodeId: chapter.nodeId,
      x,
      row,
      volumeIndex: currentVolumeIndex,
      top,
    })

    if (WRITTEN_STATUSES.has(chapter.contentStatus) || chapter.reviewState === 'certified') {
      lastProgressIndex = index
    }
  }

  const progressX = lastProgressIndex >= 0 ? startOffset + lastProgressIndex * cardSpacing : startOffset
  const addButtonX = startOffset + chapters.length * cardSpacing
  const stageWidth = addButtonX + startOffset

  const volumeLayouts: TimelineVolumeLayout[] = []
  for (let index = 0; index < volumes.length; index++) {
    const volume = volumes[index]
    if (volume === undefined) {
      continue
    }

    const nextVolumeStart = volumes[index + 1]?.startChapterIndex ?? chapters.length
    const startX = startOffset + volume.startChapterIndex * cardSpacing
    const endX = startOffset + (nextVolumeStart - 1) * cardSpacing
    const labelX = (startX + endX) / 2
    const dividerX = index < volumes.length - 1 ? (endX + startOffset + nextVolumeStart * cardSpacing) / 2 : stageWidth

    volumeLayouts.push({
      volumeId: volume.volumeId,
      startX,
      endX,
      labelX,
      dividerX,
      ...(volume.expansion ? { expansion: volume.expansion } : {}),
    })
  }

  const visibleLeft = scrollX
  const visibleRight = scrollX + viewportWidth
  const unclampedStartIndex = Math.floor((visibleLeft - startOffset - cardWidth) / cardSpacing) - buffer
  const unclampedEndIndex = Math.ceil((visibleRight - startOffset) / cardSpacing) + buffer + 1
  const startIndex = clampIndex(unclampedStartIndex, chapters.length)
  const endIndex = clampIndex(Math.max(unclampedEndIndex, startIndex), chapters.length)

  return {
    cards,
    volumes: volumeLayouts,
    progressX,
    spineStartX: startOffset,
    spineEndX: addButtonX,
    addButtonX,
    stageWidth,
    visibleRange: { startIndex, endIndex },
  }
}

export interface VolumeTracer {
  readonly visible: boolean
  readonly x: number
}

// Volume-header tracer: keep the label glued to the viewport's left edge
// (plus pad) as the author scrolls horizontally, but clamp within the
// volume's own scope [startX, boundaryX] so it never drifts into a
// neighbor volume or crosses the divider. Returns the label's center x
// (VolumeHeader internally positions by left = x - width/2). When the
// viewport no longer overlaps the volume, visible=false and the caller
// should skip rendering. Narrow volumes where lo > hi (label wider than
// the volume) collapse to the volume midpoint to avoid a reversed clamp.
export function volumeTracerX(
  scrollX: number,
  viewportWidth: number,
  startX: number,
  boundaryX: number,
  labelWidth: number,
  pad: number,
): VolumeTracer {
  const half = labelWidth / 2
  const visible = boundaryX > scrollX && startX < scrollX + viewportWidth
  const lo = startX + half
  const hi = boundaryX - half
  if (hi <= lo) {
    return { visible, x: (startX + boundaryX) / 2 }
  }
  const desired = scrollX + pad + half
  const x = Math.max(lo, Math.min(desired, hi))
  return { visible, x }
}

// Rest line (休止符) placement for volume dividers. Only volumes whose
// expansion is 'complete' get a divider; expanding / unset volumes are
// left open. For a complete non-final volume the divider sits at its
// dividerX (the midpoint between this volume's last chapter and the
// next volume's first). For a complete *final* volume the divider is a
// closing rest line at endX + cardSpacing/2 — past the last chapter,
// not at stageWidth — so the rest doesn't stretch to the far right of
// the stage. Returns the list of x coordinates the caller should draw.
export function completeVolumeDividerXs(
  volumes: readonly TimelineVolumeLayout[],
  cardSpacing: number,
): number[] {
  const out: number[] = []
  volumes.forEach((v, i) => {
    if (v.expansion !== 'complete') return
    out.push(i < volumes.length - 1 ? v.dividerX : v.endX + cardSpacing / 2)
  })
  return out
}
