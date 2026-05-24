import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { SidebarInner } from './SidebarContent'
import type { SessionRef } from '../../../../shared/session'

export interface SidebarPeekPortalProps {
  onOpenSession: (ref: SessionRef) => void
  onNewBook: () => void
  onNewScratch: () => void
  onMouseEnter: () => void
  onMouseLeave: () => void
}

export function SidebarPeekPortal({
  onOpenSession,
  onNewBook,
  onNewScratch,
  onMouseEnter,
  onMouseLeave,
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
        onOpenSession={onOpenSession}
        onNewBook={onNewBook}
        onNewScratch={onNewScratch}
      />
    </aside>,
    document.body,
  )
}
