import type { ReactNode } from 'react'
import { IconMaximize, IconMinus, IconSearch, IconSidebarLeft, IconX } from '../icons'
import { SessionTabStrip } from './SessionTabStrip'
import type { SessionTab } from '../../hooks/use-tabs'

export interface AppTitleBarProps {
  tabs: SessionTab[]
  activeTabId: string
  isSidebarPinned: boolean
  onToggleSidebar: () => void
  onSidebarHoverEnter: () => void
  onSidebarHoverLeave: () => void
  onOpenSearch: () => void
  onSelectTab: (id: string) => void
  onCloseTab: (id: string) => void
  onAddTab: () => void
  trailing?: ReactNode
}

export function AppTitleBar({
  tabs,
  activeTabId,
  isSidebarPinned,
  onToggleSidebar,
  onSidebarHoverEnter,
  onSidebarHoverLeave,
  onOpenSearch,
  onSelectTab,
  onCloseTab,
  onAddTab,
  trailing,
}: AppTitleBarProps) {
  return (
    <header className="title-bar" role="banner">
      <div className="title-bar-leading">
        <button
          className="title-bar-btn"
          onClick={onToggleSidebar}
          onMouseEnter={onSidebarHoverEnter}
          onMouseLeave={onSidebarHoverLeave}
          title="侧边栏 (⌘B)"
          aria-label="Toggle sidebar"
        >
          <IconSidebarLeft size={15} style={{ opacity: isSidebarPinned ? 1 : 0.55 }} />
        </button>
        <button
          className="title-bar-btn"
          onClick={onOpenSearch}
          title="搜索 (⌘K)"
          aria-label="Global search"
        >
          <IconSearch size={15} />
        </button>
      </div>

      <div className="title-bar-tabs">
        <SessionTabStrip
          tabs={tabs}
          activeId={activeTabId}
          onSelect={onSelectTab}
          onClose={onCloseTab}
          onAdd={onAddTab}
        />
      </div>

      <div className="title-bar-trailing">
        {trailing}
        <button
          className="wctl wctl-min"
          aria-label="Minimize"
          onClick={() => window.muses.window.minimize()}
        >
          <IconMinus size={11} />
        </button>
        <button
          className="wctl wctl-max"
          aria-label="Maximize"
          onClick={() => window.muses.window.maximize()}
        >
          <IconMaximize size={11} />
        </button>
        <button
          className="wctl wctl-close"
          aria-label="Close"
          onClick={() => window.muses.window.close()}
        >
          <IconX size={11} />
        </button>
      </div>
    </header>
  )
}
