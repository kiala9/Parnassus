import type { BoardsView } from './boards-view'

export function ReviewBoard({
  review,
  attemptLabel,
}: {
  review: BoardsView['review']
  attemptLabel: (attemptId: string) => string
}) {
  return (
    <div className="tx-review-board">
      {review.blocks.map((block) => (
        <div key={block.anchorId} className="tx-review-stage">
          <span className="tx-board-agent-chip">{block.agent}</span>
          {block.hasThinking && (
            <span className="tx-audit-card-meta">思考 · {block.thinkingTokens} tok</span>
          )}
        </div>
      ))}
      {review.audits.map((card) => {
        const issues = card.report.issues
        const block = issues.filter((i) => i.severity === 'block').length
        const warn = issues.filter((i) => i.severity === 'warn').length
        const info = issues.filter((i) => i.severity === 'info').length
        const staleLabel =
          card.stale && card.againstAttemptId
            ? `已过期 · ${attemptLabel(card.againstAttemptId)}`
            : null
        return (
          <div key={card.seq} className="tx-audit-card">
            <div className="tx-audit-card-head">
              <span>审计报告 · {issues.length} 项</span>
              {staleLabel && <span className="tx-stale-tag">{staleLabel}</span>}
            </div>
            <div className="tx-audit-card-meta">
              block {block} · warn {warn} · info {info}
            </div>
          </div>
        )
      })}
      {review.blocks.length === 0 && review.audits.length === 0 && (
        <div className="tx-board-placeholder">尚无审读内容</div>
      )}
    </div>
  )
}
