import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SelectionRect } from './EditorSelectionOverlay'
import { RedactionToolbar } from './RedactionToolbar'

export type RewritePhase = 'streaming' | 'done' | 'error'

interface EditorRewriteOverlayProps {
  rect: SelectionRect | null
  phase: RewritePhase
  error?: string | null | undefined
  model?: string | undefined
  charCount?: number
  view?: 'new' | 'old'
  onToggleView?: () => void
  onStop: () => void
  onAccept: () => void
  onRetry: () => void
  onReject: () => void
}

/** Portal/positioning shell. All rewrite controls and visuals live in the
 * shared RedactionToolbar so editor and revise cannot grow parallel skins. */
export function EditorRewriteOverlay({
  rect,
  phase,
  error,
  model,
  charCount = 0,
  view = 'new',
  onToggleView = () => {},
  onStop,
  onAccept,
  onRetry,
  onReject,
}: EditorRewriteOverlayProps) {
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const desiredCenter = rect ? rect.left + rect.width / 2 : 0
  const [left, setLeft] = useState(desiredCenter)

  useLayoutEffect(() => {
    if (!rect) return
    const clampToViewport = (): void => {
      const width = anchorRef.current?.getBoundingClientRect().width ?? 0
      const half = width / 2
      const margin = 12
      const min = margin + half
      const max = Math.max(min, window.innerWidth - margin - half)
      setLeft(Math.min(Math.max(desiredCenter, min), max))
    }
    clampToViewport()
    window.addEventListener('resize', clampToViewport)
    return () => window.removeEventListener('resize', clampToViewport)
  }, [desiredCenter, rect])

  if (typeof document === 'undefined' || !rect) return null

  const node = (
    <div
      ref={anchorRef}
      className="rx-toolbar-anchor"
      style={{ top: `${rect.top - 44}px`, left: `${left}px` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <RedactionToolbar
        phase={phase}
        charCount={charCount}
        modelLabel={model}
        error={error}
        view={view}
        onToggleView={onToggleView}
        onStop={onStop}
        onAccept={onAccept}
        onRetry={onRetry}
        onReject={onReject}
      />
    </div>
  )
  return createPortal(node, document.body)
}
