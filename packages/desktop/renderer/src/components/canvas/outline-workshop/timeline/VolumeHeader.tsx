import { useState } from 'react'
import type { OutlineNode } from '@muses/writing-contracts'
import { IconSave } from '../../../icons.js'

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
  /**
   * Ship 3: edit the volume's targetChapterCount. When wired, the M/N
   * denominator (N) becomes a clickable button that opens a small
   * popover with a number input + save. When absent, N renders as a
   * plain span (degraded — no empty shell).
   */
  readonly onEditTarget?: (volumeId: string, next: number) => void
}

export function VolumeHeader({ volume, chapterCount, x, y, width, onExpandWithAI, running, onAbort, onEditTarget }: VolumeHeaderProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  // Volume expansion state (set by AI 展开本卷): a 'complete' volume is fully
  // outlined — show a neutral 已展开 chip and drop the expand action (its
  // timeline divider is the 休止符). Everything else (expanding / unset)
  // reads as 待展开 and keeps the expand affordance.
  const complete = volume.expansion === 'complete'
  const title = volume.title || volume.id
  const target = volume.targetChapterCount
  const pct = target && target > 0 ? Math.min(100, Math.round((chapterCount / target) * 100)) : 0

  const close = () => setEditing(false)
  const openEditor = () => {
    // Re-clicking N while the popover is open toggles it shut.
    if (editing) {
      setEditing(false)
      return
    }
    setDraft(String(target ?? ''))
    setEditing(true)
  }
  const save = () => {
    const n = Number(draft)
    if (Number.isFinite(n) && n > 0) {
      onEditTarget?.(volume.id, n)
    }
    setEditing(false)
  }

  return (
    <div className="ow-vol-header" style={{ left: x - width / 2, top: y, minWidth: width }}>
      <span className="ow-vol-header-title">{title}</span>
      <span className="ow-vol-header-mn">
        {onEditTarget ? (
          <button
            type="button"
            className="ow-vol-mn-nums ow-vol-mn-target"
            aria-label="编辑本卷目标章数"
            onClick={openEditor}
            {...(editing ? { style: { position: 'relative' as const, zIndex: 31 } } : {})}
          >
            {chapterCount} / {target ?? '—'} 章
          </button>
        ) : (
          <span className="ow-vol-mn-nums">{chapterCount} / {target ?? '—'} 章</span>
        )}
        {target && target > 0 && (
          <span className="ow-vol-mn-bar" aria-hidden="true">
            <i style={{ width: `${pct}%` }} />
          </span>
        )}
      </span>
      {editing && onEditTarget && (
        <>
          {/* Outside-click catcher: mousedown beats the input's blur so a
              stray click anywhere dismisses the popover (no save). */}
          <div className="ow-vol-mn-backdrop" aria-hidden="true" onMouseDown={close} />
          <div
            className="ow-vol-mn-popover"
            role="dialog"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                close()
              } else if (e.key === 'Enter') {
                e.preventDefault()
                save()
              }
            }}
          >
            <div className="ow-vol-mn-popover-label">改本卷目标章数</div>
            <div className="ow-vol-mn-popover-row">
              <input
                type="number"
                className="ow-vol-mn-input"
                role="spinbutton"
                min={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                autoFocus
              />
              <span className="ow-vol-mn-popover-unit">章</span>
              <button
                type="button"
                className="ow-vol-mn-save"
                aria-label="存"
                onClick={save}
              >
                <IconSave />
              </button>
            </div>
          </div>
        </>
      )}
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
