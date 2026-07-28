import { useEffect, useMemo, useState } from 'react'
import type { LiveRun } from '../../../../shared/ipc-contract'

export const LIVE_RUN_DONE_ACK_MS = 8_000
export const LIVE_RUN_FAILED_WINDOW_MS = 5 * 60_000
export const LIVE_RUN_STATUS_ROTATION_MS = 1_800

export type LiveRunNavStatusKey =
  | 'sync'
  | 'live'
  | 'pause'
  | 'failed'
  | 'done'
  | 'idle'

export interface LiveRunNavStatus {
  key: LiveRunNavStatusKey
  label: string
  count: number
}

export interface LiveRunNavStatusSummary {
  states: LiveRunNavStatus[]
  accessibleLabel: string
}

const status = (
  key: LiveRunNavStatusKey,
  label: string,
  count: number,
): LiveRunNavStatus => ({ key, label, count })

const isRecent = (run: LiveRun, now: number, windowMs: number): boolean =>
  run.endedAt === undefined || now - run.endedAt < windowMs

export function deriveLiveRunNavStatus(
  runs: readonly LiveRun[],
  loading: boolean,
  now = Date.now(),
): LiveRunNavStatusSummary {
  if (loading && runs.length === 0) {
    return {
      states: [status('sync', 'SYNC', 1)],
      accessibleLabel: '正在同步智能体状态',
    }
  }

  const running = runs.filter((run) => run.status === 'running').length
  const blocked = runs.filter((run) => run.status === 'blocked').length
  const failed = runs.filter(
    (run) => run.status === 'failed' && isRecent(run, now, LIVE_RUN_FAILED_WINDOW_MS),
  ).length
  const done = runs.filter(
    (run) =>
      run.status === 'done'
      && run.endedAt !== undefined
      && now - run.endedAt < LIVE_RUN_DONE_ACK_MS,
  ).length

  const activeStates: LiveRunNavStatus[] = []
  if (running > 0) activeStates.push(status('live', 'LIVE', running))
  if (blocked > 0) activeStates.push(status('pause', 'PAUSE', blocked))
  if (failed > 0) activeStates.push(status('failed', 'FAILED', failed))

  if (activeStates.length > 0) {
    const parts = [
      running > 0 ? `${running} 个运行中` : '',
      blocked > 0 ? `${blocked} 个暂停` : '',
      failed > 0 ? `${failed} 个最近失败` : '',
    ].filter(Boolean)
    return {
      states: activeStates,
      accessibleLabel: `智能体状态：${parts.join('，')}`,
    }
  }

  if (done > 0) {
    return {
      states: [status('done', 'DONE', done)],
      accessibleLabel: `智能体状态：${done} 个刚刚完成`,
    }
  }

  return {
    states: [status('idle', 'IDLE', 0)],
    accessibleLabel: '智能体状态：当前没有在飞任务',
  }
}

export interface LiveRunStatusBadgeProps {
  runs: readonly LiveRun[]
  loading: boolean
}

export function LiveRunStatusBadge({ runs, loading }: LiveRunStatusBadgeProps) {
  const [now, setNow] = useState(() => Date.now())
  const [cycleIndex, setCycleIndex] = useState(0)
  const [reduceMotion, setReduceMotion] = useState(
    () => typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )

  const summary = useMemo(
    () => deriveLiveRunNavStatus(runs, loading, now),
    [loading, now, runs],
  )
  const cycleKey = summary.states.map((item) => item.key).join(',')

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const handleChange = () => setReduceMotion(media.matches)
    handleChange()
    media.addEventListener?.('change', handleChange)
    return () => media.removeEventListener?.('change', handleChange)
  }, [])

  useEffect(() => {
    setCycleIndex(0)
  }, [cycleKey])

  useEffect(() => {
    if (summary.states.length <= 1 || reduceMotion) return
    const timer = window.setInterval(() => {
      setCycleIndex((index) => (index + 1) % summary.states.length)
    }, LIVE_RUN_STATUS_ROTATION_MS)
    return () => window.clearInterval(timer)
  }, [cycleKey, reduceMotion, summary.states.length])

  const visibleIndex = cycleIndex % summary.states.length
  const current = summary.states[visibleIndex]!
  const visible = reduceMotion && summary.states.length > 1
    ? { key: 'mixed', label: 'MIXED' }
    : current

  return (
    <span
      className={`settings-run-status settings-run-status--${visible.key}`}
      data-status={visible.key}
      data-status-cycle={cycleKey}
      aria-label={summary.accessibleLabel}
      title={summary.accessibleLabel}
    >
      <span className="settings-run-status-dot" aria-hidden="true" />
      <span
        key={`${visible.key}-${visibleIndex}`}
        className="settings-run-status-label"
        aria-hidden="true"
      >
        {visible.label}
      </span>
      {!reduceMotion && summary.states.length > 1 && (
        <span className="settings-run-status-step" aria-hidden="true">
          {visibleIndex + 1}/{summary.states.length}
        </span>
      )}
    </span>
  )
}
