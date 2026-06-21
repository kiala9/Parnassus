import type { OutlinerProposalItem } from '@muses/writing-contracts'

// GhostOverlay degrades from an action surface (accept/reject/adjust)
// to an indicator that opens the unified StagedReviewPanel on click.
// The panel (Task 3) owns the apply/reject/revert flow; the ghost now
// just shows the AI's intent visually and routes the author to the
// review surface. Keeping the destructive + canApply=false visual
// styling so the author sees severity at a glance before clicking in.
//
// Dead-control guard (tuna MED, guardrail #7): onOpenReview is OPTIONAL.
// When absent, the ghost degrades to a non-interactive indicator —
// role=region (not button), no tabIndex, no "点击审查" hint, default
// cursor. This is the honest state before T6 wires the panel open
// handler: the ghost shows the AI's intent but doesn't pretend to be
// clickable. The old hide-on-undef contract for onAdjust carries over
// to the whole card's interactivity.
interface GhostOverlayProps {
  readonly proposalId: string
  readonly item: OutlinerProposalItem
  readonly x: number
  readonly top: number
  readonly width: number
  readonly height: number
  /**
   * Optional: click anywhere on the ghost card opens the
   * StagedReviewPanel for this proposal. The parent (WorkshopScreen)
   * owns the panel open state. When omitted, the ghost renders as a
   * non-interactive indicator (no click handler, no hint, role=region).
   * `| undefined` is explicit for exactOptionalPropertyTypes.
   */
  readonly onOpenReview?: ((proposalId: string) => void) | undefined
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
  const interactive = onOpenReview != null

  const handleClick = interactive
    ? () => {
        onOpenReview!(proposalId)
      }
    : undefined

  const handleKeyDown = interactive
    ? (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpenReview!(proposalId)
        }
      }
    : undefined

  return (
    <div
      className={`ow-ghost${isDestructive ? ' destructive' : ''}${!item.canApply ? ' cannot-apply' : ''}${interactive ? ' interactive' : ' static'}`}
      style={{ left: x - width / 2, top, width, minHeight: height }}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      role={interactive ? 'button' : 'region'}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? `${KIND_LABELS[item.kind] ?? item.kind} — 点击审查` : KIND_LABELS[item.kind] ?? item.kind}
      title={cannotApplyTitle ?? (interactive ? '点击审查 AI 提案' : 'AI 提案（待审查）')}
    >
      <span className="ow-ghost-label">{KIND_LABELS[item.kind] ?? item.kind}</span>

      {item.kind === 'delete' && (
        <div className="ow-ghost-delete-text">建议删除此章</div>
      )}

      <div className="ow-ghost-reason">{item.reason}</div>

      {interactive && <div className="ow-ghost-open-hint">点击审查</div>}
    </div>
  )
}
