import type { ReactNode } from 'react'

export interface SidebarSectionProps {
  title: string
  action?: ReactNode
  onAction?: () => void
  children: ReactNode
}

export function SidebarSection({ title, action, onAction, children }: SidebarSectionProps) {
  return (
    <section className="sidebar-section">
      <div className="ssec-header">
        <span className="ssec-title">{title}</span>
        {action && (
          <button className="ssec-action" onClick={onAction}>
            {action}
          </button>
        )}
      </div>
      <div className="ssec-body">{children}</div>
    </section>
  )
}
