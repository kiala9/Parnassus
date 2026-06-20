import { describe, expect, it } from 'vitest'
import { completeVolumeDividerXs, layoutTimeline, volumeTracerX } from './layout-timeline.js'
import type {
  TimelineChapterInput,
  TimelineInput,
  TimelineVolumeInput,
  TimelineVolumeLayout,
  ViewportConfig,
} from './layout-timeline.js'

const DEFAULT_VIEWPORT: ViewportConfig = {
  scrollX: 0,
  viewportWidth: 1200,
  cardWidth: 174,
  cardSpacing: 185,
  connectorLength: 30,
  cardHeight: 110,
  spineY: 256,
  startOffset: 150,
  buffer: 2,
}

function makeOrderedChapters(count: number): TimelineInput {
  const chapters: TimelineChapterInput[] = []
  const volumes: TimelineVolumeInput[] = []
  const chaptersPerVolume = 30
  let volumeIndex = 0

  for (let index = 0; index < count; index++) {
    if (index % chaptersPerVolume === 0) {
      volumes.push({ volumeId: `v${volumeIndex}`, startChapterIndex: index })
      volumeIndex += 1
    }

    chapters.push({
      nodeId: `ch${index}`,
      contentStatus: index < count / 2 ? 'completed' : 'planned',
      reviewState: index < count / 2 ? 'certified' : 'human_draft',
    })
  }

  return { chapters, volumes }
}

describe('layoutTimeline', () => {
  it('lays out 5 chapters with alternating rows', () => {
    const layout = layoutTimeline(makeOrderedChapters(5), DEFAULT_VIEWPORT)

    expect(layout.cards).toHaveLength(5)
    expect(layout.cards[0]?.row).toBe('below')
    expect(layout.cards[0]?.top).toBe(286)
    expect(layout.cards[1]?.row).toBe('above')
    expect(layout.cards[1]?.top).toBe(116)
    expect(layout.cards[2]?.row).toBe('below')
  })

  it('computes x positions from index times spacing plus offset', () => {
    const layout = layoutTimeline(makeOrderedChapters(3), DEFAULT_VIEWPORT)

    expect(layout.cards[0]?.x).toBe(150)
    expect(layout.cards[1]?.x).toBe(150 + 185)
    expect(layout.cards[2]?.x).toBe(150 + 185 * 2)
  })

  it('computes progressX from last non-planned chapter', () => {
    const layout = layoutTimeline(makeOrderedChapters(10), DEFAULT_VIEWPORT)

    expect(layout.progressX).toBe(150 + 185 * 4)
  })

  it('computes volume dividers and labels', () => {
    const layout = layoutTimeline(makeOrderedChapters(60), DEFAULT_VIEWPORT)

    expect(layout.volumes).toHaveLength(2)
    expect(layout.volumes[0]).toMatchObject({
      volumeId: 'v0',
      startX: 150,
      endX: 150 + 185 * 29,
      labelX: (150 + (150 + 185 * 29)) / 2,
      dividerX: ((150 + 185 * 29) + (150 + 185 * 30)) / 2,
    })
    expect(layout.volumes[1]).toMatchObject({
      volumeId: 'v1',
      startX: 150 + 185 * 30,
      endX: 150 + 185 * 59,
      labelX: ((150 + 185 * 30) + (150 + 185 * 59)) / 2,
      dividerX: layout.stageWidth,
    })
  })

  it('computes bounded visibleRange for 300 chapters while computing all card geometry', () => {
    const layout = layoutTimeline(makeOrderedChapters(300), DEFAULT_VIEWPORT)

    expect(layout.cards).toHaveLength(300)
    expect(layout.visibleRange.endIndex - layout.visibleRange.startIndex).toBeLessThan(20)
  })

  it('advances progressX for planned and certified chapters', () => {
    const input: TimelineInput = {
      chapters: [
        { nodeId: 'ch0', contentStatus: 'planned', reviewState: 'certified' },
        { nodeId: 'ch1', contentStatus: 'planned', reviewState: 'human_draft' },
      ],
      volumes: [{ volumeId: 'v0', startChapterIndex: 0 }],
    }

    const layout = layoutTimeline(input, DEFAULT_VIEWPORT)

    expect(layout.progressX).toBe(150)
  })

  it('shifts visibleRange when scrolled', () => {
    const layout = layoutTimeline(makeOrderedChapters(300), { ...DEFAULT_VIEWPORT, scrollX: 5000 })

    expect(layout.visibleRange.startIndex).toBeGreaterThan(0)
  })

  it('bounds visibleRange to chapter indexes when scrolled beyond the stage', () => {
    const layout = layoutTimeline(makeOrderedChapters(300), { ...DEFAULT_VIEWPORT, scrollX: 100_000 })

    expect(layout.visibleRange).toEqual({ startIndex: 300, endIndex: 300 })
  })

  it('computes stageWidth from chapter count', () => {
    const layout = layoutTimeline(makeOrderedChapters(100), DEFAULT_VIEWPORT)

    expect(layout.stageWidth).toBeGreaterThan(100 * 185)
  })

  it('places addButton after last chapter', () => {
    const layout = layoutTimeline(makeOrderedChapters(5), DEFAULT_VIEWPORT)

    expect(layout.addButtonX).toBeGreaterThan(layout.cards[4]?.x ?? Number.POSITIVE_INFINITY)
  })

  it('handles empty books', () => {
    const layout = layoutTimeline({ chapters: [], volumes: [] }, DEFAULT_VIEWPORT)

    expect(layout.cards).toHaveLength(0)
    expect(layout.volumes).toHaveLength(0)
    expect(layout.addButtonX).toBe(150)
    expect(layout.progressX).toBe(150)
    expect(layout.visibleRange).toEqual({ startIndex: 0, endIndex: 0 })
  })

  it('keeps 300-chapter visible windows bounded across scroll positions', () => {
    const input = makeOrderedChapters(300)

    const layouts = [
      layoutTimeline(input, DEFAULT_VIEWPORT),
      layoutTimeline(input, { ...DEFAULT_VIEWPORT, scrollX: 5000 }),
      layoutTimeline(input, { ...DEFAULT_VIEWPORT, scrollX: 25_000 }),
    ]

    for (const layout of layouts) {
      expect(layout.cards).toHaveLength(300)
      expect(layout.visibleRange.startIndex).toBeGreaterThanOrEqual(0)
      expect(layout.visibleRange.endIndex).toBeLessThanOrEqual(300)
      expect(layout.visibleRange.endIndex).toBeGreaterThanOrEqual(layout.visibleRange.startIndex)
      expect(layout.visibleRange.endIndex - layout.visibleRange.startIndex).toBeLessThan(20)
    }
  })
})

