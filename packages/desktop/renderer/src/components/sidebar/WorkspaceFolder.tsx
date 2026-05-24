import { useState } from 'react'
import { IconChevronDown, IconChevronRight, IconFolder, IconPlus } from '../icons'
import { useBookSessions } from '../../hooks/use-book-sessions'
import { FolderSessionItem } from './FolderSessionItem'
import type { SessionRef } from '../../../../shared/session'

export interface WorkspaceFolderProps {
  bookId: string
  bookPath: string
  name: string
  isActiveBook: boolean
  defaultOpen?: boolean
  activeTabId: string | null
  onOpenSession: (ref: SessionRef) => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void> | void
}

export function WorkspaceFolder({
  bookId,
  name,
  isActiveBook,
  defaultOpen,
  activeTabId,
  onOpenSession,
  onRename,
  onDelete,
  onTogglePin,
}: WorkspaceFolderProps) {
  const [open, setOpen] = useState(defaultOpen ?? isActiveBook)
  const { refs } = useBookSessions(bookId)

  // Creates a new session in THIS book regardless of which book is currently
  // active. When the clicked folder is not the active book, createInBook IPC
  // resolves the target book via the bookStore.recent fallback (see
  // session-handlers resolveBookRootStrict), then onOpenSession routes through
  // App's openSessionFromSidebar case D — pre-writes target book's ui-state +
  // opens the book + the new session lands as the active tab. One click, no
  // "switch first" prerequisite.
  const handleNewSession = async () => {
    const created = await window.muses?.session.createInBook(bookId)
    if (created) onOpenSession(created)
  }

  return (
    <div className="ws-folder">
      <button className="ws-folder-header" onClick={() => setOpen((o) => !o)}>
        <span className="ws-folder-chevron">
          {open ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
        </span>
        <span className="ws-folder-icon">
          <IconFolder size={15} />
        </span>
        <span className="ws-folder-name">{name}</span>
      </button>
      {open && (
        <div className="ws-folder-body">
          {refs.map((ref) => (
            <FolderSessionItem
              key={ref.id}
              id={ref.id}
              title={ref.title}
              timestamp={formatRelative(ref.updatedAt)}
              isActive={ref.id === activeTabId}
              pinned={!!ref.pinned}
              onClick={() => onOpenSession(ref)}
              onRename={onRename}
              onDelete={onDelete}
              onTogglePin={onTogglePin}
            />
          ))}
          <button
            className="ws-folder-add"
            onClick={() => void handleNewSession()}
          >
            <IconPlus size={11} />
            <span>新建会话</span>
          </button>
        </div>
      )}
    </div>
  )
}

function formatRelative(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  const min = Math.floor(ms / 60000)
  if (min < 60) return `${min}分钟`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}小时`
  return `${Math.floor(hr / 24)}天`
}
