import { useState } from 'react'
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
export type TimelineItem =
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

/** TBO Ship5 T3 (kole Y1 generalized): current = the round holding
 *  currentAuditSeq and everything after it; on a LIVE run any round holding a
 *  running block is current too — an in-flight auditor (report not landed,
 *  seq misses) or a post-gate reviser pass must not fold into history and
 *  hide live activity. Everything before the cut is 审核历史. */
export function splitRounds(
  groups: TimelineItem[][],
  currentAuditSeq: number | null,
  live: boolean,
): { history: TimelineItem[][]; current: TimelineItem[][] } {
  let cut = groups.findIndex((g) =>
    g.some((i) => i.kind === 'audit' && i.card.seq === currentAuditSeq),
  )
  if (live) {
    const runningIdx = groups.findIndex((g) =>
      g.some((i) => i.kind === 'block' && i.block.running),
    )
    if (runningIdx >= 0 && (cut < 0 || runningIdx < cut)) cut = runningIdx
  }
  if (cut < 0) return { history: groups, current: [] }
  return { history: groups.slice(0, cut), current: groups.slice(cut) }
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
  const { history, current } = splitRounds(groups, reviseGate?.currentAuditSeq ?? null, live)
  // TBO Ship5 T3: 审核历史 folds closed by default; only current rounds spread.
  const [historyOpen, setHistoryOpen] = useState(false)
  // TBO Ship5 T4: extraction chips fold into a one-line strip (degraded copy —
  // no entity-count contract field exists; 段 = stage blocks, stays honest).
  const [extractionOpen, setExtractionOpen] = useState(false)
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

  const renderRound = (roundItems: TimelineItem[], roundIdx: number) => (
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
  )

  return (
    <div className="tx-review-board">
      {current.map((roundItems, i) => renderRound(roundItems, history.length + i))}
      {live && <AttemptActivityBar activity={activity ?? null} />}
      {history.length > 0 && (
        <section className="vdk-history">
          <button
            type="button"
            className="vdk-history-head"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((o) => !o)}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            <span>审核历史（本章共 {history.length} 条）</span>
            <svg className={`vdk-history-chev${historyOpen ? ' is-open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {historyOpen && history.map((roundItems, i) => renderRound(roundItems, i))}
        </section>
      )}
      {extractionBlocks.length > 0 && (
        <section className="tx-review-extraction vdk-extract">
          <button
            type="button"
            className="vdk-history-head"
            aria-expanded={extractionOpen}
            onClick={() => setExtractionOpen((o) => !o)}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21.801 10A10 10 0 1 1 17 3.335" />
              <path d="m9 11 3 3L22 4" />
            </svg>
            <span>
              事实抽取 · {extractionBlocks.some((b) => b.running) ? '进行中' : '完成'} · {extractionBlocks.length} 段
            </span>
            <svg className={`vdk-history-chev${extractionOpen ? ' is-open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {extractionOpen && extractionBlocks.map(renderBlock)}
        </section>
      )}
      {timeline.length === 0 && extractionBlocks.length === 0 && (
        <div className="tx-board-placeholder">尚无审读内容</div>
      )}
    </div>
  )
}
