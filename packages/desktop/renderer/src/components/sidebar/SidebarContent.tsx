import {
  IconActivity,
  IconHexagon,
  IconImport,
  IconPlus,
  IconSettings,
  IconTerminal,
  IconTrending,
  IconWand,
} from '../icons'
import { NavItem } from './NavItem'
import { ParnassusLogo } from './ParnassusLogo'
import { SidebarSection } from './SidebarSection'
import { WorkspaceFolder } from './WorkspaceFolder'
import type { WorkspaceData } from '../../mock-data'

export interface SidebarContentProps {
  workspaces: WorkspaceData[]
}

export function SidebarInner({ workspaces }: SidebarContentProps) {
  return (
    <>
      <div className="sidebar-logo-wrap">
        <ParnassusLogo />
      </div>

      <SidebarSection
        title="书籍"
        action={
          <>
            <IconPlus size={11} /> 新建书籍
          </>
        }
      >
        {workspaces.map((ws, i) => (
          <WorkspaceFolder
            key={i}
            name={ws.name}
            sessions={ws.sessions}
            defaultOpen={ws.defaultOpen ?? i === 0}
          />
        ))}
      </SidebarSection>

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

export function SidebarContent({ workspaces }: SidebarContentProps) {
  return (
    <nav className="sidebar" aria-label="Sidebar">
      <SidebarInner workspaces={workspaces} />
    </nav>
  )
}
