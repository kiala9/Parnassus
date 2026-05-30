import { useEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { IconSparkle, IconChevronDown, IconSquare } from '../icons'

export interface SelectionRect {
  top: number
  left: number
  width: number
  height: number
}

export interface SelectionState {
  /** Bounding rect of the selection (used to position toolbar). */
  selRect: SelectionRect | null
  /** Selected plain text (used as quote in PromptPanel). */
  selText: string
  /** All client rects of the selection (used to paint persistent highlight). */
  selRects: SelectionRect[]
}

const EMPTY: SelectionState = { selRect: null, selText: '', selRects: [] }

/**
 * Tracks the native selection inside `bodyRef`. While `promptOpen` is true,
 * we deliberately ignore selection collapse — clicking into the prompt panel
 * textarea deselects the markdown, which would otherwise tear the panel down.
 * Outside-click + Esc handlers in EditorDivision still close everything.
 */
export function useSelectionTracker(
  bodyRef: RefObject<HTMLElement | null>,
  promptOpen: boolean,
): SelectionState {
  const [state, setState] = useState<SelectionState>(EMPTY)

  useEffect(() => {
    const onUp = (): void => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        if (promptOpen) return
        setState(EMPTY)
        return
      }
      const range = sel.getRangeAt(0)
      const node: Node = range.commonAncestorContainer
      const el: HTMLElement | null =
        node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
      if (!el || !bodyRef.current || !bodyRef.current.contains(el)) {
        if (promptOpen) return
        setState(EMPTY)
        return
      }
      const rect = range.getBoundingClientRect()
      const rects: SelectionRect[] = []
      for (const r of Array.from(range.getClientRects())) {
        if (r.width > 0 && r.height > 0)
          rects.push({ top: r.top, left: r.left, width: r.width, height: r.height })
      }
      setState({
        selRect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
        selText: sel.toString(),
        selRects: rects,
      })
    }
    document.addEventListener('mouseup', onUp)
    document.addEventListener('selectionchange', onUp)
    return () => {
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('selectionchange', onUp)
    }
  }, [bodyRef, promptOpen])

  return state
}

interface EditorSelToolbarProps {
  rect: SelectionRect
  isPromptOpen: boolean
  onPrompt: () => void
  onFormat?: ((action: 'B' | 'I' | 'U' | 'S') => void) | undefined
  sending?: boolean | undefined
  onStop?: (() => void) | undefined
}

/**
 * Floating toolbar above the selection. B/I/U/S are active in edit mode,
 * and Prompt button supports sending/spinner/stop states.
 */
export function EditorSelToolbar({
  rect,
  isPromptOpen,
  onPrompt,
  onFormat,
  sending = false,
  onStop,
}: EditorSelToolbarProps) {
  const style = {
    top: `${rect.top - 40}px`,
    left: `${rect.left + rect.width / 2}px`,
  }
  return (
    <div
      className="ed-toolbar"
      style={style}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button className="ed-tb-btn" onClick={() => onFormat?.('B')} title="加粗" aria-label="加粗">
        <strong>B</strong>
      </button>
      <button className="ed-tb-btn" onClick={() => onFormat?.('I')} title="斜体" aria-label="斜体">
        <em>I</em>
      </button>
      <button className="ed-tb-btn" onClick={() => onFormat?.('U')} title="下划线" aria-label="下划线">
        <u>U</u>
      </button>
      <button className="ed-tb-btn" onClick={() => onFormat?.('S')} title="删除线" aria-label="删除线">
        <s>S</s>
      </button>
      <span className="ed-tb-sep" />
      {sending ? (
        <button
          className="ed-tb-prompt is-sending"
          onClick={onStop}
          title="停止生成"
          aria-label="停止"
          style={{ background: 'var(--brand-soft)', color: 'var(--brand)' }}
        >
          <span className="rs-editor-meta-dot" style={{ animation: 'pulse 1s infinite' }}>●</span>
          <span>Generating...</span>
          <IconSquare size={10} style={{ marginLeft: '4px' }} />
        </button>
      ) : (
        <button
          className={`ed-tb-prompt${isPromptOpen ? ' is-open' : ''}`}
          onClick={onPrompt}
          aria-haspopup="dialog"
          aria-expanded={isPromptOpen}
        >
          <IconSparkle size={12} />
          <span>Prompt</span>
          <IconChevronDown size={10} />
        </button>
      )}
    </div>
  )
}

interface OverlayPortalProps {
  selection: SelectionState
  promptOpen: boolean
  onPrompt: () => void
  onFormat?: ((action: 'B' | 'I' | 'U' | 'S') => void) | undefined
  sending?: boolean | undefined
  onStop?: (() => void) | undefined
}

/**
 * Renders the persistent highlight rects (mirrors native selection so we
 * don't lose it when textarea takes focus) + the floating toolbar. Both go
 * into document.body via portal so they escape RightSidebar's overflow:hidden.
 */
export function EditorSelectionOverlay({
  selection,
  promptOpen,
  onPrompt,
  onFormat,
  sending = false,
  onStop,
}: OverlayPortalProps) {
  if (typeof document === 'undefined') return null
  const portals: React.ReactNode[] = []
  if (selection.selRects.length > 0) {
    portals.push(
      createPortal(
        <>
          {selection.selRects.map((r, i) => (
            <div
              key={i}
              className="ed-sel-highlight"
              style={{
                top: `${r.top}px`,
                left: `${r.left}px`,
                width: `${r.width}px`,
                height: `${r.height}px`,
              }}
            />
          ))}
        </>,
        document.body,
        'ed-sel-highlight',
      ),
    )
  }
  if (selection.selRect) {
    portals.push(
      createPortal(
        <EditorSelToolbar
          rect={selection.selRect}
          isPromptOpen={promptOpen}
          onPrompt={onPrompt}
          onFormat={onFormat}
          sending={sending}
          onStop={onStop}
        />,
        document.body,
        'ed-sel-toolbar',
      ),
    )
  }
  return <>{portals}</>
}
