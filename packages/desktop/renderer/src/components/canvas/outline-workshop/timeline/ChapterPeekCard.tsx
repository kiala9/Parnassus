import type { OutlineNode } from '@muses/writing-contracts'

interface ChapterPeekCardProps {
  readonly node: OutlineNode
  readonly x: number
  readonly top: number
  readonly cardHeight: number
  readonly onGoKanban?: () => void
}

export function ChapterPeekCard({ node, x, top, cardHeight, onGoKanban }: ChapterPeekCardProps) {
  const conflictBeat = node.synopsis.beats.find((b) => b.kind === 'conflict')

  return (
    <div
      className="ow-peek"
      style={{ left: x - 138, top: top + cardHeight + 14 }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="ow-peek-head">
        <span className="ow-peek-num">第 {node.pipelineChapter ?? '?'} 章</span>
        <span className="ow-peek-name">{node.title}</span>
      </div>
      <p className="ow-peek-summary">
        {conflictBeat?.text || node.synopsis.summary || '暂无摘要'}
      </p>
      {/* T6b: toto .more's foot row (word count + 前往看板). No rating (★) or
          prev/next (◀▶▶) — neither has a real data source or handler here. */}
      <div className="ow-peek-foot">
        <span className="ow-peek-words">
          字数 <b>{node.wordCount.toLocaleString()}</b>
        </span>
        {onGoKanban && (
          <button type="button" className="ow-peek-action" onClick={onGoKanban}>
            前往看板
          </button>
        )}
      </div>
    </div>
  )
}
