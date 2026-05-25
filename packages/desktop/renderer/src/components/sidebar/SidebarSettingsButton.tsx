import { IconSettings } from '../icons'

export interface SidebarSettingsButtonProps {
  onClick: () => void
}

export function SidebarSettingsButton({ onClick }: SidebarSettingsButtonProps) {
  return (
    <button
      className="sidebar-settings-btn"
      onClick={onClick}
      aria-label="设置"
    >
      <span className="sidebar-settings-btn-icon">
        <IconSettings size={16} />
      </span>
      <span className="sidebar-settings-btn-label">设置</span>
    </button>
  )
}
