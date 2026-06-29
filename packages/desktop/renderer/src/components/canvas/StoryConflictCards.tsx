import type { StoryConflictWarning } from '@muses/writing-contracts'
import {
  IconQuote,
  IconDiff,
} from '../icons'

/**
 * P7-2 Ship 3c: the user-facing resolution surface for narrative-consistency
 * conflicts the Reconciler flagged (Ship 2's `StoryConflictWarning`s). Shown at
 * the awaiting_decisions review surface alongside the audit/revise gate.
 *
 * Each warning becomes a warm-toned "contested ledger entry" card: kind label,
 * the contested subject + predicate family, and the old↔new collision
 * (chapters + objects + evidence quotes).
 *
 * Wiring: 采纳本章 (accept-new) / 改本章 (rewrite-chapter) call the
 * pipeline:resolve-story-conflict IPC; 两说待定 is a front-end-only dismiss.
 * Accepted conflicts show a "已选" state driven by handler-returned pendingDecisions.
 */
/** Backend-bound reconcile actions; the front-end-only 两说待定 dismiss is separate. */
export type StoryConflictResolveAction = 'accept-new' | 'rewrite-chapter'

export interface StoryConflictCardsProps {
  warnings: ReadonlyArray<StoryConflictWarning>
  /** 采纳本章 (accept-new) / 改本章 (rewrite-chapter) → backend IPC. */
  onResolve: (warningId: string, action: StoryConflictResolveAction) => void
  /** 两说待定 → front-end-only dismiss for this run (re-flags next chapter). */
  onDismiss: (warningId: string) => void
  /** Backend-authoritative pending accept-new decisions; drives the "已选" state. */
  decisions: ReadonlyArray<{ warningId: string; action: 'accept-new' }>
  /** SP1: warningIds queued via 改本章 — drives "已加入改稿清单" + button lockout. */
  rewrittenConflicts?: ReadonlySet<string>
  /** 撤回 a pending 采纳本章 (revoke) → backend IPC. */
  onRevoke?: (warningId: string) => void
}

const KIND_LABELS: Record<StoryConflictWarning['kind'], string> = {
  exclusive_state_overlap: '设定冲突',
  missing_transition: '缺过渡桥段',
}

function kindLabel(kind: StoryConflictWarning['kind']): string {
  return KIND_LABELS[kind] ?? '设定冲突'
}

// First and last chapters in the sorted `chapters` array map to old↔new.
function chapterPair(chapters: ReadonlyArray<number>): {
  oldChapter: number | null
  newChapter: number | null
} {
  if (chapters.length === 0) return { oldChapter: null, newChapter: null }
  return {
    oldChapter: chapters[0] ?? null,
    newChapter: chapters[chapters.length - 1] ?? null,
  }
}

function ConflictSide({
  variant,
  chapter,
  object,
  evidence,
}: {
  variant: 'old' | 'new'
  chapter: number | null
  object: string | undefined
  evidence: string | undefined
}) {
  return (
    <div className={`scw-side scw-side-${variant}`}>
      <div className="scw-side-head">
        <span className="scw-side-tag">{variant === 'old' ? '既有' : '本章'}</span>
        {chapter !== null && <span className="scw-chapter">第 {chapter} 章</span>}
      </div>
      {object !== undefined && <div className="scw-object">{object}</div>}
      {evidence !== undefined && (
        <p className="scw-evidence">
          <IconQuote size={11} />
          <span>{evidence}</span>
        </p>
      )}
    </div>
  )
}

function ConflictCard({
  warning,
  selectedAction,
  rewritten,
  onResolve,
  onDismiss,
  onRevoke = () => {},
}: {
  warning: StoryConflictWarning
  selectedAction: 'accept-new' | null
  rewritten: boolean
  onResolve: (warningId: string, action: StoryConflictResolveAction) => void
  onDismiss: (warningId: string) => void
  onRevoke?: ((warningId: string) => void) | undefined
}) {
  const { oldChapter, newChapter } = chapterPair(warning.chapters)
  return (
    <section
      className="scw-card"
      role="group"
      aria-label={`${kindLabel(warning.kind)}：${warning.subject}`}
    >
      <header className="scw-head">
        <span className="scw-kind">{kindLabel(warning.kind)}</span>
        <span className="scw-subject">
          {warning.subject}
          <span className="scw-family"> · {warning.predicateFamily}</span>
        </span>
      </header>

      <div className="scw-collision">
        <ConflictSide
          variant="old"
          chapter={oldChapter}
          object={warning.oldObject}
          evidence={warning.evidence?.old}
        />
        <span className="scw-arrow" aria-hidden="true">
          <IconDiff size={14} />
        </span>
        <ConflictSide
          variant="new"
          chapter={newChapter}
          object={warning.newObject}
          evidence={warning.evidence?.new}
        />
      </div>

      <div className="scw-actions">
        {rewritten ? (
          <>
            <span className="scw-rewritten">✎ 已加入改稿清单</span>
            <button type="button" className="scw-btn scw-btn-primary" disabled>
              采纳本章
            </button>
            <button type="button" className="scw-btn" disabled>
              改本章
            </button>
            <button type="button" className="scw-btn" disabled>
              两说待定
            </button>
          </>
        ) : selectedAction === 'accept-new' ? (
          <>
            <span className="scw-chosen">已选 · 采纳本章</span>
            <button
              type="button"
              className="scw-btn"
              onClick={() => onRevoke(warning.id)}
            >
              撤回
            </button>
            <button
              type="button"
              className="scw-btn"
              onClick={() => onResolve(warning.id, 'rewrite-chapter')}
            >
              改本章
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="scw-btn scw-btn-primary"
              onClick={() => onResolve(warning.id, 'accept-new')}
            >
              采纳本章
            </button>
            <button
              type="button"
              className="scw-btn"
              onClick={() => onResolve(warning.id, 'rewrite-chapter')}
            >
              改本章
            </button>
            <button
              type="button"
              className="scw-btn"
              onClick={() => onDismiss(warning.id)}
            >
              两说待定
            </button>
          </>
        )}
      </div>
      {warning.kind === 'missing_transition' && (
        <p className="scw-hint">
          跳跃大？「采纳本章」只记账本；过渡可：改本章补段 / 两说待定后续补一章 / 必要时
          rewind 重写前章。
        </p>
      )}
    </section>
  )
}

export function StoryConflictCards({
  warnings,
  decisions,
  rewrittenConflicts,
  onResolve,
  onDismiss,
  onRevoke,
}: StoryConflictCardsProps) {
  if (warnings.length === 0) return null

  return (
    <section className="scw-list" aria-label="设定冲突" data-testid="story-conflict-root">
      <h4 className="scw-list-title">
        设定冲突
        <span className="scw-list-count">{warnings.length}</span>
      </h4>
      {warnings.map((w) => (
        <ConflictCard
          key={w.id}
          warning={w}
          selectedAction={
            decisions.some((d) => d.warningId === w.id) ? 'accept-new' : null
          }
          rewritten={rewrittenConflicts?.has(w.id) ?? false}
          onResolve={onResolve}
          onDismiss={onDismiss}
          onRevoke={onRevoke}
        />
      ))}
    </section>
  )
}
