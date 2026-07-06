import { useEffect, useRef, useState } from 'react'
import { ProseLines } from '../ProseLines.js'
import { EditOpCardView, TOOL_LABEL, issueChip } from './EditOpCard'
import type { BoardsView, EditOpCard } from './boards-view'
import { resolveOpAnchors } from './op-anchors'
import { resolveViewport, snapshotAttemptId } from './prose-viewport'
import { UnkeptEditsCard } from './UnkeptEditsCard'
import { useAttemptSnapshot } from './use-attempt-snapshot'
import { AttemptActivityBar } from './AttemptActivityBar'
import type { ActivityState } from './activity-state'
import { ProseFilmHead } from './ProseFilmHead'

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

  const byLine = new Map<number, EditOpCard[]>()
  const unanchored: EditOpCard[] = []
  const finish: EditOpCard[] = []

  for (const card of unkept ? [] : cards) {
    if (card.tool === 'finish_revision') {
      finish.push(card)
      continue
    }
    const anchor = opAnchors.find((a) => a.card.opId === card.opId)
    if (anchor && anchor.line !== null) {
      const bucket = byLine.get(anchor.line) ?? []
      bucket.push(card)
      byLine.set(anchor.line, bucket)
    } else {
      unanchored.push(card)
    }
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
          {...(resolution.inline && !unkept
            ? {
              lineAfter: (line: number) => byLine.get(line)?.map((card) => (
                <EditOpCardView key={card.opId} card={card} />
              )),
            }
            : {})}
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
          {finish.map((card) => (
            <EditOpCardView key={card.opId} card={card} />
          ))}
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
