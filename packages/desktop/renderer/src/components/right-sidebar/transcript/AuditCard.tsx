import type { AuditIssue, Severity } from '@muses/writing-contracts'

const HAZARD_CLASS: Record<Severity, string> = {
  block: 'tx-pill-block',
  warn: 'tx-pill-warn',
  info: 'tx-pill-info',
}

export function AuditCard({ issue }: { issue: AuditIssue }) {
  return (
    <div className="tx-audit-card">
      <div className="tx-audit-pills">
        <span className={`tx-pill ${HAZARD_CLASS[issue.severity]}`}>{issue.severity}</span>
        {issue.dimension && <span className="tx-pill tx-pill-dim">{issue.dimension}</span>}
      </div>
      <div className="tx-audit-comment">{issue.description}</div>
      {issue.suggestion && <div className="tx-audit-suggestion">{issue.suggestion}</div>}
    </div>
  )
}