describe('volumeTracerX', () => {
  // Volume spans [startX=1000, boundaryX=4000], labelWidth=220, pad=16.
  // half = 110 → lo = 1110, hi = 3890.
  const startX = 1000
  const boundaryX = 4000
  const labelWidth = 220
  const pad = 16
  const half = labelWidth / 2

  it('is not visible when the volume is entirely to the right of the viewport', () => {
    // viewport [0, 1200]; startX=1000 is inside but boundaryX=4000 is well past.
    // Use a startX past viewport right edge to test "entirely right" case.
    const tracer = volumeTracerX(0, 800, 1000, 4000, labelWidth, pad)
    expect(tracer.visible).toBe(false)
  })

  it('is not visible when the volume is entirely to the left of the viewport', () => {
    // viewport right edge = 4200; boundaryX=4000 < 4200 → volume scrolled past.
    const tracer = volumeTracerX(4200, 1200, 1000, 4000, labelWidth, pad)
    expect(tracer.visible).toBe(false)
  })

  it('follows the viewport left edge plus pad when scrolled mid-volume', () => {
    // scrollX=2000, viewportWidth=1200 → viewport [2000, 3200], inside volume.
    const tracer = volumeTracerX(2000, 1200, 1000, 4000, labelWidth, pad)
    expect(tracer.visible).toBe(true)
    expect(tracer.x).toBe(2000 + pad + half)
  })

  it('clamps to boundaryX - half near the volume tail (does not cross divider)', () => {
    // scrollX=3900 → desired = 3900+16+110 = 4026 > hi=3890 → clamp to 3890.
    const tracer = volumeTracerX(3900, 1200, 1000, 4000, labelWidth, pad)
    expect(tracer.visible).toBe(true)
    expect(tracer.x).toBe(boundaryX - half)
  })

  it('clamps to startX + half when scrollX is still left of volume start', () => {
    // scrollX=500, viewportWidth=1200 → viewport [500, 1700], volume enters from right.
    // desired = 500+16+110 = 626 < lo=1110 → clamp to 1110.
    const tracer = volumeTracerX(500, 1200, 1000, 4000, labelWidth, pad)
    expect(tracer.visible).toBe(true)
    expect(tracer.x).toBe(startX + half)
  })

  it('degrades to volume midpoint for an extremely narrow volume (no reverse clamp)', () => {
    // volume [1000, 1080] width=80 < labelWidth=220 → lo=1110 > hi=970 → midpoint.
    const tracer = volumeTracerX(0, 1200, 1000, 1080, labelWidth, pad)
    expect(tracer.visible).toBe(true)
    expect(tracer.x).toBe((1000 + 1080) / 2)
  })
})

