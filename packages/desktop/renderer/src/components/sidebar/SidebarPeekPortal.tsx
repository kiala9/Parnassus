import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { SidebarInner } from './SidebarContent'
import type { WorkspaceData } from '../../mock-data'

export interface SidebarPeekPortalProps {
  workspaces: WorkspaceData[]
  onMouseEnter: () => void
  onMouseLeave: () => void
}

export function SidebarPeekPortal({
  workspaces,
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
      <SidebarInner workspaces={workspaces} />
    </aside>,
    document.body,
  )
}
