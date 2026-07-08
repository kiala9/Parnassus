import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AttemptNode, BoardsView, ReviewAuditCard } from './boards-view'
import {
  bestAttemptId,
  edgeIndicator,
  trackLayout,
  type EdgeIndicator,
  type PickerAttempt,
} from './prose-picker-layout'

/** TBO Ship5 — the prose board's draft picker, E「焦点选段」(A+D 合体, boss
 *  2026-07-08). Retires the film-strip rail: a 34px player bar (◄◄ + LCD screen
 *  + ►►) whose screen holds a fixed readout + an in-screen focus track. The
 *  focus drafts (selected + a distinct viewport) render as digit cells; every
 *  other draft is an 8px status block; the best draft carries a geometric SVG
 *  star. Long chains scroll inside the screen with two folding indicators.
 *  Props unchanged from the film-head era (drop-in). Layout rules live in
 *  prose-picker-layout.ts; the block/star/LCD chrome is here.
 *  The whole block is position:sticky INSIDE the FollowPane scroll pane and
 *  must NOT own a scroll container of its own beyond the horizontal strip
 *  (Ship2 B9 contract). Source: designs/picker-codesign/cards/maze-prose-picker-e.html */

export type ProseFilmHeadProps = {
  attempts: AttemptNode[]
  selectedAttemptId: string | null
  viewportAttemptId: string | null
  effectiveIdx: number
  onSelectAttempt: (id: string) => void
  onStep: (delta: 1 | -1) => void
  audits?: BoardsView['review']['audits']
}

/** Latest audit made against this attempt (same reverse+find the badge used). */
function latestAuditFor(
  audits: BoardsView['review']['audits'] | undefined,
  attemptId: string,
): ReviewAuditCard | undefined {
  if (!audits) return undefined
  return [...audits].reverse().find((a) => a.againstAttemptId === attemptId)
}

/** Non-digit status block class: 通过=金实 · 打回=琥珀空 · 未审=灰边 ·
 *  失败/取消=暗 · 写入中=红闪. Form (solid/empty/dim) + hue = two channels. */
function blockStateClass(status: AttemptNode['status'], passed: boolean, kicked: boolean): string {
  if (status === 'working') return ' is-working'
  if (status === 'failed' || status === 'aborted') return ' is-dead'
  if (kicked) return ' is-kicked'
  if (passed) return ' is-pass'
  return '' // committed but unaudited — bare gray border
}

function readoutNote(status: AttemptNode['status'], kicked: boolean): string {
  if (status === 'working') return '写入中'
  if (status === 'failed') return '修订失败'
  if (status === 'aborted') return '已取消'
  if (kicked) return '打回'
  return '当前'
}

function StarGlyph() {
  // Geometric SVG star (three lines crossing at the viewBox centre 6,6) rather
  // than a font '*': at 8px the pixel glyph never centres reliably, so the star
  // is drawn and centred with inset:0;margin:auto (see rationale — 换字体不失效).
  return (
    <svg className="pfh-star" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <line x1="6" y1="1.5" x2="6" y2="10.5" />
      <line x1="2.1" y1="3.75" x2="9.9" y2="8.25" />
      <line x1="2.1" y1="8.25" x2="9.9" y2="3.75" />
    </svg>
  )
}

function GlyphPrev() {
  return (
    <svg viewBox="0 0 30 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="6" y1="5" x2="6" y2="19" strokeWidth={1.8} />
      <polygon points="17,5 9,12 17,19" />
      <polygon points="25,5 17,12 25,19" />
    </svg>
  )
}

function GlyphNext() {
  return (
    <svg viewBox="0 0 30 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="5,5 13,12 5,19" />
      <polygon points="13,5 21,12 13,19" />
      <line x1="24" y1="5" x2="24" y2="19" strokeWidth={1.8} />
    </svg>
  )
}

function EdgeButton({
  model,
  side,
  onActivate,
}: {
  model: EdgeIndicator
  side: 'left' | 'right'
  onActivate: () => void
}) {
  const arrow = side === 'left' ? '◂' : '▸'
  const label =
    model.form === 'recenter'
      ? '当前稿在视区外，点击回中'
      : model.form === 'viewport'
        ? '回落稿在视区外，点击回中'
        : `该侧还有 ${model.count} 稿`
  return (
    <button
      type="button"
      className={`pfh-edge is-${side}${model.form !== 'count' ? ` is-${model.form}` : ''}`}
      aria-label={label}
      onClick={onActivate}
    >
      {side === 'left' && <span className="pfh-edge-arrow">{arrow}</span>}
      <span className="pfh-edge-num">
        {model.form === 'recenter' || model.form === 'viewport' ? model.count : `+${model.count}`}
      </span>
      {side === 'right' && <span className="pfh-edge-arrow">{arrow}</span>}
      {model.hasWorking && <span className="pfh-edge-dot" aria-hidden="true" />}
      {model.hasBest && <StarGlyph />}
    </button>
  )
}

