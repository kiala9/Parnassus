import { memo } from 'react'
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
  const { spineY, cardHeight } = viewport
  const svgWidth = layout.stageWidth
  const svgHeight = spineY * 2

  return (
    <svg
      className="ow-tl-spine-svg"
      width={svgWidth}
      height={svgHeight}
      viewBox={`0 0 ${svgWidth} ${svgHeight}`}
      style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none' }}
      aria-hidden="true"
    >
      <line
        x1={spineStartX} y1={spineY}
        x2={progressX} y2={spineY}
        className="ow-tl-spine-done"
      />
      <line
        x1={progressX} y1={spineY}
        x2={spineEndX} y2={spineY}
        className="ow-tl-spine-future"
      />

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

      {volumes.slice(0, -1).map((vol) => (
        <line
          key={`div-${vol.volumeId}`}
          x1={vol.dividerX} y1={36}
          x2={vol.dividerX} y2={spineY * 2 - 100}
          className="ow-tl-divider"
        />
      ))}

      <circle cx={progressX} cy={spineY} r={9} className="ow-tl-progress-ring" />
      <circle cx={progressX} cy={spineY} r={4.5} className="ow-tl-progress-dot" />
    </svg>
  )
})
