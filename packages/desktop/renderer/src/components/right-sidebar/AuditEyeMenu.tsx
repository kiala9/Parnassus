import { useEffect, useRef, useState } from 'react'
import { IconEye } from '../icons'
import type { VisibleSeverities } from '../../hooks/use-chapter-audit'
import { SEVERITY_LABEL } from './audit-severity-label'

const MENU_DELAY_MS = 120

interface AuditEyeMenuProps {
  auditOpen: boolean
  onToggle: () => void
  disabled: boolean
  unresolvedCount: number
  visibleSeverities: VisibleSeverities
  onVisibleSeveritiesChange: (next: VisibleSeverities) => void
}

export function AuditEyeMenu({
  auditOpen,
  onToggle,
  disabled,
  unresolvedCount,
  visibleSeverities,
  onVisibleSeveritiesChange,
}: AuditEyeMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)

  const clearHideTimer = (): void => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current)
      hideTimer.current = null
    }
  }

  const openMenu = (): void => {
    clearHideTimer()
    setMenuOpen(true)
  }

  const scheduleClose = (): void => {
    clearHideTimer()
    hideTimer.current = setTimeout(() => setMenuOpen(false), MENU_DELAY_MS)
  }

  useEffect(() => () => clearHideTimer(), [])

  const toggleSeverity = (key: keyof VisibleSeverities): void => {
    onVisibleSeveritiesChange({
      ...visibleSeverities,
      [key]: !visibleSeverities[key],
    })
  }

  return (
    <div
      ref={rootRef}
      className="rs-editor-eye-wrap"
      onMouseEnter={openMenu}
      onMouseLeave={scheduleClose}
      onFocus={openMenu}
      onBlur={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget as Node | null)) {
          scheduleClose()
        }
      }}
    >
      <button
        type="button"
        className={`rs-editor-eye-btn${auditOpen ? ' is-on' : ''}`}
        onClick={onToggle}
        disabled={disabled}
        title={disabled ? '本章暂无审稿意见' : auditOpen ? '隐藏审稿批注' : '显示审稿批注'}
        aria-label="审稿批注"
        aria-haspopup="true"
        aria-expanded={menuOpen}
      >
        <IconEye size={13} />
        {unresolvedCount > 0 && (
          <span className="rs-editor-eye-badge">{unresolvedCount}</span>
        )}
      </button>
      {menuOpen && !disabled && (
        <div className="rs-editor-eye-menu" role="menu" aria-label="审稿批注 / 显示类型">
          <div className="rs-editor-eye-menu-title">审稿批注 / 显示类型</div>
          {(['block', 'warn', 'info'] as const).map((severity) => (
            <label key={severity} className="rs-editor-eye-menu-item">
              <input
                type="checkbox"
                checked={visibleSeverities[severity]}
                onChange={() => toggleSeverity(severity)}
                aria-label={SEVERITY_LABEL[severity]}
              />
              <span>{SEVERITY_LABEL[severity]}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  )
}
