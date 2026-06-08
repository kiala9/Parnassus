import type { AuditIssue } from '@muses/writing-contracts'
import { SEVERITY_LABEL } from './audit-severity-label'

interface AuditCommentCardProps {
  issue: AuditIssue
  placement: 'embed' | 'unplaced'
  isStale?: boolean
  onResolve: () => void
  onSkip?: () => void
}

export function AuditCommentCard({
  issue,
  placement,
  isStale,
  onResolve,
  onSkip,
}: AuditCommentCardProps) {
  return (
    <div
      className={`rs-audit-card rs-audit-card--${placement}`}
      role="article"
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
      {(isStale || placement === 'unplaced') && (
        <div className="rs-audit-card-hints">
          {isStale && <span className="rs-audit-card-hint">基于上次审稿</span>}
          {placement === 'unplaced' && <span className="rs-audit-card-hint">无法定位原文</span>}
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
        {onSkip && (
          <button type="button" className="rs-audit-card-btn" onClick={onSkip}>
            跳过
          </button>
        )}
        <button
          type="button"
          className="rs-audit-card-btn rs-audit-card-btn-resolve"
          onClick={onResolve}
        >
          已解决 ✓
        </button>
      </div>
    </div>
  )
}
