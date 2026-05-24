import type { ReactNode } from 'react'
import { IconPlus, IconX } from '../icons'

export interface RsTab {
  id: string
  title: string
  icon?: ReactNode
}

export interface RsTabsProps {
  tabs: RsTab[]
  activeId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onAdd: () => void
}

export function RsTabs({ tabs, activeId, onSelect, onClose, onAdd }: RsTabsProps) {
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
            {tabs.length > 1 && (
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
      <button className="rs-tab-add" onClick={onAdd} title="新建">
        <IconPlus size={11} />
      </button>
    </div>
  )
}
