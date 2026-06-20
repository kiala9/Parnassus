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
  // Volume expansion state (set by AI 展开本卷): a 'complete' volume is fully
  // outlined — show a neutral 已展开 chip and drop the expand action (its
  // timeline divider is the 休止符). Everything else (expanding / unset)
  // reads as 待展开 and keeps the expand affordance.
  const complete = volume.expansion === 'complete'
  return (
    <div className="ow-vol-header" style={{ left: x - width / 2, top: y, width }}>
      <span className="ow-vol-header-title">{volume.title || volume.id}</span>
      <span className="ow-vol-header-count">{chapterCount} 章</span>
      <span className={`ow-vol-state ${complete ? 'done' : 'todo'}`}>
        {complete ? '已展开' : '待展开'}
      </span>
      {onExpandWithAI && !complete && (
        <div className="ow-vol-header-actions">
          <button type="button" className="ow-vol-action ai" onClick={() => onExpandWithAI(volume.id)}>
            AI 展开本卷
          </button>
        </div>
      )}
    </div>
  )
}
