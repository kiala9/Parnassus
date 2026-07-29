import type { ReactNode } from 'react'

export interface SidebarSectionProps {
  title: string
  action?: ReactNode
  onAction?: () => void
  onTitleClick?: () => void
  titleActionLabel?: string
  children: ReactNode
}

export function SidebarSection({
  title,
  action,
  onAction,
  onTitleClick,
  titleActionLabel,
  children,
}: SidebarSectionProps) {
  return (
    <section className="sidebar-section">
      <div className="ssec-header">
        {onTitleClick ? (
          <button
            type="button"
            className="ssec-title ssec-title-button"
            onClick={onTitleClick}
            aria-label={titleActionLabel ?? title}
          >
            {title}
          </button>
        ) : (
          <span className="ssec-title">{title}</span>
        )}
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
