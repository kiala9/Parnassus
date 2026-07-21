import { useState } from 'react'
import type { ChatSegment, ToolCallChecklistItem } from '../../../../shared/session'
import { checklistFor } from './ToolCallCard'
import {
  FilmArchiveShell,
  FilmGlyphChevron,
  FilmLiveHeader,
  Filmstrip,
} from './film-card-primitives'

type ToolCallSegment = Extract<ChatSegment, { kind: 'toolCall' }>

/** TBO Ship3 B7 — the batch plan run's film-developing card: one chapter per
 *  film frame (pending → doing → done/failed), collapsing into an archive
 *  card once the run is terminal. Replaces the generic ToolCallCard for
 *  planner runs in the running/done states only; the consent (pending) and
 *  declined states stay on ToolCallCard. Visuals follow
 *  designs/picker-codesign/planner-card-filmstrip-v2.html.
 *
 *  I3: reuses shared film-card-primitives (same chrome as OracleCard). */

function openRun(item: ToolCallChecklistItem): void {
  window.dispatchEvent(
    new CustomEvent('parnassus:open-run', {
      detail: { runId: item.runId, chapter: item.chapter },
    }),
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
        <FilmLiveHeader agent="planner" task={segment.summary} done={done} total={total} />
        <Filmstrip
          items={items}
          pendingCaption="待规划"
          doingCaption="规划中…"
          openLabel="查看细纲"
          onOpen={openRun}
        />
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
    <FilmArchiveShell
      title="批量细纲"
      subtitle={segment.summary}
      badge={allDone ? '已存档' : '部分完成'}
      badgeClassName={allDone ? 'card-badge--neutral' : 'card-badge--warn'}
      summary={tallyParts.join(' · ')}
      actions={
        <>
          {firstOpenable && (
            <button type="button" className="pf-act" onClick={() => openRun(firstOpenable)}>
              逐章审阅 <FilmGlyphChevron />
            </button>
          )}
          <button
            type="button"
            className="pf-act pf-act-expand"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? '收起胶片' : '展开胶片'}
            <FilmGlyphChevron />
          </button>
        </>
      }
      expandedBody={
        expanded ? (
          <Filmstrip
            items={items}
            pendingCaption="待规划"
            doingCaption="规划中…"
            openLabel="查看细纲"
            onOpen={openRun}
          />
        ) : null
      }
    />
  )
}
