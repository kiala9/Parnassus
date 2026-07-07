import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ProseLines } from '../ProseLines.js'
import { renderInline } from '../../markdown-body/parse-md.js'
import { EditOpCardView, TOOL_LABEL, issueChip } from './EditOpCard'
import type { BoardsView, EditOpCard } from './boards-view'
import { resolveOpAnchors } from './op-anchors'
import { resolveViewport, snapshotAttemptId } from './prose-viewport'
import { UnkeptEditsCard } from './UnkeptEditsCard'
import { useAttemptSnapshot } from './use-attempt-snapshot'
import { AttemptActivityBar } from './AttemptActivityBar'
import type { ActivityState } from './activity-state'
import { ProseFilmHead } from './ProseFilmHead'
import { RedactionSpan } from './RedactionSpan'
import { rxAdvance, rxToggleView, rxTraceFrom, type RxTrace } from './redaction-lifecycle'

export type ProseScrollTarget = {
  attemptId: string | null
  line: number | null
}

export { resolveViewport } from './prose-viewport'

export function ProseBoard({
  prose,
  bookId,
  chapter,
  live,
  selectedAttemptId,
  onSelectAttempt,
  scrollTarget,
  onScrollTargetClear,
  audits,
  activity,
}: {
  prose: BoardsView['prose']
  bookId: string
  chapter: number
  live: boolean
  selectedAttemptId: string | null
  onSelectAttempt: (id: string) => void
  scrollTarget?: ProseScrollTarget | null
  onScrollTargetClear?: () => void
  audits?: BoardsView['review']['audits']
  /** TBO Ship2 B5: live activity state, passed only when prose is the live board. */
  activity?: ActivityState | null
}) {
  const boardRef = useRef<HTMLDivElement>(null)
  const resolution = resolveViewport(prose, selectedAttemptId)
  const fetchId = snapshotAttemptId(prose, resolution.viewportAttemptId)
  const snapshot = useAttemptSnapshot(bookId, chapter, fetchId)

  const buffered = resolution.viewportAttemptId
    ? prose.attemptText[resolution.viewportAttemptId]
    : undefined
  const lines = buffered
    ?? (snapshot.state === 'ready' ? snapshot.lines : null)

  const cards = resolution.cards ?? []
  // TBO Ship1 B3: failed/aborted attempts' ops were never kept — anchoring
  // them into the displayed (parent) text fabricates "改动 N/N" pointing at
  // lines the parent never contained. Gate on resolution.unkept ONLY (a
  // working reviser shares the viewport≠card shape and must keep anchors).
  const unkept = resolution.unkept === true
  const opAnchors = unkept ? [] : resolveOpAnchors(cards, lines)

  // ── RX redaction-reveal (spec 2026-07-06): anchored applied ops render IN
  // the prose line as covering→revealing→trace spans; the old under-line
  // EditOpCard path is retired. Everything not inline-eligible (multi-line,
  // snippet not found in its line, delete with nothing to locate, non-applied
  // states) falls back to the unanchored bulwark list — never guess.
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // Trace progress lives here (NOT in the span components) so a board-tab
  // remount renders already-settled traces as settled instead of replaying.
  const rxMapRef = useRef(new Map<string, RxTrace>())
  const [, setRxVersion] = useState(0)
  const bumpRx = (): void => setRxVersion((v) => v + 1)

  type InlineOp = { card: EditOpCard; at: number }
  const inlineByLine = new Map<number, InlineOp[]>()
  // RX-E9: applied deletes render as between-lines ink rows at the clamped
  // lineStart (the deleted text no longer exists in the displayed text, so
  // the anchor is the same lineStart approximation the locator uses).
  const deleteRowsByLine = new Map<number, EditOpCard[]>()
  const unanchored: EditOpCard[] = []
  const finish: EditOpCard[] = []

  for (const card of unkept ? [] : cards) {
    if (card.tool === 'finish_revision') {
      finish.push(card)
      continue
    }
    if (card.tool === 'delete' && card.state === 'applied' && (card.oldSnippet ?? '') !== '') {
      const lineStart = card.range?.lineStart
      if (lineStart !== undefined && lines && lines.length > 0) {
        const line = Math.min(lineStart, lines.length)
        const bucket = deleteRowsByLine.get(line) ?? []
        bucket.push(card)
        deleteRowsByLine.set(line, bucket)
        continue
      }
      unanchored.push(card)
      continue
    }
    const anchor = opAnchors.find((a) => a.card.opId === card.opId)
    // RX-E9: whole-line inserts carry the trailing newline of the line they
    // added — strip it before the single-line guard, or every applied insert
    // lands in the unanchored bulwark (boss ch32 截图: untrackable inserts).
    const snippet = card.tool === 'insert'
      ? card.newSnippet?.replace(/\n+$/, '')
      : card.newSnippet
    // Cross-line ops never try the inline span model (kole #2: no natural
    // line-to-line mapping when old/new line counts differ).
    const singleLine =
      !!snippet && !snippet.includes('\n') &&
      (card.range?.lineStart === undefined || card.range.lineStart === card.range.lineEnd)
    const raw = anchor?.line !== null && anchor !== undefined && lines
      ? lines[anchor.line - 1]
      : undefined
    const at = singleLine && raw !== undefined && snippet ? raw.indexOf(snippet) : -1
    if (card.state === 'applied' && anchor && anchor.line !== null && at >= 0) {
      const bucket = inlineByLine.get(anchor.line) ?? []
      const inlineCard = snippet !== undefined && snippet !== card.newSnippet
        ? { ...card, newSnippet: snippet }
        : card
      bucket.push({ card: inlineCard, at })
      inlineByLine.set(anchor.line, bucket)
    } else {
      unanchored.push(card)
    }
  }

  // Materialize traces for the inline ops (in an effect: creating them needs a
  // rerender, and archive/reduced-motion land directly on settled). RX-E9:
  // delete-row cards join the same trace map (kind=delete settles instantly).
  const traceCards = [
    ...[...inlineByLine.values()].flat().map(({ card }) => card),
    ...[...deleteRowsByLine.values()].flat(),
  ]
  const inlineOpIds = traceCards.map((card) => card.opId).join(',')
  useEffect(() => {
    const map = rxMapRef.current
    let added = false
    for (const card of traceCards) {
      if (map.has(card.opId)) continue
      const trace = rxTraceFrom(card, { live, reducedMotion })
      if (trace) {
        map.set(card.opId, trace)
        added = true
      }
    }
    if (added) bumpRx()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inlineOpIds, live, reducedMotion])

  // Serial reveal driver: one op types at a time, in op order.
  useEffect(() => {
    if (!live || reducedMotion) return
    const timer = window.setInterval(() => {
      const map = rxMapRef.current
      const next = [...map.values()].find((t) => t.phase !== 'settled')
      if (!next) return
      map.set(next.opId, rxAdvance(next, 2))
      bumpRx()
    }, 45)
    return () => window.clearInterval(timer)
  }, [live, reducedMotion])

  const toggleRx = (opId: string): void => {
    const map = rxMapRef.current
    const trace = map.get(opId)
    if (!trace) return
    map.set(opId, rxToggleView(trace))
    bumpRx()
  }

  /** Splice the line's inline ops into its text (before + span + after). */
  const rxLineText = (line: number, raw: string): ReactNode | null => {
    const ops = inlineByLine.get(line)
    if (!ops || ops.length === 0) return null
    const sorted = [...ops].sort((a, b) => a.at - b.at)
    const nodes: ReactNode[] = []
    let cursor = 0
    for (const { card, at } of sorted) {
      const snippet = card.newSnippet ?? ''
      if (at < cursor) continue // overlapping ops: first wins, rest stay listed
      const trace = rxMapRef.current.get(card.opId)
      if (!trace) continue
      if (at > cursor) nodes.push(<span key={`b-${card.opId}`}>{renderInline(raw.slice(cursor, at))}</span>)
      nodes.push(
        <RedactionSpan key={card.opId} card={card} trace={trace} onToggle={() => toggleRx(card.opId)} />,
      )
      cursor = at + snippet.length
    }
    if (nodes.length === 0) return null
    if (cursor < raw.length) nodes.push(<span key="tail">{renderInline(raw.slice(cursor))}</span>)
    return <>{nodes}</>
  }

  /** RX-E9: between-lines ink rows for applied deletes — the strike bar sits
   *  under its clamped anchor line; clicking reveals the deleted original. */
  const rxLineAfter = (line: number): ReactNode | null => {
    const rows = deleteRowsByLine.get(line)
    if (!rows || rows.length === 0) return null
    return (
      <>
        {rows.map((card) => {
          const trace = rxMapRef.current.get(card.opId)
          if (!trace) return null
          return (
            <div key={card.opId} className="rx-delrow">
              <RedactionSpan card={card} trace={trace} onToggle={() => toggleRx(card.opId)} />
            </div>
          )
        })}
      </>
    )
  }

  const cursorOnLast = live && resolution.cursorOnLast && lines !== null

  // Persistent quick-locate: a floating button that cycles through every
  // applied change anchor of the current attempt, so the user can browse
  // elsewhere and jump back to what changed (boss feedback 2026-06-10 —
  // replaces the pointless per-card button next to the change itself).
  const locateLine = (line: number): void => {
    const el = boardRef.current?.querySelector(`[data-tx-line="${line}"]`)
    if (!el || !('scrollIntoView' in el)) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('tx-line-flash')
    // restart the flash animation when re-triggered on the same line
    void (el as HTMLElement).offsetWidth
    el.classList.add('tx-line-flash')
    window.setTimeout(() => el.classList.remove('tx-line-flash'), 1600)
  }

  const [locateCursor, setLocateCursor] = useState(0)
  const [locateMenuOpen, setLocateMenuOpen] = useState(false)
  const locatable = opAnchors.filter(
    (a): a is typeof a & { line: number } => a.line !== null,
  )
  const cycleLocate = (): void => {
    if (locatable.length === 0) return
    const idx = locateCursor % locatable.length
    locateLine(locatable[idx]!.line)
    setLocateCursor(idx + 1)
  }
  const locateAnchor = (opId: string): void => {
    const idx = locatable.findIndex((a) => a.card.opId === opId)
    if (idx < 0) return
    locateLine(locatable[idx]!.line)
    setLocateCursor(idx + 1)
  }

  useEffect(() => {
    if (!scrollTarget || scrollTarget.line === null) return
    const jumpAttempt = scrollTarget.attemptId ?? resolution.viewportAttemptId
    if (jumpAttempt !== resolution.viewportAttemptId) return
    if (!lines) return
    const el = boardRef.current?.querySelector(`[data-tx-line="${scrollTarget.line}"]`)
    if (el && 'scrollIntoView' in el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center' })
      onScrollTargetClear?.()
    }
  }, [scrollTarget, lines, resolution.viewportAttemptId, onScrollTargetClear])

  // TBO Ship3 B8: the film head owns the horizontal auto-centering (A3 logic
  // carried into ProseFilmHead). The stepping index follows the SELECTED
  // attempt, not the resolved viewport: a failed round resolves its viewport
  // to the parent's text, and using that index showed 稿1 while the user
  // stood on 稿3 (ch27 2026-06-12).
  const viewportIdx = prose.attempts.findIndex(
    (a) => a.attemptId === resolution.viewportAttemptId,
  )
  const selectedIdx = selectedAttemptId
    ? prose.attempts.findIndex((a) => a.attemptId === selectedAttemptId)
    : -1
  const effectiveIdx = selectedIdx >= 0
    ? selectedIdx
    : viewportIdx >= 0 ? viewportIdx : prose.attempts.length - 1
  const stepTo = (delta: number): void => {
    const next = prose.attempts[effectiveIdx + delta]
    if (next) onSelectAttempt(next.attemptId)
  }

  return (
    <div className="tx-prose-board" ref={boardRef}>
      {prose.attempts.length > 0 && (
        <ProseFilmHead
          attempts={prose.attempts}
          selectedAttemptId={selectedAttemptId}
          viewportAttemptId={resolution.viewportAttemptId}
          effectiveIdx={effectiveIdx}
          onSelectAttempt={onSelectAttempt}
          onStep={stepTo}
          {...(audits ? { audits } : {})}
        />
      )}
      {live && <AttemptActivityBar activity={activity ?? null} />}
      {resolution.banner && (
        <div className="tx-prose-banner" role="status">{resolution.banner}</div>
      )}
      {unkept && <UnkeptEditsCard ops={cards} />}
      {lines ? (
        <ProseLines
          lines={lines}
          cursorOnLast={cursorOnLast}
          {...(resolution.inline && !unkept ? { lineText: rxLineText, lineAfter: rxLineAfter } : {})}
        />
      ) : snapshot.state === 'loading' ? (
        <div className="tx-board-placeholder">加载快照…</div>
      ) : snapshot.state === 'error' ? (
        <div className="tx-board-placeholder">快照加载失败</div>
      ) : (
        <div className="tx-board-placeholder">暂无正文</div>
      )}
      {resolution.inline && unanchored.length > 0 && (
        <section className="tx-op-unanchored">
          <h4 className="tx-op-unanchored-title">未定位改动</h4>
          {unanchored.map((card) => (
            <EditOpCardView key={card.opId} card={card} />
          ))}
        </section>
      )}
      {resolution.inline && finish.length > 0 && (
        <div className="tx-op-finish-tail">
          {/* RX-E9: the finish_revision declaration rides a slim RX bar —
              the old EditOpCard shell overfilled 320px with issue chips. */}
          {finish.map((card) => {
            const shown = card.issueIds.slice(0, 2)
            const rest = card.issueIds.slice(2)
            return (
              <div key={card.opId} className="rx-finish" role="status">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
                <span className="rx-finish-label">完成修订</span>
                {card.summary && <span className="rx-finish-sum">· {card.summary}</span>}
                {shown.map((id) => (
                  <span key={id} className="rx-finish-iss">{issueChip(id)}</span>
                ))}
                {rest.length > 0 && (
                  <span className="rx-finish-more" title={rest.map(issueChip).join(' ')}>
                    +{rest.length}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}
      {locatable.length > 0 && (
        <div
          className="tx-locate-float-wrap"
          onMouseEnter={() => setLocateMenuOpen(true)}
          onMouseLeave={() => setLocateMenuOpen(false)}
        >
          <div className="tx-locate-stack">
            {locateMenuOpen && (
              <div className="tx-locate-menu" role="menu" aria-label="本稿改动清单">
                {opAnchors.map((anchor) => (
                  <button
                    key={anchor.card.opId}
                    type="button"
                    role="menuitem"
                    className="tx-locate-item"
                    disabled={anchor.line === null}
                    onClick={() => locateAnchor(anchor.card.opId)}
                  >
                    <span className="tx-locate-item-line">
                      {anchor.line !== null ? `L${anchor.line}` : '未定位'}
                    </span>
                    <span className="tx-locate-item-tool">{TOOL_LABEL[anchor.card.tool]}</span>
                    {anchor.card.issueIds.length > 0 && (
                      <span className="tx-locate-item-issues">
                        {anchor.card.issueIds.map(issueChip).join(' ')}
                      </span>
                    )}
                    <span className="tx-locate-item-desc">{anchor.card.summary}</span>
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className="tx-locate-float"
              aria-label="定位到改动"
              title={`本稿 ${locatable.length} 处改动，点击循环定位，悬停看清单`}
              onClick={cycleLocate}
              onFocus={() => setLocateMenuOpen(true)}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
              </svg>
              改动 {(locateCursor % locatable.length) + 1}/{locatable.length}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
