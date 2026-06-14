import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BookBibleDraftWithDiff } from '../../../../../shared/ipc-contract'
import {
  IconCheck,
  IconSettings,
  IconSparkle,
  IconX,
} from '../../icons'

function scoreBucket(score: number): 'red' | 'yellow' | 'green' {
  if (score < 60) return 'red'
  if (score < 80) return 'yellow'
  return 'green'
}

function formatTime(iso: string): string {
  // ISO → "MM-DD HH:MM"
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export interface VersionPopoverProps {
  draft: BookBibleDraftWithDiff
  activeRevision: number
  finalRevision: number | undefined
  hasWorkingDraft: boolean
  anchorRect: DOMRect
  onSwitchRevision: (version: number) => void
  onCommitFork: (label: string) => void
  onClose: () => void
  /** Hover-bridge so DraftStrip can keep the popover open while the
   *  cursor moves between the chip and the popover. */
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  /** True when user has unsaved working changes for the current revision. */
  canFork: boolean
  disabled?: boolean
}

interface Position {
  top: number
  left: number
  placement: 'below' | 'above'
}

const POPOVER_WIDTH = 320
const POPOVER_MAX_HEIGHT = 380
const VIEWPORT_GAP = 8

function computePosition(rect: DOMRect): Position {
  const spaceBelow = window.innerHeight - rect.bottom
  const spaceAbove = rect.top
  const placement: Position['placement'] =
    spaceBelow >= POPOVER_MAX_HEIGHT || spaceBelow >= spaceAbove ? 'below' : 'above'
  const top =
    placement === 'below'
      ? Math.min(rect.bottom + 6, window.innerHeight - POPOVER_MAX_HEIGHT - VIEWPORT_GAP)
      : Math.max(rect.top - POPOVER_MAX_HEIGHT - 6, VIEWPORT_GAP)
  let left = rect.left
  if (left + POPOVER_WIDTH > window.innerWidth - VIEWPORT_GAP) {
    left = window.innerWidth - POPOVER_WIDTH - VIEWPORT_GAP
  }
  if (left < VIEWPORT_GAP) left = VIEWPORT_GAP
  return { top, left, placement }
}

export function VersionPopover({
  draft,
  activeRevision,
  finalRevision,
  hasWorkingDraft,
  anchorRect,
  onSwitchRevision,
  onCommitFork,
  onClose,
  onMouseEnter,
  onMouseLeave,
  canFork,
  disabled,
}: VersionPopoverProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map())
  const previousActiveRef = useRef<HTMLElement | null>(null)
  const [position, setPosition] = useState<Position>(() => computePosition(anchorRect))

  useLayoutEffect(() => {
    setPosition(computePosition(anchorRect))
  }, [anchorRect])

  useEffect(() => {
    const handleResize = () => setPosition(computePosition(anchorRect))
    window.addEventListener('resize', handleResize)
    window.addEventListener('scroll', handleResize, true)
    return () => {
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('scroll', handleResize, true)
    }
  }, [anchorRect])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const node = containerRef.current
      if (!node) return
      if (node.contains(e.target as Node)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  // B8: focus management — capture the chip that opened us, move focus to
  // the active revision row (or the first row), restore on unmount.
  useEffect(() => {
    previousActiveRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    // Defer one frame so the portal DOM is mounted before focus().
    const id = window.setTimeout(() => {
      const activeRow = rowRefs.current.get(activeRevision)
      const firstRow = rowRefs.current.values().next().value
      const target = activeRow ?? firstRow ?? containerRef.current
      target?.focus()
    }, 0)
    return () => {
      window.clearTimeout(id)
      // Only restore if focus is still inside the popover; if user
      // tabbed out by hand we leave their focus alone.
      const node = containerRef.current
      if (node && node.contains(document.activeElement)) {
        previousActiveRef.current?.focus()
      }
    }
    // activeRevision is part of the deps so that re-mounting with a
    // different selected revision focuses the new active row.
  }, [activeRevision])

  const revisions = draft.revisions ?? []
  const sorted = [...revisions].sort((a, b) => b.version - a.version)

  const handleFork = () => {
    if (!canFork || disabled) return
    const label = window.prompt('版本名称', '修改版')
    if (label === null) return
    const trimmed = label.trim()
    if (trimmed.length === 0) return
    onCommitFork(trimmed)
    onClose()
  }

  const handleContainerKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      // Trap focus inside the popover so Tab doesn't escape to the
      // underlying document (the underlying chips are still in tab order).
      const node = containerRef.current
      if (!node) return
      const focusables = Array.from(
        node.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (focusables.length === 0) return
      const first = focusables[0]!
      const last = focusables[focusables.length - 1]!
      const active = document.activeElement as HTMLElement | null
      if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  const handleRowKeyDown = (e: React.KeyboardEvent, version: number) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const versions = sorted.map((r) => r.version)
      const cur = versions.indexOf(version)
      if (cur < 0) return
      const delta = e.key === 'ArrowDown' ? 1 : -1
      const nextIdx = cur + delta
      if (nextIdx < 0 || nextIdx >= versions.length) return
      const next = versions[nextIdx]
      if (next === undefined) return
      rowRefs.current.get(next)?.focus()
    }
  }

  return createPortal(
    <div
      ref={containerRef}
      className={`aw-version-popover aw-version-popover-${position.placement}`}
      style={{
        top: position.top,
        left: position.left,
        width: POPOVER_WIDTH,
        maxHeight: POPOVER_MAX_HEIGHT,
      }}
      role="dialog"
      aria-label={`草稿 ${draft.index} 版本`}
      tabIndex={-1}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onKeyDown={handleContainerKeyDown}
    >
      <header className="aw-version-popover-head">
        <span className="aw-version-popover-title">
          草稿 {draft.index} · 版本
          {hasWorkingDraft && (
            <span className="aw-version-popover-working" title="有未保存的编辑">
              ●
            </span>
          )}
        </span>
        <button
          type="button"
          className="aw-version-popover-gear"
          title="版本设置（即将推出）"
          disabled
        >
          <IconSettings size={11} />
        </button>
        <button
          type="button"
          className="aw-version-popover-close"
          onClick={onClose}
          title="关闭"
        >
          <IconX size={11} />
        </button>
      </header>

      <ul className="aw-version-list" role="listbox">
        {sorted.length === 0 && (
          <li className="aw-version-empty">无版本信息</li>
        )}
        {sorted.map((rev) => {
          const isActive = rev.version === activeRevision
          const isFinal = finalRevision === rev.version
          const score = rev.auditReport?.totalScore
          const diffAdded = rev.diffStats?.added ?? 0
          const diffRemoved = rev.diffStats?.removed ?? 0
          const hasDiff = diffAdded + diffRemoved > 0
          return (
            <li
              key={rev.version}
              role="option"
              aria-selected={isActive}
              className={`aw-version-row${isActive ? ' is-active' : ''}${isFinal ? ' is-final' : ''}`}
            >
              <button
                ref={(el) => {
                  if (el) rowRefs.current.set(rev.version, el)
                  else rowRefs.current.delete(rev.version)
                }}
                type="button"
                className="aw-version-row-btn"
                onClick={() => {
                  if (disabled) return
                  if (!isActive) onSwitchRevision(rev.version)
                  onClose()
                }}
                onKeyDown={(e) => handleRowKeyDown(e, rev.version)}
                disabled={disabled}
              >
                <span className="aw-version-row-head">
                  <span className="aw-version-row-num">v{rev.version}</span>
                  <span className="aw-version-row-label">{rev.label}</span>
                  {isFinal && (
                    <span className="aw-version-row-final" title="当前最终稿">
                      <IconCheck size={9} /> 终
                    </span>
                  )}
                  {isActive && (
                    <span className="aw-version-row-active" aria-label="当前版本">
                      <IconSparkle size={9} />
                    </span>
                  )}
                </span>
                <span className="aw-version-row-meta">
                  <span className="aw-version-row-time">
                    {formatTime(rev.createdAt)}
                  </span>
                  {score !== undefined && (
                    <span className={`aw-version-row-score aw-version-row-score-${scoreBucket(score)}`}>
                      {score}
                    </span>
                  )}
                  {hasDiff && (
                    <span className="aw-version-row-diff">
                      <span className="aw-version-row-diff-add">+{diffAdded}</span>
                      <span className="aw-version-row-diff-rem">-{diffRemoved}</span>
                    </span>
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      <footer className="aw-version-popover-foot">
        <button
          type="button"
          className="aw-btn aw-btn-primary aw-version-fork-btn"
          onClick={handleFork}
          disabled={!canFork || disabled}
          title={canFork ? '保存当前编辑为新版本' : '当前无未保存编辑'}
        >
          保存为新版本
        </button>
      </footer>
    </div>,
    document.body,
  )
}
