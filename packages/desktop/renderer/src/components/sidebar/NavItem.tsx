import type { ReactNode } from 'react'

export interface NavItemProps {
  icon: ReactNode
  label: string
  isActive?: boolean
  onClick?: () => void
}

export function NavItem({ icon, label, isActive = false, onClick }: NavItemProps) {
  return (
    <button
      className={`nav-item${isActive ? ' nav-item-active' : ''}`}
      onClick={onClick}
    >
      <span className="nav-item-icon">{icon}</span>
      <span className="nav-item-label">{label}</span>
    </button>
  )
}
