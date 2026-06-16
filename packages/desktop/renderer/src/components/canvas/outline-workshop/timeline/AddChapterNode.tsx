import type { WorkshopMode } from '../workshop-reducer.js'

interface AddChapterNodeProps {
  readonly x: number
  readonly y: number
  readonly mode: WorkshopMode
  readonly onAddManual?: () => void
  readonly onAddAI?: () => void
}

export function AddChapterNode({
  x,
  y,
  mode,
  onAddManual,
  onAddAI,
}: AddChapterNodeProps) {
  if (mode === 'edit') {
    // Edit mode exposes both lanes: a manual node plus an AI scaffold.
    // Each button stays hide-on-undef so an unwired affordance never
    // ships as a dead control (Batch 1 + 2 contract).
    if (!onAddManual && !onAddAI) return null
    return (
      <div className="ow-add-split" style={{ left: x - 90, top: y - 14 }}>
        {onAddManual && (
          <button
            type="button"
            className="ow-add-split-btn"
            onClick={onAddManual}
          >
            + 新建节点
          </button>
        )}
        {onAddAI && (
          <button
            type="button"
            className="ow-add-split-btn ai"
            onClick={onAddAI}
          >
            AI 起本节
          </button>
        )}
      </div>
    )
  }

  if (!onAddManual) return null
  return (
    <div
      className="ow-tl-add"
      style={{ position: 'absolute', left: x - 17, top: y - 17 }}
    >
      <button
        type="button"
        className="ow-tl-add-btn"
        title="追加章节"
        aria-label="追加章节"
        onClick={onAddManual}
      >
        +
      </button>
    </div>
  )
}
