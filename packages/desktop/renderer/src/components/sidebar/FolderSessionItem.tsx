import { useState } from 'react'
import { IconPin, IconX } from '../icons'

export interface FolderSessionItemProps {
  id: string
  title: string
  timestamp: string
  isActive?: boolean
  pinned?: boolean
  onClick: (id: string) => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTogglePin?: (id: string) => Promise<void> | void
}

export function FolderSessionItem({
  id,
  title,
  timestamp,
  isActive = false,
  pinned = false,
  onClick,
  onRename,
  onDelete,
  onTogglePin,
}: FolderSessionItemProps) {
  // Viewport-relative click position; menu renders with position: fixed at
  // these coords. null = closed. Without coord capture the menu floats to
  // whatever ancestor happens to be `position: relative` (often the app
  // shell), which is why it used to land in the top-right corner.
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(title)

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    // Clamp to viewport so the menu doesn't overflow off-screen on narrow
    // windows or right-edge clicks. Approximate dims; CSS sets exact size.
    const menuWidth = 110
    const menuHeight = 90
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8)
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8)
    setMenuPos({ x, y })
  }

  const handleRenameSubmit = async () => {
    setRenaming(false)
    if (draft.trim() && draft !== title) {
      await onRename(id, draft.trim())
    }
  }

  const handleDelete = async () => {
    setMenuPos(null)
    if (window.confirm(`删除会话「${title}」？此操作不可撤销。`)) {
      await onDelete(id)
    }
  }

  if (renaming) {
    return (
      <input
        className="fsess-rename-input"
        value={draft}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void handleRenameSubmit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void handleRenameSubmit()
          if (e.key === 'Escape') {
            setRenaming(false)
            setDraft(title)
          }
        }}
      />
    )
  }

  return (
    <>
      <button
        className={`fsess-item${isActive ? ' fsess-item-active' : ''}`}
        onClick={() => onClick(id)}
        onContextMenu={handleContextMenu}
      >
        <span className="fsess-title">{title}</span>
        {pinned && (
          <span className="fsess-pinned-indicator" title="已置顶">
            <IconPin size={10} />
          </span>
        )}
        {onTogglePin && (
          <span className="fsess-actions">
            <button
              className={`fsess-action-btn${pinned ? ' fsess-action-btn-active' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                void onTogglePin(id)
              }}
              title={pinned ? '取消置顶' : '置顶'}
            >
              <IconPin size={10} />
            </button>
            <button
              className="fsess-action-btn"
              onClick={(e) => {
                e.stopPropagation()
                void handleDelete()
              }}
              title="删除"
            >
              <IconX size={10} />
            </button>
          </span>
        )}
        <span className="fsess-time">{timestamp}</span>
      </button>
      {menuPos && (
        <>
          <div
            className="context-menu-backdrop"
            onClick={() => setMenuPos(null)}
          />
          <div className="context-menu" style={{ left: menuPos.x, top: menuPos.y }}>
            {onTogglePin && (
              <button
                className="context-menu-item"
                onClick={() => {
                  setMenuPos(null)
                  void onTogglePin(id)
                }}
              >
                {pinned ? '取消置顶' : '置顶'}
              </button>
            )}
            <button
              className="context-menu-item"
              onClick={() => {
                setMenuPos(null)
                setRenaming(true)
                setDraft(title)
              }}
            >
              重命名
            </button>
            <button
              className="context-menu-item context-menu-item-danger"
              onClick={() => void handleDelete()}
            >
              删除
            </button>
          </div>
        </>
      )}
    </>
  )
}
