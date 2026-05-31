import type { MouseEvent } from 'react'
import type { RendererEvents } from '../../../../shared/ipc-contract'

export type AuditReport = RendererEvents['event:revise-gate-pending']['auditReport']

export interface ReviseGateProps {
  auditReport: AuditReport
  onResolve: (action: 'skip' | 'run') => void
  onOpenComments?: () => void
}

type IssueLevel = 'info' | 'warn' | 'error' | 'default'

interface ParsedIssue {
  level: IssueLevel
  text: string
}

function parseIssue(raw: string): ParsedIssue {
  const m = raw.match(/^\[(info|warn|error)\]\s*/i)
  if (!m) return { level: 'default', text: raw }
  return { level: m[1]!.toLowerCase() as IssueLevel, text: raw.slice(m[0].length) }
}

export function ReviseGate({ auditReport, onResolve, onOpenComments }: ReviseGateProps) {
  const openComments = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onOpenComments) return
    event.preventDefault()
    onOpenComments()
  }

  return (
    <section className="rev-gate" aria-label="Revise decision">
      <h4 className="rev-title">
        Audit 完成 · 共 {auditReport.totalIssues} 个 issue
      </h4>
      {auditReport.totalIssues > 0 && (
        <a className="rev-comments-link" href="#stage-writing" onClick={openComments}>
          查看 Writer 输出评论
        </a>
      )}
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
            .map((iss, i) => {
              const { level, text } = parseIssue(iss)
              return (
                <li key={i} className={`rev-issue rev-issue-${level}`}>
                  {level !== 'default' && (
                    <span className="rev-issue-chip">{level}</span>
                  )}
                  <span>{text}</span>
                </li>
              )
            })}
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
