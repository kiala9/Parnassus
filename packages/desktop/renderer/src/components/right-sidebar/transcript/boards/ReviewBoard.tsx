import type { AuditIssue } from '@muses/writing-contracts'
import type { BoardsView } from './boards-view'

const SEVERITY_CLASS: Record<AuditIssue['severity'], string> = {
  block: 'rev-issue-error',
  warn: 'rev-issue-warn',
  info: 'rev-issue-info',
}

function stampLabel(view: BoardsView, againstAttemptId: string | null): string | null {
  if (!againstAttemptId) return null
  const node = view.prose.attempts.find((a) => a.attemptId === againstAttemptId)
  return node ? `对${node.label}` : againstAttemptId
}

function agentChipLabel(agent: string): string {
  return agent
}

export function ReviewBoard({
  view,
  onJumpToProse,
}: {
  view: BoardsView
  onJumpToProse: (attemptId: string | null, line: number | null) => void
}) {
  const { review } = view

  return (
    <div className="tx-review-board">
      {review.blocks.map((block) => (
        <div key={block.anchorId} className="tx-review-stage">
          <span className="tx-board-agent-chip">{agentChipLabel(block.agent)}</span>
          {block.hasThinking && (
            <span className="tx-audit-card-meta">思考 · {block.thinkingTokens} tok</span>
          )}
          {block.agent === 'auditor-consistency' && (
            <span className="tx-continuity-hint">结果见连续性闸门</span>
          )}
        </div>
      ))}
      {review.audits.map((card) => {
        const stamp = stampLabel(view, card.againstAttemptId)
        return (
          <div
            key={card.seq}
            className={`tx-audit-report${card.stale ? ' is-stale' : ''}`}
          >
            <div className="tx-audit-card-head">
              <span>{stamp ? `审核 · ${stamp}` : '审核'}</span>
              {card.stale && <span className="tx-stale-tag">已过期</span>}
            </div>
            <ul className="rev-issues tx-review-issues">
              {card.report.issues.map((issue) => (
                <li key={issue.id} className={`rev-issue ${SEVERITY_CLASS[issue.severity]}`}>
                  <span className={`rev-issue-chip rev-chip-${issue.severity}`}>{issue.severity}</span>
                  <span className="tx-review-issue-desc">{issue.description}</span>
                  {issue.anchor?.line !== undefined && (
                    <span className="tx-review-issue-line">L{issue.anchor.line}</span>
                  )}
                  {issue.anchor?.line !== undefined && (
                    <button
                      type="button"
                      className="tx-jump-prose"
                      onClick={() => onJumpToProse(card.againstAttemptId, issue.anchor?.line ?? null)}
                    >
                      跳正文
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {review.blocks.length === 0 && review.audits.length === 0 && (
        <div className="tx-board-placeholder">尚无审读内容</div>
      )}
    </div>
  )
}
