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
 * v0 wiring: detection is visible as read-only evidence. NOTE[P7-2-DEFER]:
 * full TemporalFactOps writeback IPC is deferred.
 */
export type StoryConflictAction =
  | 'accept-new' // 接受新事实：旧事实 expire，新事实转 canonical
  | 'supersede-old' // 标旧 superseded
  | 'mark-candidate' // 标新 candidate（保留两说，待后续裁决）
  | 'rewrite-chapter' // 改本章：回写作改正文，不动 ledger
  | 'ignore' // 忽略本次冲突

export interface StoryConflictCardsProps {
  warnings: ReadonlyArray<StoryConflictWarning>
  /**
   * TODO[P7-2-WRITEBACK]: resolve a conflict. No truth-writeback IPC exists yet
   * — controls remain disabled until the reconcile-decision channel lands.
   */
  onResolve: (warningId: string, action: StoryConflictAction) => void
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

function ConflictCard({ warning }: { warning: StoryConflictWarning }) {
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

    </section>
  )
}

export function StoryConflictCards({ warnings }: StoryConflictCardsProps) {
  if (warnings.length === 0) return null

  return (
    <section className="scw-list" aria-label="设定冲突">
      <h4 className="scw-list-title">
        设定冲突
        <span className="scw-list-count">{warnings.length}</span>
      </h4>
      {warnings.map((w) => (
        <ConflictCard key={w.id} warning={w} />
      ))}
    </section>
  )
}
