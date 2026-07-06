import { useState } from 'react'
import type { ChatSegment, ToolCallChecklistItem } from '../../../../shared/session'
import { checklistFor } from './ToolCallCard'

type ToolCallSegment = Extract<ChatSegment, { kind: 'toolCall' }>

/** TBO Ship3 B7 — the batch plan run's film-developing card: one chapter per
 *  film frame (pending → doing → done/failed), collapsing into an archive
 *  card once the run is terminal. Replaces the generic ToolCallCard for
 *  planner runs in the running/done states only; the consent (pending) and
 *  declined states stay on ToolCallCard. Visuals follow
 *  designs/picker-codesign/planner-card-filmstrip-v2.html. */

function openRun(item: ToolCallChecklistItem): void {
  window.dispatchEvent(
    new CustomEvent('parnassus:open-run', {
      detail: { runId: item.runId, chapter: item.chapter },
    }),
  )
}

function FrameLines() {
  return (
    <div className="pf-lines" aria-hidden="true">
      <i /><i /><i /><i /><i />
    </div>
  )
}

function GlyphTick() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

function GlyphCross() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

function GlyphChevron() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

function GlyphGrid() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 4v16M17 4v16M3 9h4M3 14h4M17 9h4M17 14h4" />
    </svg>
  )
}

function Frame({ item, queueNo }: { item: ToolCallChecklistItem; queueNo: number | null }) {
  const openable = item.state === 'done' && !!item.runId
  const caption =
    item.detail ?? (item.state === 'doing' ? '规划中…' : item.state === 'pending' ? '待规划' : '')
  return (
    <div className={`pf-frame ${item.state}`}>
      {item.state === 'done' && <span className="pf-tick"><GlyphTick /></span>}
      {item.state === 'failed' && <span className="pf-xmk"><GlyphCross /></span>}
      {item.state === 'pending' && queueNo !== null && <span className="pf-qn">#{queueNo}</span>}
      {item.state === 'doing' && <span className="pf-spin" aria-hidden="true" />}
      <span className="pf-no">{item.label}</span>
      <FrameLines />
      <span className="pf-goal">{caption}</span>
      {openable && (
        <button type="button" className="pf-open" onClick={() => openRun(item)}>
          查看细纲 <GlyphChevron />
        </button>
      )}
    </div>
  )
}

function Filmstrip({ items }: { items: ToolCallChecklistItem[] }) {
  let queue = 0
  return (
    <div className="pf-strip">
      <div className="pf-perf" aria-hidden="true" />
      <div className="pf-cells">
        {items.map((item, i) => (
          <Frame key={i} item={item} queueNo={item.state === 'pending' ? ++queue : null} />
        ))}
      </div>
      <div className="pf-perf" aria-hidden="true" />
    </div>
  )
}

export function PlannerFilmCard({ segment }: { segment: ToolCallSegment }) {
  const items = checklistFor(segment)
  const [expanded, setExpanded] = useState(false)

  const total = items.length
  const done = items.filter((it) => it.state === 'done').length
  const failed = items.filter((it) => it.state === 'failed').length
  const pending = items.filter((it) => it.state === 'pending').length
  const firstOpenable = items.find((it) => it.state === 'done' && !!it.runId)
  const terminal = segment.state === 'done'

  if (!terminal) {
    return (
      <div className="pf-card" data-state={segment.state}>
        <div className="pf-hd">
          <span className="pf-live"><span className="pf-pulse" aria-hidden="true" />planner</span>
          <span className="pf-task">{segment.summary}</span>
          <span className="pf-prog">
            <span className="pf-cnt"><b>{done}</b><span className="pf-cnt-total"> / {total}</span></span>
            <span className="pf-track" aria-hidden="true">
              <span className="pf-fill" style={{ width: total > 0 ? `${(done / total) * 100}%` : '0%' }} />
            </span>
          </span>
        </div>
        <Filmstrip items={items} />
      </div>
    )
  }

  const allDone = failed === 0 && pending === 0 && done === total && total > 0
  const tallyParts = [`已出 ${done} / ${total}`]
  if (failed > 0) {
    const reasons = items
      .filter((it) => it.state === 'failed')
      .map((it) => (it.detail ? `${it.label}（${it.detail}）` : it.label))
      .join('、')
    tallyParts.push(`${failed} 章失败：${reasons}`)
  }
  if (pending > 0) tallyParts.push(`${pending} 章未起草`)

  return (
    <div className="pf-archive" data-state="done">
      <div className="pf-archive-row">
        <span className="pf-archive-ic" aria-hidden="true"><GlyphGrid /></span>
        <span className="pf-archive-title">
          批量细纲<small>{segment.summary}</small>
        </span>
        <span className={`card-badge ${allDone ? 'card-badge--neutral' : 'card-badge--warn'}`}>
          {allDone ? '已存档' : '部分完成'}
        </span>
      </div>
      <div className="pf-archive-sum">{tallyParts.join(' · ')}</div>
      <div className="pf-archive-acts">
        {firstOpenable && (
          <button type="button" className="pf-act" onClick={() => openRun(firstOpenable)}>
            逐章审阅 <GlyphChevron />
          </button>
        )}
        <button type="button" className="pf-act pf-act-expand" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起胶片' : '展开胶片'}
        </button>
      </div>
      {expanded && <Filmstrip items={items} />}
    </div>
  )
}
