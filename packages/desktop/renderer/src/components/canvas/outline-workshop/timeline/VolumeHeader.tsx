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
   * Ship 3: edit the volume's targetChapterCount. When wired, the M/N
   * denominator (N) becomes a clickable button that opens a small
   * popover with a number input + save. When absent, N renders as a
   * plain span (degraded — no empty shell).
   */
  readonly onEditTarget?: (volumeId: string, next: number) => void
  /**
   * 待审时全 block: while a proposal is pending review, the AI 展开本卷 trigger
   * (a proposal-creating action) is disabled with a tooltip until the open
   * suggestion is resolved. Editing the target chapter count is NOT a
   * proposal-creating trigger, so the N-editor stays usable while blocked.
   */
  readonly blocked?: boolean
}

export function VolumeHeader({ volume, chapterCount, x, y, width, onExpandWithAI, onEditTarget, blocked }: VolumeHeaderProps) {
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
      {onExpandWithAI && !complete && (
        <div className="ow-vol-header-actions">
          <button
            type="button"
            className="ow-vol-action ai"
            onClick={() => onExpandWithAI(volume.id)}
            disabled={blocked}
            {...(blocked ? { title: '先处理待审建议' } : {})}
          >
            AI 展开本卷
          </button>
        </div>
      )}
    </div>
  )
}
