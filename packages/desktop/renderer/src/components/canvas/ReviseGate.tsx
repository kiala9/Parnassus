import type { RendererEvents } from '../../../../shared/ipc-contract'

export type AuditReport = RendererEvents['event:revise-gate-pending']['auditReport']

export interface ReviseGateProps {
  auditReport: AuditReport
  onResolve: (action: 'skip' | 'run') => void
}

export function ReviseGate({ auditReport, onResolve }: ReviseGateProps) {
  return (
    <section className="rev-gate" aria-label="Revise decision">
      <h4 className="rev-title">
        Audit 完成 · 共 {auditReport.totalIssues} 个 issue
      </h4>
      <ul className="rev-modules">
        {auditReport.moduleResults.map((m) => (
          <li
            key={m.module}
            className={m.passed ? 'rev-mod-ok' : 'rev-mod-fail'}
          >
            <span className="rev-mod-name">{m.module}</span>
            <span className="rev-mod-count">
              {m.passed ? '✓' : `⚠ ${m.issueCount}`}
            </span>
          </li>
        ))}
      </ul>
      {auditReport.totalIssues > 0 && (
        <ul className="rev-issues">
          {auditReport.moduleResults
            .flatMap((m) => m.topIssues)
            .slice(0, 5)
            .map((iss, i) => (
              <li key={i}>{iss}</li>
            ))}
        </ul>
      )}
      <div className="rev-actions">
        <button
          type="button"
          className="rev-accept"
          onClick={() => onResolve('skip')}
        >
          接受现稿
        </button>
        <button
          type="button"
          className="rev-run"
          onClick={() => onResolve('run')}
        >
          运行 Revise
        </button>
      </div>
    </section>
  )
}
