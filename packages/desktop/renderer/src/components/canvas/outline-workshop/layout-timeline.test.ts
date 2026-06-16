import { describe, expect, it } from 'vitest'
import { layoutTimeline } from './layout-timeline.js'
import type { TimelineChapterInput, TimelineInput, TimelineVolumeInput, ViewportConfig } from './layout-timeline.js'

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
