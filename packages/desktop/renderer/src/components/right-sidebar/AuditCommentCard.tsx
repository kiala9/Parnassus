import { createPortal } from 'react-dom'
import type { AuditIssue } from '@muses/writing-contracts'
import type { SelectionRect } from './EditorSelectionOverlay'

interface AuditCommentCardProps {
  issue: AuditIssue
  rect: SelectionRect | null
  isStale: boolean
  isUnplaced: boolean
  locked: boolean
  onResolve: () => void
  onSkip: () => void
}

const SEVERITY_LABEL: Record<AuditIssue['severity'], string> = {
  block: 'block',
  warn: 'warn',
  info: 'info',
}

export function AuditCommentCard({
  issue,
  rect,
  isStale,
  isUnplaced,
  locked,
  onResolve,
  onSkip,
}: AuditCommentCardProps) {
  if (typeof document === 'undefined') return null

  const style: React.CSSProperties = rect
    ? {
        top: `${rect.top + rect.height + 8}px`,
        left: `${rect.left}px`,
      }
    : {
        top: '120px',
        right: '24px',
      }

  const node = (
    <div
      className={`rs-audit-card${rect ? '' : ' rs-audit-card--unplaced'}`}
      style={style}
      role="dialog"
      aria-label="审稿批注"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="rs-audit-card-header">
        <span className={`rs-audit-card-severity rs-audit-card-severity-${issue.severity}`}>
          {SEVERITY_LABEL[issue.severity]}
        </span>
        <span className="rs-audit-card-dimension">{issue.dimension}</span>
        <span className="rs-audit-card-status">未解决</span>
      </div>
      {(isStale || isUnplaced) && (
        <div className="rs-audit-card-hints">
          {isStale && <span className="rs-audit-card-hint">基于上次审稿</span>}
          {isUnplaced && <span className="rs-audit-card-hint">无法定位原文</span>}
        </div>
      )}
      <div className="rs-audit-card-body">
        <p className="rs-audit-card-description">{issue.description}</p>
        {issue.suggestion && (
          <p className="rs-audit-card-suggestion">{issue.suggestion}</p>
        )}
        {issue.evidence && (
          <blockquote className="rs-audit-card-evidence">{issue.evidence}</blockquote>
        )}
      </div>
      <div className="rs-audit-card-footer">
        <button type="button" className="rs-audit-card-btn" onClick={onSkip}>
          跳过 → 下一条
        </button>
        <button
          type="button"
          className="rs-audit-card-btn rs-audit-card-btn-resolve"
          onClick={onResolve}
          disabled={locked}
        >
          已解决 ✓
        </button>
      </div>
    </div>
  )

  return createPortal(node, document.body)
}
