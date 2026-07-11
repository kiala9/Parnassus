import {
  useMemo,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { IconPin } from '../../icons'

const EDGE = 12
const GAP = 8

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function islandStyle(rect: DOMRect): CSSProperties {
  const width = Math.min(380, window.innerWidth - EDGE * 2)
  const maxHeight = Math.min(Math.floor(window.innerHeight * 0.7), window.innerHeight - EDGE * 2)
  const left = clamp(rect.right - width, EDGE, window.innerWidth - width - EDGE)
  const below = rect.bottom + GAP
  const top = below + maxHeight <= window.innerHeight - EDGE
    ? below
    : Math.max(EDGE, rect.top - GAP - maxHeight)
  return { position: 'fixed', left, top, width, maxHeight }
}

export interface AuditPreviewIslandProps {
  /** Captured ONCE at open — never re-measured. */
  anchorRect: DOMRect
  shellRef: RefObject<HTMLDivElement>
  onRequestClose: () => void
  onPin: () => void
  onKeepOpen: () => void
  onScheduleClose: () => void
  children: ReactNode
}

export function AuditPreviewIsland({
  anchorRect,
  shellRef,
  onRequestClose,
  onPin,
  onKeepOpen,
  onScheduleClose,
  children,
}: AuditPreviewIslandProps): JSX.Element {
  // Freeze geometry for the island lifetime (preflight correction): only
  // recompute when the captured anchorRect identity changes.
  const style = useMemo(() => islandStyle(anchorRect), [anchorRect])

  const handleBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget
    if (next instanceof Node && shellRef.current?.contains(next)) return
    onScheduleClose()
  }
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    onRequestClose()
  }

  return createPortal(
    <div
      id="aw-audit-preview"
      ref={shellRef}
      className="aw-audit-island"
      role="dialog"
      aria-label="架构评审预览"
      style={style}
      onPointerEnter={onKeepOpen}
      onPointerLeave={onScheduleClose}
      onFocusCapture={onKeepOpen}
      onBlurCapture={handleBlur}
      onWheelCapture={(event) => event.stopPropagation()}
      onPointerDownCapture={(event) => event.stopPropagation()}
      onKeyDownCapture={handleKeyDown}
    >
      <header className="aw-audit-island-head">
        <span>架构评审预览</span>
        <button type="button" className="aw-audit-island-pin" onClick={onPin}>
          <IconPin size={11} />
          <span>固定到侧栏</span>
        </button>
      </header>
      {children}
    </div>,
    document.body,
  )
}
