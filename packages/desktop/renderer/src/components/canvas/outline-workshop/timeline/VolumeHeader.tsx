import type { OutlineNode } from '@muses/writing-contracts'

interface VolumeHeaderProps {
  readonly volume: OutlineNode
  readonly chapterCount: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly onExpandWithAI?: (volumeId: string) => void
}

export function VolumeHeader({ volume, chapterCount, x, y, width, onExpandWithAI }: VolumeHeaderProps) {
  return (
    <div className="ow-vol-header" style={{ left: x - width / 2, top: y, width }}>
      <span className="ow-vol-header-title">{volume.title || volume.id}</span>
      <span className="ow-vol-header-count">{chapterCount} 章</span>
      {onExpandWithAI && (
        <div className="ow-vol-header-actions">
          <button type="button" className="ow-vol-action ai" onClick={() => onExpandWithAI(volume.id)}>
            AI 展开本卷
          </button>
        </div>
      )}
    </div>
  )
}
