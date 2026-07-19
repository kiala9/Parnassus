import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { SidebarInner, type OpenSessionHandler } from './SidebarContent'

export interface SidebarPeekPortalProps {
  activeTabId: string | null
  /** Same awaitable boolean contract as rail sidebar (#102850 B). */
  onOpenSession: OpenSessionHandler
  onNewBook: () => void
  onNewScratch: () => void
  onMouseEnter: () => void
  onMouseLeave: () => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void> | void
  onOpenSettings: () => void
  onOpenBookshelf?: () => void
}

export function SidebarPeekPortal({
  activeTabId,
  onOpenSession,
  onNewBook,
  onNewScratch,
  onMouseEnter,
  onMouseLeave,
  onRename,
  onDelete,
  onTogglePin,
  onOpenSettings,
  onOpenBookshelf,
}: SidebarPeekPortalProps) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const raf = requestAnimationFrame(() => setVisible(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  return createPortal(
    <aside
      className={`peek-portal${visible ? ' peek-portal-in' : ''}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      aria-label="Sidebar peek"
    >
      <SidebarInner
        activeTabId={activeTabId}
        onOpenSession={onOpenSession}
        onNewBook={onNewBook}
        onNewScratch={onNewScratch}
        onRename={onRename}
        onDelete={onDelete}
        onTogglePin={onTogglePin}
        onOpenSettings={onOpenSettings}
        onOpenBookshelf={onOpenBookshelf}
      />
    </aside>,
    document.body,
  )
}
