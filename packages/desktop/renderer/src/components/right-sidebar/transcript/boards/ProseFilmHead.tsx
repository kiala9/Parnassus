import { useEffect, useRef } from 'react'
import type { AttemptNode, BoardsView, ReviewAuditCard } from './boards-view'

/** TBO Ship3 B8 — the prose board's film draft rail + cinema transport,
 *  replacing the bamboo-slip draft-head. Visual sources:
 *  designs/picker-codesign/transcript-boards-cinema.html (canonical) +
 *  version-picker-prosehead.html (state supplement). The whole block sits
 *  inside the FollowPane scroll pane and goes position:sticky — it must NOT
 *  own a scroll container of its own (Ship2 B9 contract). */

export type ProseFilmHeadProps = {
  attempts: AttemptNode[]
  selectedAttemptId: string | null
  viewportAttemptId: string | null
  effectiveIdx: number
  onSelectAttempt: (id: string) => void
  onStep: (delta: 1 | -1) => void
  audits?: BoardsView['review']['audits']
}

/** Latest audit made against this attempt (same reverse+find the old badge used). */
function latestAuditFor(
  audits: BoardsView['review']['audits'] | undefined,
  attemptId: string,
): ReviewAuditCard | undefined {
  if (!audits) return undefined
  return [...audits].reverse().find((a) => a.againstAttemptId === attemptId)
}

function frameStatusClass(status: AttemptNode['status']): string {
  if (status === 'working') return ' is-working'
  if (status === 'committed') return ' is-committed'
  if (status === 'failed') return ' is-failed'
  if (status === 'aborted') return ' is-aborted'
  return ''
}

function frameNote(node: AttemptNode, kicked: boolean, selected: boolean): string {
  if (node.status === 'working') return '写入中'
  if (node.status === 'failed') return '修订失败'
  if (node.status === 'aborted') return '已取消'
  if (kicked) return '打回'
  if (selected) return '当前'
  return ''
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

  const selectedAudit =
    effectiveIdx >= 0 && attempts[effectiveIdx]
      ? latestAuditFor(audits, attempts[effectiveIdx]!.attemptId)
      : undefined
  const selectedScore = selectedAudit?.report.overallScore

  // A3 behavior carried over from the bamboo rail: keep the selected frame
  // centered by driving ONLY the strip's own horizontal scrollLeft — never
  // scrollIntoView (it yanks the prose pane vertically).
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const frame = strip.querySelector<HTMLElement>('.pfh-frame.is-selected')
      ?? strip.querySelector<HTMLElement>('.pfh-frame.is-viewport')
    if (!frame) return
    const desired = frame.offsetLeft - (strip.clientWidth - frame.offsetWidth) / 2
    const left = Math.max(0, Math.min(desired, strip.scrollWidth - strip.clientWidth))
    if (typeof strip.scrollTo === 'function') {
      strip.scrollTo({ left, behavior: 'smooth' })
    } else {
      strip.scrollLeft = left
    }
  }, [selectedAttemptId, viewportAttemptId])

  const total = attempts.length
  const reelArc = selectedScore !== undefined
    ? (Math.max(0, Math.min(100, selectedScore)) / 100) * 360
    : total > 0 ? ((effectiveIdx + 1) / total) * 360 : 0
  const reelColor = selectedScore !== undefined ? 'var(--gold)' : 'rgba(255,255,255,.18)'

  return (
    <div className="pfh-head" aria-label="稿次胶片轨">
      <div className="pfh-strip" ref={stripRef}>
        {/* content-sized layer: the perf rows ride THIS (min-width:max-content)
            so the sprocket holes extend with the whole scrollable track, not
            just the visible box (boss 实机 2026-07-06 #1) */}
        <div className="pfh-film">
          <div className="pfh-perf is-top" aria-hidden="true" />
          <div className="pfh-perf is-bot" aria-hidden="true" />
          {/* sticky cap with a right-fading film-base backing: frames passing
              under the dial get veiled instead of colliding (boss #3) */}
          <div className="pfh-reelcap">
            <div
              className={`pfh-reelwrap${selectedScore === undefined ? ' is-unscored' : ''}`}
              style={{ background: `conic-gradient(${reelColor} 0 ${reelArc}deg, rgba(255,255,255,.07) ${reelArc}deg 360deg)` }}
            >
              <div className="pfh-reel">
                <span className="pfh-reel-hole h1" aria-hidden="true" />
                <span className="pfh-reel-hole h2" aria-hidden="true" />
                <span className="pfh-reel-hole h3" aria-hidden="true" />
                <span className="pfh-reel-ch">{selectedScore !== undefined ? '分' : '稿'}</span>
                <span className="pfh-reel-num">
                  {selectedScore !== undefined ? selectedScore : effectiveIdx >= 0 ? effectiveIdx + 1 : '—'}
                </span>
              </div>
            </div>
          </div>
          <div className="pfh-track">
          {attempts.map((node) => {
            const nodeAudit = latestAuditFor(audits, node.attemptId)
            const score = nodeAudit?.report.overallScore
            const passed = nodeAudit?.report.passed === true
            const kicked = nodeAudit !== undefined && nodeAudit.report.passed === false
            const selected = selectedAttemptId === node.attemptId
            const viewport = viewportAttemptId === node.attemptId
            const note = frameNote(node, kicked, selected)
            return (
              <button
                key={node.attemptId}
                type="button"
                className={`pfh-frame${frameStatusClass(node.status)}${kicked ? ' is-kicked' : ''}${selected ? ' is-selected' : ''}${viewport ? ' is-viewport' : ''}`}
                aria-label={node.label}
                title={node.reason ?? node.revision ?? node.label}
                onClick={() => onSelectAttempt(node.attemptId)}
              >
                <span className="pfh-frame-hdr">
                  <span className="pfh-no">
                    {node.label}
                    {passed && <span className="pfh-pass" aria-label="审稿通过">✓</span>}
                  </span>
                  <span className={`pfh-score${score === undefined ? ' is-na' : ''}`}>
                    {score === undefined ? '—' : score}
                  </span>
                </span>
                <span className="pfh-lines" aria-hidden="true"><i /><i /><i /><i /></span>
                <span className="pfh-note">{note}</span>
              </button>
            )
          })}
          </div>
        </div>
      </div>
      <div className="pfh-transport">
        <button
          type="button"
          className="pfh-tp-btn"
          aria-label="上一稿"
          disabled={effectiveIdx <= 0}
          onClick={() => onStep(-1)}
        >
          <GlyphPrev />
        </button>
        <div className="pfh-tp-disp" aria-label="当前稿次">
          <span className="pfh-tp-cap">VERSION</span>
          <span className="pfh-tp-num">
            稿 <span className="pfh-led">{effectiveIdx >= 0 ? effectiveIdx + 1 : '—'}</span>
            <span className="pfh-led-slash">/</span>
            <span className="pfh-led">{total}</span>
          </span>
          <span className="pfh-tp-cap">TAKE</span>
        </div>
        <button
          type="button"
          className="pfh-tp-btn"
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
