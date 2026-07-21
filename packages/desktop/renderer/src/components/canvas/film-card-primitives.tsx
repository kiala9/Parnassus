/**
 * Shared film-card primitives extracted from PlannerFilmCard for Oracle + Planner.
 */
import type { ReactNode } from 'react'
import type { ToolCallChecklistItem } from '../../../../shared/session'

export function FilmGlyphTick() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

export function FilmGlyphCross() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export function FilmGlyphChevron() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

export function FilmGlyphGrid() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 4v16M17 4v16M3 9h4M3 14h4M17 9h4M17 14h4" />
    </svg>
  )
}

export function FilmFrameLines() {
  return (
    <div className="pf-lines" aria-hidden="true">
      <i /><i /><i /><i /><i />
    </div>
  )
}

export function FilmFrame({
  item,
  queueNo,
  pendingCaption = '待处理',
  doingCaption = '进行中…',
  openLabel = '查看',
  onOpen,
}: {
  item: ToolCallChecklistItem
  queueNo: number | null
  pendingCaption?: string
  doingCaption?: string
  openLabel?: string
  onOpen?: (item: ToolCallChecklistItem) => void
}) {
  const openable = item.state === 'done' && !!item.runId && !!onOpen
  const caption =
    item.detail ?? (item.state === 'doing' ? doingCaption : item.state === 'pending' ? pendingCaption : '')
  return (
    <div className={`pf-frame ${item.state}`}>
      {item.state === 'done' && <span className="pf-tick"><FilmGlyphTick /></span>}
      {item.state === 'failed' && <span className="pf-xmk"><FilmGlyphCross /></span>}
      {item.state === 'pending' && queueNo !== null && <span className="pf-qn">#{queueNo}</span>}
      {item.state === 'doing' && <span className="pf-spin" aria-hidden="true" />}
      <span className="pf-no">{item.label}</span>
      <FilmFrameLines />
      <span className="pf-goal">{caption}</span>
      {openable && (
        <button type="button" className="pf-open" onClick={() => onOpen?.(item)}>
          {openLabel} <FilmGlyphChevron />
        </button>
      )}
    </div>
  )
}

export function Filmstrip({
  items,
  pendingCaption,
  doingCaption,
  openLabel,
  onOpen,
}: {
  items: ToolCallChecklistItem[]
  pendingCaption?: string
  doingCaption?: string
  openLabel?: string
  onOpen?: (item: ToolCallChecklistItem) => void
}) {
  let queue = 0
  return (
    <div className="pf-strip">
      <div className="pf-perf" aria-hidden="true" />
      <div className="pf-cells">
        {items.map((item, i) => (
          <FilmFrame
            key={i}
            item={item}
            queueNo={item.state === 'pending' ? ++queue : null}
            {...(pendingCaption !== undefined ? { pendingCaption } : {})}
            {...(doingCaption !== undefined ? { doingCaption } : {})}
            {...(openLabel !== undefined ? { openLabel } : {})}
            {...(onOpen ? { onOpen } : {})}
          />
        ))}
      </div>
      <div className="pf-perf" aria-hidden="true" />
    </div>
  )
}

export function FilmLiveHeader({
  agent,
  task,
  done,
  total,
}: {
  agent: string
  task: string
  done: number
  total: number
}) {
  return (
    <div className="pf-hd">
      <span className="pf-live">
        <span className="pf-pulse" aria-hidden="true" />
        {agent}
      </span>
      <span className="pf-task">{task}</span>
      <span className="pf-prog">
        <span className="pf-cnt">
          <b>{done}</b>
          <span className="pf-cnt-total"> / {total}</span>
        </span>
        <span className="pf-track" aria-hidden="true">
          <span
            className="pf-fill"
            style={{ width: total > 0 ? `${(done / total) * 100}%` : '0%' }}
          />
        </span>
      </span>
    </div>
  )
}

export function FilmArchiveShell({
  title,
  subtitle,
  badge,
  badgeClassName,
  summary,
  actions,
  expandedBody,
}: {
  title: string
  subtitle?: string
  badge: string
  badgeClassName: 'card-badge--neutral' | 'card-badge--warn'
  summary: string
  actions: ReactNode
  expandedBody?: ReactNode
}) {
  return (
    <div className="pf-archive" data-state="done">
      <div className="pf-archive-row">
        <span className="pf-archive-ic" aria-hidden="true"><FilmGlyphGrid /></span>
        <span className="pf-archive-title">
          {title}
          {subtitle ? <small>{subtitle}</small> : null}
        </span>
        <span className={`card-badge ${badgeClassName}`}>
          {badge}
        </span>
      </div>
      <div className="pf-archive-sum">{summary}</div>
      <div className="pf-archive-acts">{actions}</div>
      {expandedBody}
    </div>
  )
}
