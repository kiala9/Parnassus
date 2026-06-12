import { useEffect, useRef, useState } from 'react'
import { ProseLines } from '../ProseLines.js'
import { EditOpCardView, TOOL_LABEL, issueChip } from './EditOpCard'
import { diffLines } from './attempt-diff'
import type { BoardsView } from './boards-view'
import { resolveOpAnchors } from './op-anchors'
import { partitionCards, resolveViewport, snapshotAttemptId } from './prose-viewport'
import { useAttemptSnapshot } from './use-attempt-snapshot'

export type ProseScrollTarget = {
  attemptId: string | null
  line: number | null
}

function statusClass(status: string): string {
  if (status === 'working') return 'is-working'
  if (status === 'committed') return 'is-committed'
  if (status === 'failed') return 'is-failed'
  if (status === 'aborted') return 'is-aborted'
  return ''
}

// Codex prototype (UI batch 2026-06-12): bamboo slips carry 中文数字 visually;
// the attempt label (稿N) stays the accessible name.
const ZH_NUMERALS = '一二三四五六七八九十'
function zhOrdinal(n: number): string {
  return n >= 1 && n <= 10 ? ZH_NUMERALS[n - 1]! : String(n)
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
}: {
  prose: BoardsView['prose']
  bookId: string
  chapter: number
  live: boolean
  selectedAttemptId: string | null
  onSelectAttempt: (id: string) => void
  scrollTarget?: ProseScrollTarget | null
  onScrollTargetClear?: () => void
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

  // 对比上稿 — the board's core job (boss 2026-06-10): show what THIS
  // attempt changed versus its parent. Available for committed attempts
  // with a real parent; renders an inline line diff instead of the text.
  const [diffMode, setDiffMode] = useState(false)
  useEffect(() => setDiffMode(false), [selectedAttemptId])
  const selectedNode = prose.attempts.find((a) => a.attemptId === resolution.viewportAttemptId)
  const diffEligible = !prose.legacy
    && selectedNode?.status === 'committed'
    && selectedNode.parentAttemptId !== undefined
  // With 返回最优稿 in play the parent is not necessarily attempt N-1, so
  // name it explicitly everywhere the diff is offered (boss 2026-06-10).
  const parentNode = diffEligible
    ? prose.attempts.find((a) => a.attemptId === selectedNode.parentAttemptId)
    : undefined
  const parentLabel = parentNode?.label ?? '上一稿'
  const parentFetchId = diffMode && diffEligible ? selectedNode.parentAttemptId ?? null : null
  const parentSnapshot = useAttemptSnapshot(bookId, chapter, parentFetchId)
  const parentLines = parentFetchId !== null
    ? prose.attemptText[parentFetchId]
      ?? (parentSnapshot.state === 'ready' ? parentSnapshot.lines : null)
    : null
  const diffRows = diffMode && diffEligible && lines && parentLines
    ? diffLines(parentLines, lines)
    : null

  const cards = resolution.cards ?? []
  const { byLine, unanchored, finish } = partitionCards(cards)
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
  const opAnchors = resolveOpAnchors(cards, lines)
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

  // Codex prototype header: card-stack badge + 稿N/共N稿 + chevron-stepped
  // bamboo-slip rail + icon diff toggle. Selection behavior unchanged.
  // The badge/stepping index follows the SELECTED attempt, not the resolved
  // viewport: a failed round resolves its viewport to the parent's text, and
  // using that index showed 稿1 while the user stood on 稿3 (ch27 2026-06-12).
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
        <div className="tx-draft-head" aria-label="稿次轨道">
          <div className="tx-draft-badge">
            <span className="tx-draft-stack" aria-hidden="true">
              <i /><i /><i /><i />
            </span>
            <span className="tx-draft-card">
              <span className="tx-draft-current">
                稿 <b>{effectiveIdx >= 0 ? effectiveIdx + 1 : '—'}</b>
              </span>
              <span className="tx-draft-total">共 {prose.attempts.length} 稿</span>
            </span>
          </div>
          <button
            type="button"
            className="tx-draft-chev"
            aria-label="上一稿"
            disabled={effectiveIdx <= 0}
            onClick={() => stepTo(-1)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <div className={`tx-bamboo-rail${prose.attempts.length <= 5 ? ' is-fit' : ' is-scrollable'}`} role="group">
            {prose.attempts.map((node, i) => (
              <button
                key={node.attemptId}
                type="button"
                className={`tx-bamboo-slip ${statusClass(node.status)}${i === 0 ? ' is-edge-start' : ''}${i === prose.attempts.length - 1 ? ' is-edge-end' : ''}${selectedAttemptId === node.attemptId ? ' is-selected' : ''}${resolution.viewportAttemptId === node.attemptId ? ' is-viewport' : ''}`}
                aria-label={node.label}
                title={node.reason ?? node.revision ?? node.label}
                onClick={() => onSelectAttempt(node.attemptId)}
              >
                <span className="tx-bamboo-mark" aria-hidden="true">{zhOrdinal(i + 1)}</span>
                <span className="tx-bamboo-pin" aria-hidden="true" />
              </button>
            ))}
          </div>
          <button
            type="button"
            className="tx-draft-chev"
            aria-label="下一稿"
            disabled={effectiveIdx < 0 || effectiveIdx >= prose.attempts.length - 1}
            onClick={() => stepTo(1)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
          {diffEligible && (
            <button
              type="button"
              className={`tx-draft-diff${diffMode ? ' is-selected' : ''}`}
              aria-label={`对比上稿（${parentLabel}）`}
              title={`对比上稿（${parentLabel}）`}
              onClick={() => setDiffMode((v) => !v)}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M12 3v18" />
                <rect x="3" y="7" width="5.5" height="10" rx="1" />
                <rect x="15.5" y="7" width="5.5" height="10" rx="1" />
              </svg>
            </button>
          )}
        </div>
      )}
      {resolution.banner && (
        <div className="tx-prose-banner" role="status">{resolution.banner}</div>
      )}
      {!resolution.inline && cards.length > 0 && (
        <details className="tx-op-collapsed">
          <summary>本稿改动 {opAnchors.length} 处</summary>
          <div className="tx-op-collapsed-body">
            {cards.map((card) => (
              <EditOpCardView key={card.opId} card={card} />
            ))}
          </div>
        </details>
      )}
      {diffRows ? (
        <div className="tx-diff-view" aria-label="与上一稿对比">
          <div className="tx-diff-head">
            {parentLabel} → {selectedNode?.label}
          </div>
          {diffRows.map((row, idx) => (
            <div key={idx} className={`tx-diff-row is-${row.kind}`}>
              <span className="tx-diff-marker">
                {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}
              </span>
              <span className="tx-diff-text">{row.text || ' '}</span>
            </div>
          ))}
        </div>
      ) : diffMode && diffEligible ? (
        <div className="tx-board-placeholder">
          {parentSnapshot.state === 'error' ? '上一稿快照加载失败' : '加载对比…'}
        </div>
      ) : lines ? (
        <ProseLines
          lines={lines}
          cursorOnLast={cursorOnLast}
          {...(resolution.inline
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
      {!diffMode && locatable.length > 0 && (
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
