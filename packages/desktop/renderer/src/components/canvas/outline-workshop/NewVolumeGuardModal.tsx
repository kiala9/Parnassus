import { useState } from 'react'

interface NewVolumeGuardModalProps {
  readonly lastVolumeTitle: string
  readonly nextChapterLabel: string
  readonly onNewVolume: (targetChapterCount: number) => void
  readonly onSameVolume: () => void
  readonly onCancel: () => void
}

export function NewVolumeGuardModal({
  lastVolumeTitle,
  nextChapterLabel,
  onNewVolume,
  onSameVolume,
  onCancel,
}: NewVolumeGuardModalProps) {
  const [target, setTarget] = useState(40)
  return (
    <div
      className="ow-draft-guard-scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="ow-draft-guard" role="dialog" aria-modal="true">
        <div className="ow-draft-guard-title">本卷已休止</div>
        <div className="ow-draft-guard-body">
          「{lastVolumeTitle}」已标记展开完成。接下来的「{nextChapterLabel}」要开新卷,还是仍加到本卷?
        </div>
        <div className="ow-draft-guard-target">
          <span className="ow-draft-guard-target-label">目标章数</span>
          <input
            type="number"
            className="ow-draft-guard-target-input"
            value={target}
            onChange={(e) => setTarget(Number(e.target.value))}
            min={1}
          />
          <span className="ow-draft-guard-target-unit">章</span>
        </div>
        <div className="ow-draft-guard-foot">
          <button type="button" className="ow-draft-guard-cancel" onClick={onCancel}>
            取消
          </button>
          <button type="button" className="ow-draft-guard-cancel" onClick={onSameVolume}>
            仍加到本卷
          </button>
          <button type="button" className="ow-draft-guard-go" onClick={() => onNewVolume(target)}>
            ✦ 起新卷
          </button>
        </div>
      </div>
    </div>
  )
}
