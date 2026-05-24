import { useEffect, useRef, useState } from 'react'
import { AppTitleBar } from './components/titlebar/AppTitleBar'
import { ProviderBadge } from './components/titlebar/ProviderBadge'
import { SidebarContent } from './components/sidebar/SidebarContent'
import { SidebarPeekPortal } from './components/sidebar/SidebarPeekPortal'
import { CanvasView } from './components/canvas/CanvasView'
import { PipelineRunDrawer } from './components/canvas/PipelineRunDrawer'
import { RightSidebar } from './components/right-sidebar/RightSidebar'
import { MusesPipelinePopover } from './components/overlays/MusesPipelinePopover'
import { GlobalSearchModal } from './components/overlays/GlobalSearchModal'
import { AddToDialoguePopup } from './components/overlays/AddToDialoguePopup'
import { SettingsModal } from './components/settings/SettingsModal'
import { BookPickerModal } from './components/book/BookPickerModal'
import { useTheme } from './hooks/use-theme'
import { useTabs } from './hooks/use-tabs'
import { useBeginChapter } from './hooks/use-begin-chapter'
import { WORKSPACES, INITIAL_TABS } from './mock-data'

type SidebarState = 'expanded' | 'collapsed'

export function App() {
  useTheme()
  const { tabs, activeId, setActiveId, addTab, closeTab } = useTabs(INITIAL_TABS)
  const [sidebarState, setSidebarState] = useState<SidebarState>('expanded')
  const [hoverPeek, setHoverPeek] = useState(false)
  const [rightOpen, setRightOpen] = useState(true)
  const [showPipeline, setShowPipeline] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [bookPickerTab, setBookPickerTab] = useState<
    'recent' | 'new' | null
  >(null)
  const [drawerVisible, setDrawerVisible] = useState(false)

  const peekTimer = useRef<number | null>(null)

  const { state: runState, begin, resolveRevise, abort, reset } = useBeginChapter()
  const runInFlight =
    runState.status === 'running' || runState.status === 'awaiting-revise-decision'

  // Show drawer when a run starts; auto-hide handled inside drawer for completed.
  useEffect(() => {
    if (runState.status === 'running' || runState.status === 'awaiting-revise-decision') {
      setDrawerVisible(true)
    }
  }, [runState.status])

  const expanded = sidebarState === 'expanded'
  const showPeek = !expanded && hoverPeek

  // Global keyboard shortcuts: ⌘B sidebar · ⌘K search · ⌘, settings · ⌘O book picker
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (!mod) return
      const key = e.key.toLowerCase()
      if (key === 'b') {
        e.preventDefault()
        setSidebarState((s) => (s === 'expanded' ? 'collapsed' : 'expanded'))
      } else if (key === 'k') {
        e.preventDefault()
        setShowSearch(true)
      } else if (e.key === ',') {
        e.preventDefault()
        setShowSettings(true)
      } else if (key === 'o') {
        e.preventDefault()
        setBookPickerTab('recent')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const cancelLeave = () => {
    if (peekTimer.current !== null) {
      window.clearTimeout(peekTimer.current)
      peekTimer.current = null
    }
  }
  const startLeave = () => {
    peekTimer.current = window.setTimeout(() => setHoverPeek(false), 210)
  }

  const shellStyle = {
    '--sidebar-col': expanded ? 'var(--w-sidebar)' : '0px',
    '--right-col': rightOpen ? 'var(--w-right-sidebar)' : '0px',
  } as React.CSSProperties

  return (
    <div className="app-shell" style={shellStyle}>
      <AppTitleBar
        tabs={tabs}
        activeTabId={activeId}
        isSidebarPinned={expanded}
        onToggleSidebar={() =>
          setSidebarState((s) => (s === 'expanded' ? 'collapsed' : 'expanded'))
        }
        onSidebarHoverEnter={() => {
          if (!expanded) {
            cancelLeave()
            setHoverPeek(true)
          }
        }}
        onSidebarHoverLeave={() => {
          if (!expanded) startLeave()
        }}
        onOpenSearch={() => setShowSearch(true)}
        onSelectTab={setActiveId}
        onCloseTab={closeTab}
        onAddTab={addTab}
        trailing={<ProviderBadge onClick={() => setShowSettings(true)} />}
      />
      {expanded && <SidebarContent workspaces={WORKSPACES} />}
      {showPeek && (
        <SidebarPeekPortal
          workspaces={WORKSPACES}
          onMouseEnter={cancelLeave}
          onMouseLeave={startLeave}
        />
      )}
      <CanvasView
        onToggleRightSidebar={() => setRightOpen((o) => !o)}
        isRightSidebarVisible={rightOpen}
        onTogglePipeline={() => setShowPipeline((s) => !s)}
        isPipelineOpen={showPipeline}
        onBeginChapter={(chapter, tag) => void begin(chapter, tag)}
        runInFlight={runInFlight}
        onOpenBookPicker={() => setBookPickerTab('recent')}
        onOpenNewBookWizard={() => setBookPickerTab('new')}
        onOpenSettings={() => setShowSettings(true)}
      />
      {rightOpen && <RightSidebar />}
      {showPipeline && <MusesPipelinePopover onClose={() => setShowPipeline(false)} />}
      <AddToDialoguePopup
        onAddToDialog={() => window.getSelection()?.removeAllRanges()}
        onQuoteToSideChat={() => {
          const sel = window.getSelection()
          if (!sel || sel.rangeCount === 0) return
          const range = sel.getRangeAt(0)
          const node = range.commonAncestorContainer
          const el = node.nodeType === 1 ? (node as Element) : node.parentElement
          const msgEl = el?.closest('[data-msg-id]') as HTMLElement | null
          const msgId = msgEl?.dataset['msgId']
          sel.removeAllRanges()
          if (msgId != null) {
            window.dispatchEvent(
              new CustomEvent('parnassus:open-side-chat', { detail: { msgId } }),
            )
          }
        }}
      />
      {showSearch && <GlobalSearchModal onClose={() => setShowSearch(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      {bookPickerTab !== null && (
        <BookPickerModal
          onClose={() => setBookPickerTab(null)}
          initialTab={bookPickerTab}
        />
      )}
      {drawerVisible && (
        <PipelineRunDrawer
          state={runState}
          onResolveRevise={(action) => void resolveRevise(action)}
          onAbort={() => void abort()}
          onDismiss={() => {
            setDrawerVisible(false)
            reset()
          }}
        />
      )}
    </div>
  )
}
