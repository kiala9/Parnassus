import type { OutlineNode } from '@muses/writing-contracts'

interface VolumeHeaderProps {
  readonly volume: OutlineNode
  readonly chapterCount: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly onExpandWithAI?: (volumeId: string) => void
  /**
   * D#15: while THIS volume's expand run is in flight, the "AI 展开本卷"
   * button becomes an in-place spinner ring + 「{卷名}展开中…」 label so
   * the author's eye stays on the button they clicked. Threaded
   * per-volume from WorkshopScreen via the active-run ref (mode ===
   * 'volume-expand' && run.volumeId === volume.id).
   */
  readonly running?: boolean
  /**
   * Fix 3: abort the in-flight volume-expand run. When wired, the running
   * expand button exposes a hover-revealed 「中止」 popup that calls this
   * handler (= outlinerRun.cancelRun). The button stays in the DOM while
   * running so it's unit-testable; CSS reveals it on hover only.
   */
  readonly onAbort?: () => void
}

export function VolumeHeader({ volume, chapterCount, x, y, width, onExpandWithAI, running, onAbort }: VolumeHeaderProps) {
  // Volume expansion state (set by AI 展开本卷): a 'complete' volume is fully
  // outlined — show a neutral 已展开 chip and drop the expand action (its
  // timeline divider is the 休止符). Everything else (expanding / unset)
  // reads as 待展开 and keeps the expand affordance.
  const complete = volume.expansion === 'complete'
  const title = volume.title || volume.id
  return (
    <div className="ow-vol-header" style={{ left: x - width / 2, top: y, width }}>
      <span className="ow-vol-header-title">{title}</span>
      <span className="ow-vol-header-count">{chapterCount} 章</span>
      <span className={`ow-vol-state ${complete ? 'done' : 'todo'}`}>
        {complete ? '已展开' : '待展开'}
      </span>
      {/* Running takes priority: WorkshopScreen drops onExpandWithAI during a
          run (one-run-at-a-time disable), so the in-place spinner must render
          even when the handler is absent — otherwise the spinning expand
          button would vanish the moment its own run starts. A 'complete'
          volume never expands, so it never spins. */}
      {!complete && running && (
        <div className="ow-vol-header-actions ow-vol-header-actions-running">
          <span className="ow-vol-action ai ow-vol-action-running" role="status" aria-live="polite">
            <span className="ow-ai-spinner-dot" aria-hidden="true" />
            {`${title}展开中…`}
          </span>
          {onAbort && (
            <button
              type="button"
              className="ow-run-abort"
              onClick={onAbort}
              title="中止展开"
            >
              中止
            </button>
          )}
        </div>
      )}
      {onExpandWithAI && !complete && !running && (
        <div className="ow-vol-header-actions">
          <button type="button" className="ow-vol-action ai" onClick={() => onExpandWithAI(volume.id)}>
            AI 展开本卷
          </button>
        </div>
      )}
    </div>
  )
}
