import type { ReactNode } from 'react'

export interface SidebarSectionProps {
  title: string
  titleAccessory?: ReactNode
  action?: ReactNode
  onAction?: () => void
  children: ReactNode
}

export function SidebarSection({
  title,
  titleAccessory,
  action,
  onAction,
  children,
}: SidebarSectionProps) {
  return (
    <section className="sidebar-section">
      <div className="ssec-header">
        <div className="ssec-title-cluster">
          <span className="ssec-title">{title}</span>
          {titleAccessory}
        </div>
        {action && (
          <button type="button" className="ssec-action" onClick={onAction}>
            {action}
          </button>
        )}
      </div>
      <div className="ssec-body">{children}</div>
    </section>
  )
}
