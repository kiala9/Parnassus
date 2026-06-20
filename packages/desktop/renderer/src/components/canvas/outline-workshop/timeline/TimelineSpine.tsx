import { memo, useMemo } from 'react'
import { completeVolumeDividerXs } from '../layout-timeline.js'
import type { TimelineLayout, TimelineCardLayout, ViewportConfig } from '../layout-timeline.js'

interface TimelineSpineProps {
  readonly layout: TimelineLayout
  readonly viewport: ViewportConfig
  readonly visibleCards: readonly TimelineCardLayout[]
}

export const TimelineSpine = memo(function TimelineSpine({
  layout,
  viewport,
  visibleCards,
}: TimelineSpineProps) {
  const { spineStartX, spineEndX, progressX, volumes } = layout
  const { spineY, cardHeight, scrollX, viewportWidth, cardSpacing, buffer } = viewport
  const svgHeight = spineY * 2

  // Viewport clip: the SVG only spans the visible scroll window plus a
  // small buffer. viewBox keeps child coordinates in absolute stage
  // space so connectors / cards align without offset math. Without this,
  // a 300-chapter book would render a stageWidth-wide SVG element even
  // though only ~10 cards are on screen (guardrail #8).
  const clipBuffer = cardSpacing * buffer
  const clipMin = Math.max(0, scrollX - clipBuffer)
  const clipMax = scrollX + viewportWidth + clipBuffer
  const clipWidth = Math.max(1, clipMax - clipMin)

  // Cull spine segments to viewport range. Single <line> elements are
  // cheap, but trimming x bounds also lets us short-circuit the future
  // segment when the progress cursor is already past the visible area.
  const doneEnd = Math.min(progressX, clipMax)
  const doneStart = Math.max(spineStartX, clipMin)
  const renderDoneSpine = doneEnd > doneStart
  const futureStart = Math.max(progressX, clipMin)
  const futureEnd = Math.min(spineEndX, clipMax)
  const renderFutureSpine = futureEnd > futureStart

  // Cull dividers to viewport range. Dividers are rest lines (休止符):
  // only volumes whose expansion is 'complete' get one. A complete
  // non-final volume's divider sits at its dividerX; a complete final
  // volume's closing rest line sits at endX + cardSpacing/2. Without
  // viewport culling a 50-volume book would emit up to 50 <line>s.
  const dividerXs = useMemo(
    () =>
      completeVolumeDividerXs(volumes, cardSpacing).filter(
        (x) => x >= clipMin && x <= clipMax,
      ),
    [volumes, cardSpacing, clipMin, clipMax],
  )

  const showProgressCursor = progressX >= clipMin && progressX <= clipMax

  return (
    <svg
      className="ow-tl-spine-svg"
      width={clipWidth}
      height={svgHeight}
      viewBox={`${clipMin} 0 ${clipWidth} ${svgHeight}`}
      style={{ position: 'absolute', top: 0, left: clipMin, pointerEvents: 'none' }}
      aria-hidden="true"
    >
      {renderDoneSpine && (
        <line
          x1={doneStart} y1={spineY}
          x2={doneEnd} y2={spineY}
          className="ow-tl-spine-done"
        />
      )}
      {renderFutureSpine && (
        <line
          x1={futureStart} y1={spineY}
          x2={futureEnd} y2={spineY}
          className="ow-tl-spine-future"
        />
      )}

      {visibleCards.map((card) => {
        const isReached = card.x <= progressX
        const y1 = card.row === 'above' ? card.top + cardHeight : spineY
        const y2 = card.row === 'above' ? spineY : card.top
        return (
          <line
            key={`conn-${card.nodeId}`}
            x1={card.x} y1={y1}
            x2={card.x} y2={y2}
            className={isReached ? 'ow-tl-connector-done' : 'ow-tl-connector-future'}
          />
        )
      })}

      {dividerXs.map((x) => (
        <line
          key={`div-${x}`}
          x1={x} y1={36}
          x2={x} y2={svgHeight - 100}
          className="ow-tl-divider"
        />
      ))}

      {showProgressCursor && (
        <>
          <circle cx={progressX} cy={spineY} r={9} className="ow-tl-progress-ring" />
          <circle cx={progressX} cy={spineY} r={4.5} className="ow-tl-progress-dot" />
        </>
      )}
    </svg>
  )
})
