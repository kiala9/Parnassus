import type { AuditIssue } from '@muses/writing-contracts'
import { StageStatusBadge } from './StageStatusBadge'
import type { BoardsView, ReviewAuditCard, StageBlock } from './boards-view'
import { ReviseGatePicker, type ReviseGatePayload } from './ReviseGatePicker'
import { AttemptActivityBar } from './AttemptActivityBar'
import type { ActivityState } from './activity-state'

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
 * Component 5 v4 layout: extraction is a background chain (off the audit
 * cadence), so its stage chips live in a dedicated 后台抽取 strip below the
 * audit stream. The audit stream itself groups per auditor pass — keying
 * rounds on extractor chips (the v3 cycle shape) dumped every audit card
 * of a v4 run into one giant 第 1 轮 (ch27 feedback 2026-06-12).
 */
type TimelineItem =
  | { kind: 'block'; t: number; block: StageBlock }
  | { kind: 'audit'; t: number; card: ReviewAuditCard }

const EXTRACTION_STAGES: ReadonlySet<string> = new Set(['extracting', 'reconciling'])

function buildAuditTimeline(view: BoardsView): TimelineItem[] {
  const items: TimelineItem[] = [
    ...view.review.blocks
      .filter((block) => !EXTRACTION_STAGES.has(block.stage))
      .map((block): TimelineItem => ({ kind: 'block', t: block.t, block })),
    ...view.review.audits.map((card): TimelineItem => ({ kind: 'audit', t: card.seq, card })),
  ]
  return items.sort((a, b) => a.t - b.t)
}

/**
 * One round per reported auditor pass: an 'auditor' block opens a group; its report
 * (and any concurrent sidecar block) rides along. A report with no auditor
 * block of its own (legacy / synthesized targeted audits) opens its own
 * group, so every card always sits under a numbered 第 N 轮审核 header.
 */
function groupAuditRounds(items: TimelineItem[]): TimelineItem[][] {
  const rounds: TimelineItem[][] = []
  let current: TimelineItem[] = []
  const close = (): void => {
    if (current.length > 0) rounds.push(current)
    current = []
  }
  for (const item of items) {
    if (item.kind === 'block' && item.block.agent === 'auditor') {
      // A pass that never produced a report (provider error → staged →
      // retry) must not consume a round number: only close the group when
      // it already holds this round's report.
      if (current.some((i) => i.kind === 'audit')) close()
      current.push(item)
    } else if (item.kind === 'audit') {
      if (current.some((i) => i.kind === 'audit')) close()
      current.push(item)
    } else {
      current.push(item)
    }
  }
  close()
  return rounds
}

export function ReviewBoard({
  view,
  live = false,
  onJumpToProse,
  reviseGate,
  activity,
}: {
  view: BoardsView
  live?: boolean
  onJumpToProse: (attemptId: string | null, line: number | null) => void
  reviseGate?: ReviseGatePayload | undefined
  /** TBO Ship2 B5: live activity state, passed only when review is the live board. */
  activity?: ActivityState | null
}) {
  const timeline = buildAuditTimeline(view)
  const groups = groupAuditRounds(timeline)
  const extractionBlocks = view.review.blocks
    .filter((block) => EXTRACTION_STAGES.has(block.stage))
    .sort((a, b) => a.t - b.t)

  const renderBlock = (block: StageBlock) => (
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

  return (
    <div className="tx-review-board">
      {groups.map((roundItems, roundIdx) => (
      <section className="tx-review-round" key={roundIdx}>
      <header className="tx-review-round-head">第 {roundIdx + 1} 轮审核</header>
      {roundItems.map((item) => {
        if (item.kind === 'block') {
          return renderBlock(item.block)
        }
        const { card } = item
        if (reviseGate && card.seq === reviseGate.currentAuditSeq) {
          return (
            <ReviseGatePicker
              key={card.seq}
              runId={view.runId}
              auditReport={reviseGate.payload.auditReport}
              reviseIssues={reviseGate.payload.reviseIssues}
              againstAttemptId={card.againstAttemptId}
              resolveRevise={reviseGate.resolveRevise}
              onJumpToProse={reviseGate.onJumpToProse}
              issues={card.report.issues}
              continuitySettled={reviseGate.payload.continuitySettled}
              smallCa={reviseGate.payload.smallCa}
              continuityGatePending={reviseGate.continuityGatePending}
            />
          )
        }
        const stamp = stampLabel(view, card.againstAttemptId)
        return (
          <div
            key={card.seq}
            className={`tx-audit-report${card.stale ? ' is-stale' : ''}`}
          >
            <div className="tx-audit-card-head">
              {/* the group header carries the round number */}
              <span>审核{stamp ? ` · ${stamp}` : ''}</span>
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
                    {/* TBO Ship1 B2: evidence computeAnchor could not locate
                        in the chapter — low confidence, issue kept. */}
                    {issue.anchor?.matchQuality === 'none' && (
                      <span className="card-badge card-badge--neutral">证据未锚定</span>
                    )}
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
      {live && <AttemptActivityBar activity={activity ?? null} />}
      {extractionBlocks.length > 0 && (
        <section className="tx-review-extraction">
          <header className="tx-review-extraction-head">事实抽取 · 后台</header>
          {extractionBlocks.map(renderBlock)}
        </section>
      )}
      {timeline.length === 0 && extractionBlocks.length === 0 && (
        <div className="tx-board-placeholder">尚无审读内容</div>
      )}
    </div>
  )
}
