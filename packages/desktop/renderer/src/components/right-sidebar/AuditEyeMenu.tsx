import { useEffect, useRef, useState } from 'react'
import { IconEye } from '../icons'
import { SEVERITY_LABEL } from './audit-severity-label'

const MENU_DELAY_MS = 120

type AuditSeverity = 'block' | 'warn' | 'info'

interface AuditEyeMenuProps {
  unresolvedCount: number
  hasReport: boolean
  auditOpen: boolean
  onToggle: () => void
  visibleSeverities: { block: boolean; warn: boolean; info: boolean }
  onToggleSeverity: (s: AuditSeverity) => void
  activeTab: 'placed' | 'unplaced'
  onTab: (t: 'placed' | 'unplaced') => void
  placed: {
    issueId: string
    severity: AuditSeverity
    dimension: string
    snippet: string
    line: number
  }[]
  unplaced: {
    issueId: string
    severity: AuditSeverity
    dimension: string
    snippet: string
  }[]
  onLocate: (line: number) => void
  onExpandUnplaced: (issueId: string) => void
}

export function AuditEyeMenu({
  unresolvedCount,
  hasReport,
  auditOpen,
  onToggle,
  visibleSeverities,
  onToggleSeverity,
  activeTab,
  onTab,
  placed,
  unplaced,
  onLocate,
  onExpandUnplaced,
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

  const activeRows = activeTab === 'placed' ? placed : unplaced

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
        disabled={!hasReport}
        title={!hasReport ? '本章暂无审稿意见' : auditOpen ? '隐藏审稿批注' : '显示审稿批注'}
        aria-label="审稿批注"
        aria-haspopup="true"
        aria-expanded={menuOpen}
      >
        <IconEye size={13} />
        {unresolvedCount > 0 && (
          <span className="rs-editor-eye-badge">{unresolvedCount}</span>
        )}
      </button>
      {menuOpen && hasReport && (
        <div className="rs-editor-eye-console" role="menu" aria-label="审稿批注">
          <div className="rs-editor-eye-console-title">审稿批注</div>
          <div className="rs-editor-eye-console-filters">
            {(['block', 'warn', 'info'] as const).map((severity) => (
              <label
                key={severity}
                className={`rs-editor-eye-console-filter${visibleSeverities[severity] ? ' is-checked' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={visibleSeverities[severity]}
                  onChange={() => onToggleSeverity(severity)}
                  aria-label={SEVERITY_LABEL[severity]}
                />
                <span className={`rs-editor-eye-severity-dot rs-editor-eye-severity-dot-${severity}`} />
                <span>{SEVERITY_LABEL[severity]}</span>
              </label>
            ))}
          </div>
          <div className="rs-editor-eye-console-divider" />
          <div className="rs-editor-eye-console-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              className={`rs-editor-eye-console-tab${activeTab === 'placed' ? ' is-active' : ''}`}
              aria-selected={activeTab === 'placed'}
              onClick={() => onTab('placed')}
            >
              已定位 ({placed.length})
            </button>
            <button
              type="button"
              role="tab"
              className={`rs-editor-eye-console-tab${activeTab === 'unplaced' ? ' is-active' : ''}`}
              aria-selected={activeTab === 'unplaced'}
              onClick={() => onTab('unplaced')}
            >
              无法定位 ({unplaced.length})
            </button>
          </div>
          <div className="rs-editor-eye-console-list">
            {activeRows.length === 0 ? (
              <div className="rs-editor-eye-console-empty">暂无批注</div>
            ) : (
              activeRows.map((row) => (
                <button
                  key={row.issueId}
                  type="button"
                  className="rs-editor-eye-console-row"
                  onClick={() => {
                    if (activeTab === 'placed') {
                      onLocate((row as (typeof placed)[number]).line)
                    } else {
                      onExpandUnplaced(row.issueId)
                    }
                  }}
                >
                  <span className={`rs-editor-eye-severity-dot rs-editor-eye-severity-dot-${row.severity}`} />
                  <span className="rs-editor-eye-console-dimension">{row.dimension}</span>
                  <span className="rs-editor-eye-console-snippet">{row.snippet}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
