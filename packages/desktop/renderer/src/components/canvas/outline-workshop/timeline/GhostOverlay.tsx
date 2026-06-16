import { useState, useCallback } from 'react'
import type { OutlinerProposalItem } from '@muses/writing-contracts'

interface GhostOverlayProps {
  readonly proposalId: string
  readonly item: OutlinerProposalItem
  readonly x: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly onAccept: (proposalId: string) => void
  readonly onReject: (proposalId: string) => void
  /**
   * Optional "调整" affordance for re-prompting the Outliner with a
   * tweaked instruction. Hidden when the parent has no handler so the
   * ghost never ships a clickable no-op (Batch 1+2+3 hide-on-undef
   * contract).
   */
  readonly onAdjust?: (proposalId: string) => void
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
  onAccept,
  onReject,
  onAdjust,
}: GhostOverlayProps) {
  const [confirmingDestructive, setConfirmingDestructive] = useState(false)
  const isDestructive = item.destructive

  const handleAccept = useCallback(() => {
    if (!item.canApply) return
    if (isDestructive && !confirmingDestructive) {
      setConfirmingDestructive(true)
      return
    }
    onAccept(proposalId)
  }, [isDestructive, confirmingDestructive, item.canApply, proposalId, onAccept])

  const acceptLabel = confirmingDestructive ? '确认接受' : '接受'
  const cannotApplyTitle = item.canApply ? undefined : item.notes ?? '不可应用'

  return (
    <div
      className={`ow-ghost${isDestructive ? ' destructive' : ''}`}
      style={{ left: x - width / 2, top, width, minHeight: height }}
      onClick={(e) => e.stopPropagation()}
      role="region"
      aria-label={KIND_LABELS[item.kind]}
    >
      <span className="ow-ghost-label">{KIND_LABELS[item.kind] ?? item.kind}</span>

      {item.kind === 'delete' && (
        <div className="ow-ghost-delete-text">建议删除此章</div>
      )}

      <div className="ow-ghost-reason">{item.reason}</div>

      {confirmingDestructive && (
        <div className="ow-ghost-confirm" role="alert">
          确认执行此破坏性操作？
        </div>
      )}

      <div className="ow-ghost-actions">
        <button
          type="button"
          className="ow-ghost-btn accept"
          onClick={handleAccept}
          disabled={!item.canApply}
          title={cannotApplyTitle}
        >
          {acceptLabel}
        </button>
        <button
          type="button"
          className="ow-ghost-btn reject"
          onClick={() => onReject(proposalId)}
        >
          拒绝
        </button>
        {onAdjust && (
          <button
            type="button"
            className="ow-ghost-btn"
            onClick={() => onAdjust(proposalId)}
          >
            调整
          </button>
        )}
      </div>
    </div>
  )
}
