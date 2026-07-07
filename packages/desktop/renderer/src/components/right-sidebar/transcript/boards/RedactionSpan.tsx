import { useState } from 'react'
import { TOOL_LABEL, issueChip } from './EditOpCard'
import type { EditOpCard } from './boards-view'
import type { RxTrace } from './redaction-lifecycle'

/** RX (redaction-reveal) — one reviser op rendered IN the prose line:
 *  covering ink bar → revealing typed text → settled trace. Hovering a
 *  settled trace floats the revise-mode pill: the 原文↔改文 toggle plus the
 *  op metadata that used to live on the retired EditOpCard header. */

function GlyphSwap() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3 4 7l4 4" />
      <path d="M4 7h16" />
      <path d="m16 21 4-4-4-4" />
      <path d="M20 17H4" />
    </svg>
  )
}

const OP_STATE_LABEL: Record<EditOpCard['state'], string> = {
  proposed: '待执行',
  running: '执行中',
  applied: '已应用',
  failed: '失败',
  skipped: '已跳过',
}

/** Horizontal shift (px) that keeps the pill inside the pane. The pill's
 *  containing block is the inline rx-host: for a WRAPPED trace Chrome anchors
 *  both left:0 and right:0 at the FIRST fragment's left edge (the inline
 *  containing block collapses — verified empirically, boss 实机 2026-07-07
 *  三度复发), so side-flipping cannot work. Clamp by exact pixels instead:
 *  one code path for single-line and wrapped traces. */
export function pillOffset(
  anchorX: number,
  pillWidth: number,
  paneLeft: number,
  paneRight: number,
  pad = 8,
): number {
  const desired = Math.max(paneLeft + pad, Math.min(anchorX, paneRight - pad - pillWidth))
  return desired - anchorX
}

function OpPill({ card, trace, onToggle, dx }: {
  card: EditOpCard
  trace: RxTrace
  onToggle: () => void
  dx: number
}) {
  const range = card.range
  return (
    <span className="rx-oppill" style={{ left: dx }} role="toolbar" aria-label="改动详情">
      <button type="button" className="rx-oppill-tgl" onClick={onToggle}>
        <GlyphSwap />
        {trace.view === 'new' ? '看原文' : '看改文'}
      </button>
      <span className="rx-oppill-tool">{TOOL_LABEL[card.tool]}</span>
      {range?.lineStart !== undefined && (
        <span className="rx-oppill-rng">
          L{range.lineStart}
          {range.lineEnd !== undefined && range.lineEnd !== range.lineStart ? `–${range.lineEnd}` : ''}
        </span>
      )}
      {card.issueIds.map((id) => (
        <span key={id} className="rx-oppill-iss">{issueChip(id)}</span>
      ))}
      <span className="rx-oppill-state">{OP_STATE_LABEL[card.state]}</span>
    </span>
  )
}

export function RedactionSpan({ card, trace, onToggle, deleteAsLine = false }: {
  card: EditOpCard
  trace: RxTrace
  onToggle: () => void
  /** RX-E16: whole-line delete rows show the struck-through dimmed original
   *  (the mirror of an insert's 原文 view) instead of the inline strike dash
   *  — boss 实机: the floating red bar read as noise. */
  deleteAsLine?: boolean
}) {
  const oldText = card.oldSnippet ?? ''
  const newText = card.newSnippet ?? ''
  // Pill position (boss 实机 2026-07-06/07/07 三度复发): flip-side heuristics
  // kept failing because a wrapped trace anchors BOTH sides at the first
  // fragment's left edge (see pillOffset). Measure the true anchor (first
  // client rect) and the pill's width, then clamp by exact pixels.
  const [pillDx, setPillDx] = useState(0)
  const measurePill = (host: HTMLElement): void => {
    const pane = host.closest('.tx-board-pane')
    const pr = pane?.getBoundingClientRect()
    if (!pr || pr.width === 0) return
    const anchorX = (host.getClientRects()[0] ?? host.getBoundingClientRect()).left
    const pill = host.querySelector('.rx-oppill') as HTMLElement | null
    const pillWidth = pill?.offsetWidth ?? 0
    if (pillWidth === 0) return // jsdom / not yet laid out: keep default anchor
    setPillDx(pillOffset(anchorX, pillWidth, pr.left, pr.right))
  }

  if (trace.phase === 'covering') {
    return (
      <span className="rx-host" data-rx-op={card.opId}>
        <span className="rx-bar"><span className="rx-ghost">{oldText || newText}</span></span>
      </span>
    )
  }

  if (trace.phase === 'revealing') {
    const shown = newText.slice(0, trace.revealedChars)
    const ghostLen = Math.max(0, oldText.length - trace.revealedChars)
    return (
      <span className="rx-host" data-rx-op={card.opId}>
        <span className="rx-bar">
          {shown}
          <span className="rx-cursor" aria-hidden="true" />
          {ghostLen > 0 && <span className="rx-ghost">{oldText.slice(oldText.length - ghostLen)}</span>}
        </span>
      </span>
    )
  }

  // settled
  const showingOld = trace.view === 'old'
  const body =
    trace.kind === 'delete' && !showingOld && deleteAsLine ? (
      // 改文视图: this line no longer exists — struck through + dimmed, the
      // exact mirror of an insert's 原文 view. 原文视图 (toggle) shows it
      // plain, as the parent draft actually had it.
      <span
        className="rx-trace rx-del-line"
        role="button"
        tabIndex={0}
        aria-label="此行已删除（点击查看原文视图）"
        onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter') onToggle() }}
      >
        {oldText}
      </span>
    ) : trace.kind === 'delete' && !showingOld ? (
      <span className="rx-strike" role="button" tabIndex={0} aria-label="已删除内容，切换查看原文" onClick={onToggle} onKeyDown={(e) => { if (e.key === 'Enter') onToggle() }} />
    ) : trace.kind === 'insert' && showingOld ? (
      // RX-E17 (boss 拍板): an insert's 原文 view is covered by censor ink —
      // 原文无此行 = the line sits under the bar. Ghost text keeps the exact
      // width/height (the line must not vanish; heights stay stable).
      <span
        className="rx-bar rx-ins-veil"
        role="button"
        tabIndex={0}
        aria-label="原文无此行（点击切回改文）"
        onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter') onToggle() }}
      >
        <span className="rx-ghost">{newText}</span>
      </span>
    ) : (
      <span
        className={`rx-trace${showingOld ? ' showing-old' : ''}${trace.kind === 'insert' ? ' rx-ins-new' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={showingOld ? '原文（点击切回改文）' : '本处已修改（点击查看原文）'}
        onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter') onToggle() }}
      >
        {showingOld ? oldText : newText}
      </span>
    )
  return (
    <span
      className="rx-host"
      data-rx-op={card.opId}
      onMouseEnter={(e) => measurePill(e.currentTarget)}
      onFocus={(e) => measurePill(e.currentTarget)}
    >
      {body}
      <OpPill card={card} trace={trace} onToggle={onToggle} dx={pillDx} />
    </span>
  )
}