describe('layoutTimeline — expansion passthrough', () => {
  it('passes expansion through to TimelineVolumeLayout when present', () => {
    const input: TimelineInput = {
      chapters: [
        { nodeId: 'ch0', contentStatus: 'planned', reviewState: 'human_draft' },
        { nodeId: 'ch1', contentStatus: 'planned', reviewState: 'human_draft' },
      ],
      volumes: [
        { volumeId: 'v0', startChapterIndex: 0, expansion: 'complete' },
        { volumeId: 'v1', startChapterIndex: 1, expansion: 'expanding' },
      ],
    }
    const layout = layoutTimeline(input, DEFAULT_VIEWPORT)
    expect(layout.volumes[0]?.expansion).toBe('complete')
    expect(layout.volumes[1]?.expansion).toBe('expanding')
  })

  it('omits expansion from TimelineVolumeLayout when not provided', () => {
    const input: TimelineInput = {
      chapters: [{ nodeId: 'ch0', contentStatus: 'planned', reviewState: 'human_draft' }],
      volumes: [{ volumeId: 'v0', startChapterIndex: 0 }],
    }
    const layout = layoutTimeline(input, DEFAULT_VIEWPORT)
    expect(layout.volumes[0]?.expansion).toBeUndefined()
  })
})

describe('completeVolumeDividerXs', () => {
  // Helper: build a minimal volume layout without going through layoutTimeline
  // so the divider math under test is isolated.
  function vol(
    id: string,
    startX: number,
    endX: number,
    dividerX: number,
    expansion: 'complete' | 'expanding' | undefined,
  ): TimelineVolumeLayout {
    return {
      volumeId: id,
      startX,
      endX,
      labelX: (startX + endX) / 2,
      dividerX,
      ...(expansion ? { expansion } : {}),
    }
  }

  it('draws dividerX for a non-final complete volume; skips expanding ones', () => {
    const volumes: readonly TimelineVolumeLayout[] = [
      vol('v0', 100, 200, 210, 'complete'),
      vol('v1', 210, 400, 410, 'expanding'),
    ]
    // cardSpacing=10 → only v0 (complete, non-last) yields its dividerX=210.
    expect(completeVolumeDividerXs(volumes, 10)).toEqual([210])
  })

  it('draws endX + cardSpacing/2 for a complete last volume (closing rest line, not stageWidth)', () => {
    const volumes: readonly TimelineVolumeLayout[] = [
      vol('v0', 100, 200, 210, 'expanding'),
      vol('v1', 210, 400, 410, 'complete'),
    ]
    // cardSpacing=10 → v1 is last+complete → endX(400) + 10/2 = 405 (not dividerX=410).
    expect(completeVolumeDividerXs(volumes, 10)).toEqual([405])
  })

  it('returns [] when all volumes are expanding or unset (open, no dividers)', () => {
    const volumes: readonly TimelineVolumeLayout[] = [
      vol('v0', 100, 200, 210, 'expanding'),
      vol('v1', 210, 400, 410, undefined),
    ]
    expect(completeVolumeDividerXs(volumes, 10)).toEqual([])
  })
})
