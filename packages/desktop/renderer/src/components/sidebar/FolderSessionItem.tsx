import { useState } from 'react'

export interface FolderSessionItemProps {
  id: string
  title: string
  timestamp: string
  isActive?: boolean
  onClick: (id: string) => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
}

export function FolderSessionItem({
  id,
  title,
  timestamp,
  isActive = false,
  onClick,
  onRename,
  onDelete,
}: FolderSessionItemProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(title)

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    setMenuOpen(true)
  }

  const handleRenameSubmit = async () => {
    setRenaming(false)
    if (draft.trim() && draft !== title) {
      await onRename(id, draft.trim())
    }
  }

  const handleDelete = async () => {
    setMenuOpen(false)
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
        <span className="fsess-time">{timestamp}</span>
      </button>
      {menuOpen && (
        <>
          <div
            className="context-menu-backdrop"
            onClick={() => setMenuOpen(false)}
          />
          <div className="context-menu">
            <button
              className="context-menu-item"
              onClick={() => {
                setMenuOpen(false)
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
