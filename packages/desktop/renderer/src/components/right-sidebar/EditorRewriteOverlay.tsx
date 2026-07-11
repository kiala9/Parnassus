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
  if (typeof document === 'undefined' || !rect) return null

  const node = (
    <div
      className="rx-toolbar-anchor"
      style={{ top: `${rect.top - 44}px`, left: `${rect.left}px` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <RedactionToolbar
        mode="editor"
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
