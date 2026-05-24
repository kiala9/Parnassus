import {
  IconActivity,
  IconHexagon,
  IconImport,
  IconSettings,
  IconTerminal,
  IconTrending,
  IconWand,
} from '../icons'
import { NavItem } from './NavItem'
import { ParnassusLogo } from './ParnassusLogo'
import { SidebarSection } from './SidebarSection'
import { ScratchSection } from './ScratchSection'
import { WorkspacesSection } from './WorkspacesSection'
import { PinnedSection } from './PinnedSection'
import { usePinnedSessions } from '../../hooks/use-pinned-sessions'
import { useBook } from '../../hooks/use-book'
import { useMemo } from 'react'
import type { SessionRef } from '../../../../shared/session'

export interface SidebarContentProps {
  activeTabId: string | null
  onOpenSession: (ref: SessionRef) => void
  onNewBook: () => void
  onNewScratch: () => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void> | void
}

export function SidebarInner({
  activeTabId,
  onOpenSession,
  onNewBook,
  onNewScratch,
  onRename,
  onDelete,
  onTogglePin,
}: SidebarContentProps) {
  const { recent } = useBook()
  const recentBookIds = useMemo(() => recent.map((b) => b.bookId), [recent])
  const { refs: pinnedRefs } = usePinnedSessions(recentBookIds)

  return (
    <>
      <div className="sidebar-logo-wrap">
        <ParnassusLogo />
      </div>

      <PinnedSection
        pinnedRefs={pinnedRefs}
        activeTabId={activeTabId}
        onOpenSession={onOpenSession}
        onRename={onRename}
        onDelete={onDelete}
        onTogglePin={onTogglePin}
      />

      <ScratchSection
        activeTabId={activeTabId}
        onOpenSession={onOpenSession}
        onNewScratch={onNewScratch}
        onRename={onRename}
        onDelete={onDelete}
        onTogglePin={onTogglePin}
      />
      <WorkspacesSection
        activeTabId={activeTabId}
        onOpenSession={onOpenSession}
        onNewBook={onNewBook}
        onRename={onRename}
        onDelete={onDelete}
        onTogglePin={onTogglePin}
      />

      <SidebarSection title="系统">
        <NavItem icon={<IconHexagon size={15} />} label="题材" />
        <NavItem icon={<IconSettings size={15} />} label="模型配置" />
        <NavItem icon={<IconTerminal size={15} />} label="日志" />
      </SidebarSection>

      <SidebarSection title="工具">
        <NavItem icon={<IconWand size={15} />} label="文风" />
        <NavItem icon={<IconImport size={15} />} label="导入" />
        <NavItem icon={<IconTrending size={15} />} label="市场雷达" />
        <NavItem icon={<IconActivity size={15} />} label="环境诊断" />
      </SidebarSection>
    </>
  )
}

export function SidebarContent({
  activeTabId,
  onOpenSession,
  onNewBook,
  onNewScratch,
  onRename,
  onDelete,
  onTogglePin,
}: SidebarContentProps) {
  return (
    <nav className="sidebar" aria-label="Sidebar">
      <SidebarInner
        activeTabId={activeTabId}
        onOpenSession={onOpenSession}
        onNewBook={onNewBook}
        onNewScratch={onNewScratch}
        onRename={onRename}
        onDelete={onDelete}
        onTogglePin={onTogglePin}
      />
    </nav>
  )
}
