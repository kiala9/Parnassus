interface AddChapterNodeProps {
  readonly x: number
  readonly y: number
  readonly onAddManual?: () => void
  readonly onAddAI?: () => void
}

export function AddChapterNode({ x, y, onAddManual, onAddAI }: AddChapterNodeProps) {
  if (!onAddManual && !onAddAI) return null
  return (
    <div className="ow-add-node" style={{ position: 'absolute', left: x - 17, top: y - 17 }}>
      <div className="ow-add-core" aria-hidden="true">+</div>
      {onAddManual && (
        <button type="button" className="ow-add-pill ow-add-pill-top" onClick={onAddManual}>
          ＋ 手动新章
        </button>
      )}
      {onAddAI && (
        <button type="button" className="ow-add-pill ow-add-pill-bot ai" onClick={onAddAI}>
          ✦ AI 起本节
        </button>
      )}
    </div>
  )
}
