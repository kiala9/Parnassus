import { useEffect, useRef, useState } from 'react'

export interface AnimatedRhythmSparklineProps {
  progress: number  // 0..1, position of the dot along the curve (clamped)
}

const W = 320          // svg viewBox width
const H = 60           // svg viewBox height
const SAMPLES = 64     // path sample count
const BASELINE = H / 2

function clamp01(x: number): number {
  if (x < 0) return 0
  if (x > 1) return 1
  return x
}

function curveY(x01: number, t: number): number {
  // Sum of two incommensurate-frequency sins → quasi-non-periodic shape
  const a = 14 * Math.sin(x01 * Math.PI * 2.7 + t * 0.0009)
  const b = 8 * Math.sin(x01 * Math.PI * 4.3 + t * 0.0013 + 1.2)
  return BASELINE - (a + b)
}

function buildPath(t: number): string {
  let d = ''
  for (let i = 0; i <= SAMPLES; i += 1) {
    const x01 = i / SAMPLES
    const x = x01 * W
    const y = curveY(x01, t)
    d += i === 0 ? `M${x.toFixed(2)},${y.toFixed(2)}` : ` L${x.toFixed(2)},${y.toFixed(2)}`
  }
  return d
}

export function AnimatedRhythmSparkline({ progress }: AnimatedRhythmSparklineProps) {
  const [pathD, setPathD] = useState<string>(() => buildPath(0))
  const [dotY, setDotY] = useState<number>(() => curveY(clamp01(progress), 0))
  const rafRef = useRef<number | null>(null)
  const startRef = useRef<number>(Date.now())
  const progressRef = useRef<number>(clamp01(progress))

  // Keep ref synced so the RAF callback always reads the latest progress
  useEffect(() => {
    progressRef.current = clamp01(progress)
  }, [progress])

  useEffect(() => {
    const tick = () => {
      const t = Date.now() - startRef.current
      setPathD(buildPath(t))
      setDotY(curveY(progressRef.current, t))
      rafRef.current = window.requestAnimationFrame(tick)
    }
    rafRef.current = window.requestAnimationFrame(tick)
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const dotX = clamp01(progress) * W

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="ars-svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ars-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path className="ars-fill" d={`${pathD} L${W},${H} L0,${H} Z`} fill="url(#ars-fill)" />
      <path
        className="ars-stroke"
        d={pathD}
        stroke="var(--brand)"
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
      />
      <circle className="ars-dot-halo" cx={dotX} cy={dotY} r={6} fill="var(--brand)" opacity={0.22} />
      <circle className="ars-dot" cx={dotX} cy={dotY} r={3} fill="var(--brand)" />
    </svg>
  )
}
