import { useMemo } from 'react'
import type { ActiveRunKind } from '../../../../shared/ipc-contract'

export interface StageArcChartProps {
  kind: ActiveRunKind
  /** 0-indexed within the kind's phase list. Clamp to [0, totalPhases-1]. */
  currentPhaseIndex: number
  totalPhases: number
}

const SEGMENT_LABELS: Record<ActiveRunKind, string[]> = {
  chapter: ['开场', '转折', '收尾'],
  'bookbible-bootstrap': ['起草', '审核'],
  'bookbible-retry': ['起草', '审核'],
  'bookbible-reaudit': ['审核'],
  'bookbible-revise': ['修订'],
}

// SVG viewbox dimensions
const VB_WIDTH = 320
const VB_HEIGHT = 100
const PADDING_X = 16
const PADDING_TOP = 12
const PADDING_BOTTOM = 28  // room for X labels

/** Smooth decorative bell curve via single quadratic bezier. Peak in middle. */
function bellPathFor(): string {
  const x0 = PADDING_X
  const x1 = VB_WIDTH - PADDING_X
  const yBase = VB_HEIGHT - PADDING_BOTTOM
  const yPeak = PADDING_TOP
  const xMid = (x0 + x1) / 2
  // M start  Q control-mid-top end
  return `M ${x0} ${yBase} Q ${xMid} ${yPeak - 30} ${x1} ${yBase}`
}

/** Approximate the curve's Y at a given X using the same quadratic. */
function curveYAt(t: number): number {
  // t in [0, 1]; quadratic bezier with control y = yPeak - 30
  const yBase = VB_HEIGHT - PADDING_BOTTOM
  const yPeak = PADDING_TOP
  const yCtrl = yPeak - 30
  return (1 - t) * (1 - t) * yBase + 2 * (1 - t) * t * yCtrl + t * t * yBase
}

export function StageArcChart({ kind, currentPhaseIndex, totalPhases }: StageArcChartProps) {
  const labels = SEGMENT_LABELS[kind]
  const safeTotal = Math.max(totalPhases, 1)
  const safeIdx = Math.max(0, Math.min(currentPhaseIndex, safeTotal - 1))
  const t = safeTotal === 1 ? 0.5 : safeIdx / (safeTotal - 1)
  const dotX = useMemo(() => PADDING_X + t * (VB_WIDTH - 2 * PADDING_X), [t])
  const dotY = useMemo(() => curveYAt(t), [t])
  const path = useMemo(bellPathFor, [])

  return (
    <svg
      className="stage-arc-chart"
      viewBox={`0 0 ${VB_WIDTH} ${VB_HEIGHT}`}
      preserveAspectRatio="none"
      aria-label="阶段进度曲线"
      role="img"
    >
      {/* Fill below curve */}
      <path
        d={`${path} L ${VB_WIDTH - PADDING_X} ${VB_HEIGHT - PADDING_BOTTOM} L ${PADDING_X} ${VB_HEIGHT - PADDING_BOTTOM} Z`}
        fill="var(--brand)"
        fillOpacity={0.12}
      />
      {/* Curve */}
      <path
        d={path}
        fill="none"
        stroke="var(--brand-hover)"
        strokeWidth={1.5}
      />
      {/* Dot */}
      <circle
        cx={dotX}
        cy={dotY}
        r={6}
        fill="var(--brand)"
        className="stage-arc-dot"
      />
      {/* X labels */}
      {labels.map((label, i) => {
        const x = PADDING_X + (labels.length === 1 ? 0.5 : i / (labels.length - 1)) * (VB_WIDTH - 2 * PADDING_X)
        const anchor = labels.length === 1 ? 'middle' : i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'
        return (
          <text
            key={label}
            x={x}
            y={VB_HEIGHT - 8}
            textAnchor={anchor}
            fontSize={11}
            fill="var(--text-3)"
            className="stage-arc-label"
          >
            {label}
          </text>
        )
      })}
    </svg>
  )
}
