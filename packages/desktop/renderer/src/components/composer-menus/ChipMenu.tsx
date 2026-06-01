import type { MouseEvent, ReactNode } from 'react'
import { IconCheck } from '../icons'

export interface ChipMenuProps {
  title?: string
  children: ReactNode
  footer?: ReactNode
  align?: 'left' | 'right'
}

export function ChipMenu({ title, children, footer, align = 'left' }: ChipMenuProps) {
  const stop = (e: MouseEvent<HTMLDivElement>) => e.stopPropagation()
  return (
    <div className={`chip-menu chip-menu-${align}`} onMouseDown={stop}>
      {title && <div className="chip-menu-title">{title}</div>}
      <div className="chip-menu-body">{children}</div>
      {footer && <div className="chip-menu-footer">{footer}</div>}
    </div>
  )
}

export interface CmSectionProps {
  title?: string
  children: ReactNode
}

export function CmSection({ title, children }: CmSectionProps) {
  return (
    <div className="cm-section">
      {title && <div className="cm-section-title">{title}</div>}
      {children}
    </div>
  )
}

export interface CmItemProps {
  icon?: ReactNode
  label: string
  sub?: string
  selected?: boolean
  status?: ReactNode
  onClick?: () => void
}

export function CmItem({ icon, label, sub, selected = false, status, onClick }: CmItemProps) {
  const className = `cm-item${selected ? ' cm-item-selected' : ''}${onClick ? '' : ' cm-item-passive'}`
  const content = (
    <>
      {icon && <span className="cm-item-icon">{icon}</span>}
      <div className="cm-item-body">
        <span className="cm-item-label">{label}</span>
        {sub && <span className="cm-item-sub">{sub}</span>}
      </div>
      {status && <span className="cm-item-status">{status}</span>}
      {selected && (
        <span className="cm-item-check">
          <IconCheck size={11} />
        </span>
      )}
    </>
  )

  if (!onClick) {
    return <div className={className}>{content}</div>
  }

  return (
    <button type="button" className={className} onClick={onClick}>
      {content}
    </button>
  )
}
