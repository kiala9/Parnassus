import type { AuditIssue } from '@muses/writing-contracts'
import { StageStatusBadge } from './StageStatusBadge'
import type { BoardsView, ReviewAuditCard, StageBlock } from './boards-view'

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

/**
 * Chronological timeline: stage blocks and audit reports interleaved by
 * run-relative time, so consecutive extract→reconcile→audit rounds read
 * top-to-bottom and each report sits right after the round that produced
 * it (boss feedback 2026-06-10: grouped layout made rounds indistinguishable).
 */
type TimelineItem =
  | { kind: 'block'; t: number; block: StageBlock }
  | { kind: 'audit'; t: number; card: ReviewAuditCard; round: number }

function buildTimeline(view: BoardsView): TimelineItem[] {
  const items: TimelineItem[] = [
    ...view.review.blocks.map((block): TimelineItem => ({ kind: 'block', t: block.t, block })),
    ...view.review.audits.map((card, index): TimelineItem => ({
      kind: 'audit',
      t: card.seq,
      card,
      round: index + 1,
    })),
  ]
  return items.sort((a, b) => a.t - b.t)
}

/**
 * Chunk the timeline into visual rounds: each extractor stage opens a new
 * extract→reconcile→audit cycle (boss feedback 2026-06-10: the flat
 * interleaved list still read as one undifferentiated stream).
 */
function groupRounds(items: TimelineItem[]): TimelineItem[][] {
  const rounds: TimelineItem[][] = []
  let current: TimelineItem[] = []
  for (const item of items) {
    if (item.kind === 'block' && item.block.agent === 'extractor' && current.length > 0) {
      rounds.push(current)
      current = []
    }
    current.push(item)
  }
  if (current.length > 0) rounds.push(current)
  return rounds
}

export function ReviewBoard({
  view,
  live = false,
  onJumpToProse,
}: {
  view: BoardsView
  live?: boolean
  onJumpToProse: (attemptId: string | null, line: number | null) => void
}) {
  const timeline = buildTimeline(view)
  const rounds = groupRounds(timeline)
  // Number only extractor-led cycles; a legacy/preamble group keeps the
  // audit card's own 第 N 轮审核 label instead of a group header.
  let extractorRound = 0
  const groups = rounds.map((items) => {
    const led = items[0]?.kind === 'block' && items[0].block.agent === 'extractor'
    extractorRound += led ? 1 : 0
    return { items, headerRound: led ? extractorRound : null }
  })

  return (
    <div className="tx-review-board">
      {groups.map(({ items: roundItems, headerRound }, roundIdx) => (
      <section className="tx-review-round" key={roundIdx}>
      {headerRound !== null && (
        <header className="tx-review-round-head">第 {headerRound} 轮</header>
      )}
      {roundItems.map((item) => {
        if (item.kind === 'block') {
          const block = item.block
          return (
            <div key={block.anchorId} className="tx-review-stage">
              <span className="tx-board-agent-chip">{agentChipLabel(block.agent)}</span>
              <StageStatusBadge
                running={block.running}
                live={live}
                activitySignal={block.thinkingTokens + block.textLines.length}
              />
              {block.hasThinking && (
                <span className="tx-audit-card-meta">思考 · {block.thinkingTokens} tok</span>
              )}
              {block.agent === 'auditor-consistency' && (
                <span className="tx-continuity-hint">结果见连续性闸门</span>
              )}
            </div>
          )
        }
        const { card, round } = item
        const stamp = stampLabel(view, card.againstAttemptId)
        return (
          <div
            key={card.seq}
            className={`tx-audit-report${card.stale ? ' is-stale' : ''}`}
          >
            <div className="tx-audit-card-head">
              {/* inside a numbered round group the round prefix is redundant */}
              <span>{headerRound !== null ? '审核' : `第 ${round} 轮审核`}{stamp ? ` · ${stamp}` : ''}</span>
              {card.stale && <span className="tx-stale-tag">已过期</span>}
            </div>
            {card.report.issues.length === 0 ? (
              <div className="tx-audit-empty">本轮无任何评论</div>
            ) : (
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
            )}
          </div>
        )
      })}
      </section>
      ))}
      {timeline.length === 0 && (
        <div className="tx-board-placeholder">尚无审读内容</div>
      )}
    </div>
  )
}
