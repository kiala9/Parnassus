import { useEffect, useRef, useState } from 'react'

/** Thinking deltas stopped for this long → the model is between thinking
 *  and (non-streamed) output: show 等待输出…. Purely presentational. */
const IDLE_MS = 2500

/**
 * 思考中 → 等待输出… → 已完成 indicator for plan/review stage blocks.
 *
 * The reducer is pure (no clocks), so recency is tracked here: every change
 * of `activitySignal` (accumulated thinking tokens / text length) stamps a
 * local timestamp; a 1s tick re-evaluates idleness while running live.
 */
export function StageStatusBadge({
  running,
  live,
  activitySignal,
}: {
  running: boolean
  live: boolean
  activitySignal: number
}) {
  const lastChangeRef = useRef(Date.now())
  const prevSignalRef = useRef(activitySignal)
  const [, forceTick] = useState(0)
  if (prevSignalRef.current !== activitySignal) {
    prevSignalRef.current = activitySignal
    lastChangeRef.current = Date.now()
  }
  useEffect(() => {
    if (!running || !live) return
    const handle = window.setInterval(() => forceTick((n) => n + 1), 1000)
    return () => window.clearInterval(handle)
  }, [running, live])

  if (!running) {
    return <span className="card-badge card-badge--success">已完成</span>
  }
  if (live && Date.now() - lastChangeRef.current > IDLE_MS) {
    return <span className="card-badge card-badge--warn">等待输出…</span>
  }
  return <span className="card-badge card-badge--info">思考中</span>
}
