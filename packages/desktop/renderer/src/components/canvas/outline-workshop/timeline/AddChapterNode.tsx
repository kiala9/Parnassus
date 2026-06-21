interface AddChapterNodeProps {
  readonly x: number
  readonly y: number
  readonly onAddManual?: () => void
  readonly onAddAI?: () => void
  /**
   * D#15: while the chapter-create run this add-slot triggered is in
   * flight, the +/AI affordance is replaced by an in-place spinner ring
   * plus a run-specific label (`runningLabel`, e.g. 「第 26 章生成中…」)
   * so the author's eye stays where they clicked. The bottom AiSpinner
   * remains as a secondary fallback.
   */
  readonly running?: boolean
  readonly runningLabel?: string
}

export function AddChapterNode({ x, y, onAddManual, onAddAI, running, runningLabel }: AddChapterNodeProps) {
  // Running takes priority: WorkshopScreen drops the add handlers during a
  // run (one-run-at-a-time disable), so the spinner branch must render even
  // when no onAddManual/onAddAI is wired — otherwise the spinning add-slot
  // would vanish the moment its own run starts.
  if (running) {
    return (
      <div
        className="ow-add-node ow-add-node-running"
        style={{ position: 'absolute', left: x - 17, top: y - 17 }}
      >
        <div className="ow-add-core ow-add-core-running" aria-hidden="true">
          <span className="ow-ai-spinner-dot" />
        </div>
        {runningLabel && (
          <span className="ow-add-run-label" role="status" aria-live="polite">
            {runningLabel}
          </span>
        )}
      </div>
    )
  }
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
