import { IconTrash } from '../../icons.js'

interface PurgeConfirmModalProps {
  readonly chapterTitle: string
  readonly emptyVolumeTitles: readonly string[]
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

export function PurgeConfirmModal({
  chapterTitle,
  emptyVolumeTitles,
  onConfirm,
  onCancel,
}: PurgeConfirmModalProps) {
  return (
    <div
      className="ow-draft-guard-scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="ow-draft-guard" role="dialog" aria-modal="true">
        <div className="ow-draft-guard-title">确认清理</div>
        <div className="ow-draft-guard-body">
          <div>将删除章节「{chapterTitle}」。</div>
          {emptyVolumeTitles.length > 0 && (
            <div>并清理空卷：{emptyVolumeTitles.join('、')}。</div>
          )}
        </div>
        <div className="ow-draft-guard-foot">
          <button type="button" className="ow-draft-guard-cancel" onClick={onCancel}>
            取消
          </button>
          <button type="button" className="ow-draft-guard-go" onClick={onConfirm}>
            <IconTrash size={13} aria-hidden="true" /> 删除
          </button>
        </div>
      </div>
    </div>
  )
}