export function ProseFilmHead({
  attempts,
  selectedAttemptId,
  viewportAttemptId,
  effectiveIdx,
  onSelectAttempt,
  onStep,
  audits,
}: ProseFilmHeadProps) {
  const stripRef = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState<{ left: EdgeIndicator | null; right: EdgeIndicator | null }>({
    left: null,
    right: null,
  })

  const total = attempts.length
  const currentId = effectiveIdx >= 0 ? attempts[effectiveIdx]?.attemptId ?? null : null
  const viewportDistinct = viewportAttemptId != null && viewportAttemptId !== currentId

  const pickerAttempts: PickerAttempt[] = attempts.map((node) => {
    const audit = latestAuditFor(audits, node.attemptId)
    return {
      attemptId: node.attemptId,
      status: node.status,
      score: audit?.report.overallScore,
      passed: audit?.report.passed === true,
    }
  })
  const bestId = bestAttemptId(pickerAttempts)
  const layout = trackLayout(total, viewportDistinct)

  const effAttempt = effectiveIdx >= 0 ? attempts[effectiveIdx] : undefined
  const effAudit = effAttempt ? latestAuditFor(audits, effAttempt.attemptId) : undefined
  const effScore = effAudit?.report.overallScore
  const effPassed = effAudit?.report.passed === true
  const effKicked = effAudit !== undefined && effAudit.report.passed === false
  const effBad = effAttempt?.status === 'failed' || effAttempt?.status === 'aborted'

  // Fold measurement: which drafts scrolled off each edge, and whether a focus
  // draft is among them (→ recenter form). Geometry-driven; only runs when the
  // track windows (no layout in jsdom → no edges, harmless for the picker tests).
  const measure = useCallback(() => {
    const strip = stripRef.current
    if (!strip || !layout.windowed) {
      setEdges({ left: null, right: null })
      return
    }
    const cells = strip.querySelectorAll<HTMLElement>('[data-cell-idx]')
    const visLeft = strip.scrollLeft
    const visRight = strip.scrollLeft + strip.clientWidth
    const side = { left: initFold(), right: initFold() }
    cells.forEach((cell) => {
      const idx = Number(cell.dataset.cellIdx)
      const node = attempts[idx]
      if (!node) return
      const cellLeft = cell.offsetLeft
      const cellRight = cell.offsetLeft + cell.offsetWidth
      let bucket: FoldAcc | null = null
      if (cellRight <= visLeft + 1) bucket = side.left
      else if (cellLeft >= visRight - 1) bucket = side.right
      if (!bucket) return
      bucket.count += 1
      if (idx === effectiveIdx) bucket.currentFolded = true
      if (node.attemptId === viewportAttemptId && viewportDistinct) bucket.viewportFolded = true
      if (node.status === 'working') bucket.workingFolded = true
      if (node.attemptId === bestId) bucket.bestFolded = true
    })
    setEdges({ left: edgeIndicator(side.left), right: edgeIndicator(side.right) })
  }, [attempts, bestId, effectiveIdx, layout.windowed, viewportAttemptId, viewportDistinct])

  // A3 (carried from the film rail): keep the focus cell centred by driving ONLY
  // the strip's own scrollLeft — never scrollIntoView (it yanks the prose pane).
  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const cell =
      strip.querySelector<HTMLElement>('.pfh-cell.is-current') ??
      strip.querySelector<HTMLElement>('.pfh-cell.is-viewport')
    if (cell) {
      const desired = cell.offsetLeft - (strip.clientWidth - cell.offsetWidth) / 2
      const left = Math.max(0, Math.min(desired, strip.scrollWidth - strip.clientWidth))
      if (typeof strip.scrollTo === 'function') strip.scrollTo({ left, behavior: 'smooth' })
      else strip.scrollLeft = left
    }
    measure()
  }, [selectedAttemptId, viewportAttemptId, total, measure])

  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    strip.addEventListener('scroll', measure, { passive: true })
    return () => strip.removeEventListener('scroll', measure)
  }, [measure])

  const centerFocus = useCallback(() => {
    const strip = stripRef.current
    if (!strip) return
    const cell =
      strip.querySelector<HTMLElement>('.pfh-cell.is-current') ??
      strip.querySelector<HTMLElement>('.pfh-cell.is-viewport')
    if (!cell) return
    const desired = cell.offsetLeft - (strip.clientWidth - cell.offsetWidth) / 2
    const left = Math.max(0, Math.min(desired, strip.scrollWidth - strip.clientWidth))
    if (typeof strip.scrollTo === 'function') strip.scrollTo({ left, behavior: 'smooth' })
    else strip.scrollLeft = left
  }, [])

  const pageBy = useCallback((dir: -1 | 1) => {
    const strip = stripRef.current
    if (!strip) return
    const left = strip.scrollLeft + dir * Math.max(64, strip.clientWidth * 0.8)
    if (typeof strip.scrollTo === 'function') strip.scrollTo({ left, behavior: 'smooth' })
    else strip.scrollLeft = left
  }, [])

  return (
    <div className="pfh-head" aria-label="稿次选择器">
      <div className="pfh-bar">
        <button
          type="button"
          className="pfh-step"
          aria-label="上一稿"
          disabled={effectiveIdx <= 0}
          onClick={() => onStep(-1)}
        >
          <GlyphPrev />
        </button>
        <div className="pfh-screen">
          <span className={`pfh-readout${effBad ? ' is-bad' : ''}${effAttempt?.status === 'working' ? ' is-live' : ''}`} aria-label="当前稿">
            {/* fixed-width left half; the inner track marquees (ping-pong) only
                when its content overflows the fixed box — the readout/track seam
                stays put regardless of label/score/note length (boss 2026-07-08). */}
            <span className="pfh-readout-track">
              <span className="pfh-r-no">{effAttempt?.label ?? '—'}</span>
              <span className={`pfh-r-sc${effScore === undefined ? ' is-na' : ''}`}>
                {effScore === undefined ? '—' : effScore}
              </span>
              {effPassed && <span className="pfh-r-pass" aria-label="审稿通过">✓</span>}
              <span className="pfh-r-note">{effAttempt ? readoutNote(effAttempt.status, effKicked) : ''}</span>
            </span>
          </span>
          <span className="pfh-sep" aria-hidden="true" />
          <div className="pfh-strip" ref={stripRef}>
            <div className={`pfh-rail${layout.windowed ? ' is-windowed' : ''}`} data-window-slots={layout.visibleSlots}>
              {edges.left && (
                <EdgeButton
                  model={edges.left}
                  side="left"
                  onActivate={() => (edges.left!.form === 'count' ? pageBy(-1) : centerFocus())}
                />
              )}
              {attempts.map((node, i) => {
                const audit = latestAuditFor(audits, node.attemptId)
                const passed = audit?.report.passed === true
                const kicked = audit !== undefined && audit.report.passed === false
                const isCurrent = i === effectiveIdx
                const isViewport = node.attemptId === viewportAttemptId && viewportDistinct
                const isBest = node.attemptId === bestId
                const bad = node.status === 'failed' || node.status === 'aborted'
                const title = node.reason ?? node.revision ?? node.label
                if (isCurrent || isViewport) {
                  return (
                    <button
                      key={node.attemptId}
                      type="button"
                      data-cell-idx={i}
                      className={`pfh-cell${isCurrent ? ' is-current' : ''}${isCurrent && bad ? ' is-bad' : ''}${isViewport ? ' is-viewport' : ''}${isBest ? ' is-best' : ''}`}
                      aria-label={node.label}
                      title={title}
                      onClick={() => onSelectAttempt(node.attemptId)}
                    >
                      {i + 1}
                      {isBest && <StarGlyph />}
                    </button>
                  )
                }
                return (
                  <button
                    key={node.attemptId}
                    type="button"
                    data-cell-idx={i}
                    className={`pfh-block${blockStateClass(node.status, passed, kicked)}${isBest ? ' is-best' : ''}`}
                    aria-label={node.label}
                    title={title}
                    onClick={() => onSelectAttempt(node.attemptId)}
                  >
                    {isBest && <StarGlyph />}
                  </button>
                )
              })}
              {edges.right && (
                <EdgeButton
                  model={edges.right}
                  side="right"
                  onActivate={() => (edges.right!.form === 'count' ? pageBy(1) : centerFocus())}
                />
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="pfh-step"
          aria-label="下一稿"
          disabled={effectiveIdx < 0 || effectiveIdx >= total - 1}
          onClick={() => onStep(1)}
        >
          <GlyphNext />
        </button>
      </div>
    </div>
  )
}

interface FoldAcc {
  count: number
  currentFolded: boolean
  viewportFolded: boolean
  workingFolded: boolean
  bestFolded: boolean
}
function initFold(): FoldAcc {
  return { count: 0, currentFolded: false, viewportFolded: false, workingFolded: false, bestFolded: false }
}
