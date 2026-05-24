import { useState } from 'react'
import { IconArrowUp, IconPaperclip, IconPlus, IconX } from '../icons'

export interface InlineSideChatProps {
  onClose: () => void
}

interface ChatTab {
  id: string
  title: string
}

export function InlineSideChat({ onClose }: InlineSideChatProps) {
  const [tabs, setTabs] = useState<ChatTab[]>([{ id: 'c1', title: 'Chat 1' }])
  const [activeId, setActiveId] = useState('c1')

  const handleClose = (id: string) => {
    const idx = tabs.findIndex((t) => t.id === id)
    const next = tabs.filter((t) => t.id !== id)
    if (next.length === 0) {
      onClose()
      return
    }
    setTabs(next)
    if (activeId === id) {
      const fallback = next[Math.max(0, idx - 1)]
      if (fallback) setActiveId(fallback.id)
    }
  }

  const handleAdd = () => {
    const id = `c${Date.now()}`
    setTabs((prev) => [...prev, { id, title: `Chat ${prev.length + 1}` }])
    setActiveId(id)
  }

  return (
    <div className="inline-sidechat">
      <div className="isc-header">
        <div className="isc-tabs">
          {tabs.map((t) => (
            <button
              key={t.id}
              className={`isc-tab${t.id === activeId ? ' is-active' : ''}`}
              onClick={() => setActiveId(t.id)}
            >
              <span className="isc-tab-label">{t.title}</span>
              <span
                className="isc-tab-close"
                role="button"
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.stopPropagation()
                  e.preventDefault()
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  handleClose(t.id)
                }}
                aria-label="Close tab"
              >
                <IconX size={9} />
              </span>
            </button>
          ))}
          <button className="isc-tab-add" onClick={handleAdd} aria-label="New side chat">
            <IconPlus size={11} />
          </button>
        </div>
        <button className="isc-close" onClick={onClose} aria-label="Close">
          <IconX size={12} />
        </button>
      </div>
      <div className="isc-composer">
        <textarea
          className="isc-input"
          placeholder="Ask a follow-up about this reply."
          rows={3}
        />
        <div className="isc-actions">
          <button className="isc-attach" aria-label="Attach">
            <IconPaperclip size={14} />
          </button>
          <button className="isc-send" aria-label="Send">
            <IconArrowUp size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}
