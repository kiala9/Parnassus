import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconChevronDown, IconSideChat, IconSparkle } from '../icons'

export interface AddToDialoguePopupProps {
  onAddToDialog: () => void
  onQuoteToSideChat: () => void
}

interface Pos {
  top: number
  left: number
}

export function AddToDialoguePopup({
  onAddToDialog,
  onQuoteToSideChat,
}: AddToDialoguePopupProps) {
  const [pos, setPos] = useState<Pos | null>(null)

  useEffect(() => {
    const refresh = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPos(null)
        return
      }
      const range = sel.getRangeAt(0)
      const node = range.commonAncestorContainer
      const el = node.nodeType === 1 ? (node as Element) : node.parentElement
      if (!el || !el.closest('.msg-assistant .msg-content')) {
        setPos(null)
        return
      }
      const rect = range.getBoundingClientRect()
      setPos({ top: rect.top - 38, left: rect.left + rect.width / 2 })
    }
    document.addEventListener('mouseup', refresh)
    document.addEventListener('selectionchange', refresh)
    return () => {
      document.removeEventListener('mouseup', refresh)
      document.removeEventListener('selectionchange', refresh)
    }
  }, [])

  if (!pos) return null

  return createPortal(
    <div
      className="atd-popup"
      style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button className="atd-btn" onClick={onAddToDialog}>
        <IconSparkle size={11} />
        <span>添加到对话</span>
      </button>
      <span className="atd-sep" />
      <button className="atd-btn" onClick={onQuoteToSideChat}>
        <IconSideChat size={11} />
        <span>引用到 Side Chat</span>
        <IconChevronDown size={9} style={{ opacity: 0.5, marginLeft: 1 }} />
      </button>
    </div>,
    document.body,
  )
}
