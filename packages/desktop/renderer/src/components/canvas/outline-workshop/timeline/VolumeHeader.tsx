import type { OutlineNode } from '@muses/writing-contracts'
import type { WorkshopMode } from '../workshop-reducer.js'

interface VolumeHeaderProps {
  readonly volume: OutlineNode
  readonly chapterCount: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly mode: WorkshopMode
  readonly onExpandWithAI?: (volumeId: string) => void
  readonly onCertifyVolume?: (volumeId: string) => void
}

export function VolumeHeader({
  volume,
  chapterCount,
  x,
  y,
  width,
  mode,
  onExpandWithAI,
  onCertifyVolume,
}: VolumeHeaderProps) {
  return (
    <div
      className="ow-vol-header"
      style={{ left: x - width / 2, top: y, width }}
    >
      <span className="ow-vol-header-title">{volume.title || volume.id}</span>
      <span className="ow-vol-header-count">{chapterCount} 章</span>
      {mode === 'edit' && (onExpandWithAI || onCertifyVolume) && (
        <div className="ow-vol-header-actions">
          {onExpandWithAI && (
            <button
              type="button"
              className="ow-vol-action ai"
              onClick={() => onExpandWithAI(volume.id)}
            >
              AI 展开本卷
            </button>
          )}
          {onCertifyVolume && (
            <button
              type="button"
              className="ow-vol-action"
              onClick={() => onCertifyVolume(volume.id)}
            >
              认证本卷
            </button>
          )}
        </div>
      )}
    </div>
  )
}
