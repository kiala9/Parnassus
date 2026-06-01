import type { MouseEvent } from 'react'
import type { RendererEvents } from '../../../../shared/ipc-contract'

export type AuditReport = RendererEvents['event:revise-gate-pending']['auditReport']

export interface ReviseGateProps {
  auditReport: AuditReport
  onResolve: (action: 'skip' | 'run' | 'revert' | 'revert-best') => void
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

  // revise-loop v2: pass/fail verdict + severity breakdown + trend vs the
  // previous round. `prev` is present from the 2nd gate onward.
  const blockCount = auditReport.severityCounts?.block ?? 0
  const prev = auditReport.prev
  const canRevert = prev !== undefined
  // "回到最优稿": present only when an earlier round outscored the current one.
  const best = auditReport.best
  const canRevertBest = best !== undefined
  const worse =
    prev !== undefined &&
    (blockCount > prev.blockCount || auditReport.overallScore < prev.overallScore)

  return (
    <section className="rev-gate" aria-label="Revise decision">
      <h4 className="rev-title">
        <span
          className={`rev-verdict ${auditReport.passed ? 'rev-verdict-pass' : 'rev-verdict-fail'}`}
        >
          {auditReport.passed ? '✓ 通过 · 无硬伤' : `✗ 未通过 · ${blockCount} 硬伤`}
        </span>
        <span className="rev-score">
          {auditReport.overallScore} 分 · 共 {auditReport.totalIssues} 个 issue
        </span>
      </h4>

      {prev !== undefined && (
        <p className={`rev-trend${worse ? ' rev-trend-worse' : ''}`}>
          {worse ? '本轮改稿后审稿变差：' : '本轮：'}
          {prev.overallScore} → {auditReport.overallScore} 分 · 硬伤 {prev.blockCount} →{' '}
          {blockCount}
        </p>
      )}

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
        {(canRevert || canRevertBest) && (
          <div className="rev-actions-left">
            {canRevert && (
              <button
                type="button"
                className={`rev-revert${worse ? ' rev-revert-strong' : ''}`}
                onClick={() => onResolve('revert')}
              >
                回到上一稿
              </button>
            )}
            {canRevertBest && (
              <button
                type="button"
                className="rev-revert rev-revert-best"
                onClick={() => onResolve('revert-best')}
              >
                回到最优稿 · {best!.overallScore}分
              </button>
            )}
          </div>
        )}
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
