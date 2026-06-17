import type { OutlinerProposalItem } from '@muses/writing-contracts'

// GhostOverlay degrades from an action surface (accept/reject/adjust)
// to an indicator that opens the unified StagedReviewPanel on click.
// The panel (Task 3) owns the apply/reject/revert flow; the ghost now
// just shows the AI's intent visually and routes the author to the
// review surface. Keeping the destructive + canApply=false visual
// styling so the author sees severity at a glance before clicking in.
interface GhostOverlayProps {
  readonly proposalId: string
  readonly item: OutlinerProposalItem
  readonly x: number
  readonly top: number
  readonly width: number
  readonly height: number
  /**
   * Click anywhere on the ghost card opens the StagedReviewPanel for
   * this proposal. The parent (WorkshopScreen) owns the panel open
   * state; the ghost just signals which proposal to review.
   */
  readonly onOpenReview: (proposalId: string) => void
}

const KIND_LABELS: Record<OutlinerProposalItem['kind'], string> = {
  create: 'AI 建议新章',
  update: 'AI 建议修改',
  delete: 'AI 建议删除',
  move: 'AI 建议移动',
}

export function GhostOverlay({
  proposalId,
  item,
  x,
  top,
  width,
  height,
  onOpenReview,
}: GhostOverlayProps) {
  const isDestructive = item.destructive
  // canApply=false is a UI hint (guardrail #3): the ghost still shows
  // (so the author sees the AI's intent) but carries a muted/disabled
  // visual so it's clear the item can't be applied as-is. The actual
  // apply-time validation lives in the core; this is a pre-glance hint.
  const cannotApplyTitle = item.canApply ? undefined : item.notes ?? '不可应用'

  return (
    <div
      className={`ow-ghost${isDestructive ? ' destructive' : ''}${!item.canApply ? ' cannot-apply' : ''}`}
      style={{ left: x - width / 2, top, width, minHeight: height }}
      onClick={() => {
        onOpenReview(proposalId)
      }}
      role="button"
      tabIndex={0}
      aria-label={`${KIND_LABELS[item.kind] ?? item.kind} — 点击审查`}
      title={cannotApplyTitle ?? '点击审查 AI 提案'}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpenReview(proposalId)
        }
      }}
    >
      <span className="ow-ghost-label">{KIND_LABELS[item.kind] ?? item.kind}</span>

      {item.kind === 'delete' && (
        <div className="ow-ghost-delete-text">建议删除此章</div>
      )}

      <div className="ow-ghost-reason">{item.reason}</div>

      <div className="ow-ghost-open-hint">点击审查</div>
    </div>
  )
}
