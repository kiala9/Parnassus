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
import type { SessionRef } from '../../../../shared/session'

export interface SidebarContentProps {
  onOpenSession: (ref: SessionRef) => void
  onNewBook: () => void
  onNewScratch: () => void
  onRename: (id: string, newTitle: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
}

export function SidebarInner({
  onOpenSession,
  onNewBook,
  onNewScratch,
  onRename,
  onDelete,
}: SidebarContentProps) {
  return (
    <>
      <div className="sidebar-logo-wrap">
        <ParnassusLogo />
      </div>

      <ScratchSection
        onOpenSession={onOpenSession}
        onNewScratch={onNewScratch}
        onRename={onRename}
        onDelete={onDelete}
      />
      <WorkspacesSection
        onOpenSession={onOpenSession}
        onNewBook={onNewBook}
        onRename={onRename}
        onDelete={onDelete}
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
  onOpenSession,
  onNewBook,
  onNewScratch,
  onRename,
  onDelete,
}: SidebarContentProps) {
  return (
    <nav className="sidebar" aria-label="Sidebar">
      <SidebarInner
        onOpenSession={onOpenSession}
        onNewBook={onNewBook}
        onNewScratch={onNewScratch}
        onRename={onRename}
        onDelete={onDelete}
      />
    </nav>
  )
}
