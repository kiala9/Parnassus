import { useEffect, useRef, useState } from 'react'
import { ProseLines } from '../ProseLines.js'
import { EditOpCardView } from './EditOpCard'
import { diffLines } from './attempt-diff'
import type { BoardsView } from './boards-view'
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
  const changeAnchors = [...new Set(
    (resolution.cards ?? [])
      .filter((card) => card.state === 'applied' && card.tool !== 'finish_revision')
      .map((card) => card.range?.lineStart)
      .filter((line): line is number => line !== undefined),
  )]
  const cycleLocate = (): void => {
    if (changeAnchors.length === 0) return
    const idx = locateCursor % changeAnchors.length
    locateLine(changeAnchors[idx]!)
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

  return (
    <div className="tx-prose-board" ref={boardRef}>
      <div className="tx-rail-row" aria-label="稿次轨道">
        {prose.attempts.map((node) => (
          <button
            key={node.attemptId}
            type="button"
            className={`tx-rail-node ${statusClass(node.status)}${selectedAttemptId === node.attemptId ? ' is-selected' : ''}`}
            title={node.reason ?? node.revision ?? ''}
            onClick={() => onSelectAttempt(node.attemptId)}
          >
            {node.label}
          </button>
        ))}
        {diffEligible && (
          <button
            type="button"
            className={`tx-rail-node tx-diff-toggle${diffMode ? ' is-selected' : ''}`}
            onClick={() => setDiffMode((v) => !v)}
          >
            对比上稿
          </button>
        )}
      </div>
      {resolution.banner && (
        <div className="tx-prose-banner" role="status">{resolution.banner}</div>
      )}
      {!resolution.inline && cards.length > 0 && (
        <details className="tx-op-collapsed">
          <summary>本稿改动 {cards.length} 处</summary>
          <div className="tx-op-collapsed-body">
            {cards.map((card) => (
              <EditOpCardView key={card.opId} card={card} />
            ))}
          </div>
        </details>
      )}
      {diffRows ? (
        <div className="tx-diff-view" aria-label="与上一稿对比">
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
      {!diffMode && changeAnchors.length > 0 && (
        <div className="tx-locate-float-wrap">
          <button
            type="button"
            className="tx-locate-float"
            aria-label="定位到改动"
            title={`本稿 ${changeAnchors.length} 处改动，点击循环定位`}
            onClick={cycleLocate}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
            </svg>
            改动 {(locateCursor % changeAnchors.length) + 1}/{changeAnchors.length}
          </button>
        </div>
      )}
    </div>
  )
}
