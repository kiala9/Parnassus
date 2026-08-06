import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

const VIEWPORT_EDGE = 8
const ANCHOR_GAP = 4

export type AnchoredMenuCloseReason = 'outside' | 'escape'

interface AnchoredMenuPortalProps {
  open: boolean
  anchorRef: RefObject<HTMLElement | null>
  /**
   * Element that toggles the popup and therefore counts as an inside press.
   * Defaults to anchorRef, but may differ when a larger surface supplies only
   * the popup geometry (for example an Editor Prompt panel).
   */
  interactionRef?: RefObject<HTMLElement | null>
  onRequestClose: (reason: AnchoredMenuCloseReason) => void
  children: ReactNode
  align?: 'left' | 'right'
  matchAnchorWidth?: boolean
  minWidth?: number
  maxWidth?: number
  maxHeight?: number
  className?: string
}

interface AnchoredMenuGeometry {
  placement: 'above' | 'below'
  style: CSSProperties & { '--anchored-menu-max-height': string }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

/**
 * Body-level, fixed-position menu layer.
 *
 * Keeping the layer out of modal/scroll containers prevents dropdown content
 * from extending their scrollHeight or being clipped by overflow boundaries.
 */
export function AnchoredMenuPortal({
  open,
  anchorRef,
  interactionRef,
  onRequestClose,
  children,
  align = 'left',
  matchAnchorWidth = false,
  minWidth = 240,
  maxWidth = 360,
  maxHeight = 360,
  className,
}: AnchoredMenuPortalProps): JSX.Element | null {
  const [layer, setLayer] = useState<HTMLDivElement | null>(null)
  const [geometry, setGeometry] = useState<AnchoredMenuGeometry | null>(null)

  const updateGeometry = useCallback(() => {
    const anchor = anchorRef.current
    if (!anchor) return

    const rect = anchor.getBoundingClientRect()
    const viewportWidth = Math.max(
      1,
      document.documentElement.clientWidth || window.innerWidth,
    )
    const viewportHeight = Math.max(
      1,
      document.documentElement.clientHeight || window.innerHeight,
    )
    const availableWidth = Math.max(1, viewportWidth - VIEWPORT_EDGE * 2)
    const requestedWidth = matchAnchorWidth
      ? rect.width
      : clamp(rect.width, minWidth, maxWidth)
    const width = clamp(
      requestedWidth || minWidth,
      Math.min(minWidth, availableWidth),
      Math.min(maxWidth, availableWidth),
    )
    const left = clamp(
      align === 'right' ? rect.right - width : rect.left,
      VIEWPORT_EDGE,
      viewportWidth - VIEWPORT_EDGE - width,
    )
    const roomBelow = Math.max(
      0,
      viewportHeight - VIEWPORT_EDGE - rect.bottom - ANCHOR_GAP,
    )
    const roomAbove = Math.max(0, rect.top - VIEWPORT_EDGE - ANCHOR_GAP)
    const desiredHeight = Math.min(maxHeight, viewportHeight - VIEWPORT_EDGE * 2)
    const placement =
      roomBelow >= Math.min(desiredHeight, 200) || roomBelow >= roomAbove
        ? 'below'
        : 'above'
    const availableHeight = Math.max(
      1,
      Math.min(desiredHeight, placement === 'below' ? roomBelow : roomAbove),
    )

    setGeometry({
      placement,
      style: {
        position: 'fixed',
        left,
        top: placement === 'below' ? rect.bottom + ANCHOR_GAP : rect.top - ANCHOR_GAP,
        width,
        maxHeight: availableHeight,
        ...(placement === 'above' ? { transform: 'translateY(-100%)' } : {}),
        '--anchored-menu-max-height': `${availableHeight}px`,
      },
    })
  }, [
    align,
    anchorRef,
    matchAnchorWidth,
    maxHeight,
    maxWidth,
    minWidth,
  ])

  useLayoutEffect(() => {
    if (!open) {
      setGeometry(null)
      return
    }
    updateGeometry()
  }, [open, updateGeometry])

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      const path = event.composedPath()
      const interaction = interactionRef?.current ?? anchorRef.current
      if (
        (interaction && path.includes(interaction))
        || (layer && path.includes(layer))
        || interaction?.contains(target)
        || layer?.contains(target)
      ) return
      onRequestClose('outside')
    }
    const handleEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      onRequestClose('escape')
    }

    // Capture is intentional: modal canvases and nested controls commonly stop
    // bubbling pointer events, but an outside press must still dismiss the menu.
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleEscape, true)
    window.addEventListener('resize', updateGeometry)
    window.addEventListener('scroll', updateGeometry, true)
    window.visualViewport?.addEventListener('resize', updateGeometry)
    window.visualViewport?.addEventListener('scroll', updateGeometry)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleEscape, true)
      window.removeEventListener('resize', updateGeometry)
      window.removeEventListener('scroll', updateGeometry, true)
      window.visualViewport?.removeEventListener('resize', updateGeometry)
      window.visualViewport?.removeEventListener('scroll', updateGeometry)
    }
  }, [anchorRef, interactionRef, layer, onRequestClose, open, updateGeometry])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={setLayer}
      className={`anchored-menu-layer${className ? ` ${className}` : ''}`}
      data-placement={geometry?.placement}
      style={
        geometry?.style ?? {
          position: 'fixed',
          left: 0,
          top: 0,
          visibility: 'hidden',
        }
      }
      onMouseDown={(event) => event.stopPropagation()}
      onWheelCapture={(event) => event.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  )
}
