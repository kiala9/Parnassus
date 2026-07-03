import type { ReactNode } from 'react'
import { IconPlus, IconX } from '../icons'

export interface RsTab {
  id: string
  title: string
  icon?: ReactNode
  /** SP-K T7: compact marker after the title (e.g. foreign-book pill). */
  badge?: ReactNode
}

export interface RsTabsProps {
  tabs: RsTab[]
  activeId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onAdd: () => void
  /**
   * When true, the close button stays visible on the last remaining tab so
   * callers can close it to reach an empty state (e.g. EditorDivision returns
   * to NoFileSelectedState). Default false preserves chat-tab behavior where
   * an always-present session is expected.
   */
  allowEmpty?: boolean
  showAdd?: boolean
  /** Right-aligned extra content on the strip (e.g. run fault chip). */
  trailing?: ReactNode
}

export function RsTabs({ tabs, activeId, onSelect, onClose, onAdd, allowEmpty = false, showAdd = true, trailing }: RsTabsProps) {
  const showCloseOnSingle = allowEmpty || tabs.length > 1
  return (
    <div className="rs-tab-strip">
      <div className="rs-tab-list">
        {tabs.map((t) => (
          <button
            key={t.id}
            className={`rs-tab${t.id === activeId ? ' rs-tab-active' : ''}`}
            onClick={() => onSelect(t.id)}
          >
            {t.icon && <span className="rs-tab-icon">{t.icon}</span>}
            <span className="rs-tab-label">{t.title}</span>
            {t.badge}
            {showCloseOnSingle && (
              <span
                className="rs-tab-close"
                role="button"
                tabIndex={-1}
                aria-label="Close tab"
                onMouseDown={(e) => {
                  e.stopPropagation()
                  e.preventDefault()
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  onClose(t.id)
                }}
              >
                <IconX size={9} />
              </span>
            )}
          </button>
        ))}
      </div>
      {showAdd && (
        <button className="rs-tab-add" onClick={onAdd} title="新建">
          <IconPlus size={11} />
        </button>
      )}
      {trailing}
    </div>
  )
}
