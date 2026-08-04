import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppTitleBar } from './components/titlebar/AppTitleBar'
import { ProviderBadge } from './components/titlebar/ProviderBadge'
import { SidebarContent } from './components/sidebar/SidebarContent'
import { SidebarPeekPortal } from './components/sidebar/SidebarPeekPortal'
import { CanvasView } from './components/canvas/CanvasView'
import { useGateListenerRepoint } from './hooks/use-gate-listener-repoint'
import { usePipelineSurfaces } from './hooks/use-pipeline-surfaces'
import { ConsolePanel } from './components/canvas/ConsolePanel'
import { OutlinerRunProvider } from './components/canvas/outline-workshop/OutlinerRunContext'
import { runWorkshopDirtyGuard } from './components/canvas/outline-workshop/workshop-dirty-registry'
import { RightSidebar } from './components/right-sidebar/RightSidebar'
import { GlobalSearchModal } from './components/overlays/GlobalSearchModal'
import { AddToDialoguePopup } from './components/overlays/AddToDialoguePopup'
import { BookPickerModal } from './components/book/BookPickerModal'
import { AdoptToBookModal } from './components/book/AdoptToBookModal'
import { BookshelfPage } from './components/bookshelf/BookshelfPage'
import { EditorTabsProvider } from './hooks/use-editor-tabs'
import { RunTabsProvider } from './hooks/use-run-tabs'
import { RightSidebarProvider } from './hooks/use-right-sidebar'
import { WorkshopAuditTabProvider } from './hooks/useWorkshopAuditTab'
import { FoundationWeakLinksTabProvider } from './hooks/useFoundationWeakLinksTab'
import { useTheme } from './hooks/use-theme'
import { useTabs } from './hooks/use-tabs'
import { useBook } from './hooks/use-book'
import { useBeginChapter, chapterLiveRunToRunState, type RunState } from './hooks/use-begin-chapter'
import { shouldResetOnDismiss } from './utils/dismiss-policy'
import { routeStagedResume } from './utils/staged-takeover-router'
import { useLiveRunAutoOpen } from './hooks/use-live-run-auto-open'
import { useLiveRuns } from './hooks/use-live-runs'
import { useBookBibleRun } from './hooks/use-bookbible-run'
import { useRuns } from './hooks/use-runs'
import { selectResumableStagedRuns } from './utils/staged-run-selection'
import { useScratchSessions } from './hooks/use-scratch-sessions'
import { useBookSessions } from './hooks/use-book-sessions'
import { RunGateProvider } from './contexts/run-gate'
import { RunGateStoreProvider } from './contexts/run-gate-store'
import { LogsProvider } from './contexts/LogsContext'
import { PromptsProvider } from './contexts/PromptsContext'
import { SkillsProvider } from './contexts/SkillsContext'
import { SettingsProvider, useSettings } from './contexts/SettingsContext'
import type {
  ChatMessageMetadata,
  ModelOverrideKey,
  ScopeRef,
  Session,
  SessionRef,
} from '../../shared/session'

type SidebarState = 'expanded' | 'collapsed'

export function App() {
  return (
    <LogsProvider>
      <PromptsProvider>
        <SkillsProvider>
          <SettingsProvider>
            <AppContent />
          </SettingsProvider>
        </SkillsProvider>
      </PromptsProvider>
    </LogsProvider>
  )
}

function AppContent() {
  useTheme()
  const useBookHook = useBook()
  const { current: currentBook } = useBookHook
  const scope: ScopeRef = useMemo(
    () =>
      currentBook
        ? { kind: 'book', bookId: currentBook.bookId }
        : { kind: 'scratch' },
    [currentBook?.bookId],
  )
  const { tabs, activeTabId, openSession, closeTab, setActive, newTab } = useTabs(scope)

  // Unconditional hook calls per the rules of hooks:
  const scratchSessions = useScratchSessions()
  const bookSessions = useBookSessions(scope.kind === 'book' ? scope.bookId : null)

  const activeRefs = scope.kind === 'scratch' ? scratchSessions.refs : bookSessions.refs

  const [sidebarState, setSidebarState] = useState<SidebarState>('expanded')
  const [hoverPeek, setHoverPeek] = useState(false)
  const [rightOpen, setRightOpen] = useState(true)
  const [showSearch, setShowSearch] = useState(false)
  const { openSettings } = useSettings()
  const [bookPickerTab, setBookPickerTab] = useState<
    'recent' | 'new' | null
  >(null)
  const [activeView, setActiveView] = useState<'workshop' | 'bookshelf'>('workshop')
  const handleOpenBookshelf = useCallback(async () => {
    if (activeView === 'bookshelf') return
    if (!(await runWorkshopDirtyGuard())) return
    setActiveView('bookshelf')
  }, [activeView])
  const handleToggleBookshelf = useCallback(async () => {
    if (activeView === 'bookshelf') {
      setActiveView('workshop')
      return
    }
    await handleOpenBookshelf()
  }, [activeView, handleOpenBookshelf])
  const [adoptingSession, setAdoptingSession] = useState<Session | null>(null)
  // Chapter Console is the sole global pipeline surface (auto-open + manual).
  // BookBible runs surface only inside ArchitectWorkshop — no global drawer.
  // consoleOpen lives in usePipelineSurfaces (declared below, after chapter
  // run-in-flight booleans it depends on).
  const [consoleView, setConsoleView] = useState<'status' | 'routing'>('status')
  // outlineWorkshopOpen hoisted from CanvasView so App can trigger it from the
  // parnassus:open-workshop-proposal listener (opens the workshop to review).
  const [outlineWorkshopOpen, setOutlineWorkshopOpen] = useState(false)

  // Stable identity handlers — CanvasView's bookId-reset effect depends on
  // onCloseOutlineWorkshop. If these were inline arrows (new identity each
  // render), the effect would fire on every App re-render and close the
  // workshop instantly after the user opens it.
  const handleOpenOutlineWorkshop = useCallback(() => setOutlineWorkshopOpen(true), [])
  const handleCloseOutlineWorkshop = useCallback(() => setOutlineWorkshopOpen(false), [])
  const revealRightSidebar = useCallback(() => setRightOpen(true), [])

  const peekTimer = useRef<number | null>(null)

  const {
    state: runState,
    rewrittenConflicts,
    begin,
    resolveRevise,
    abort,
    takeover,
    reset,
    resolveStoryConflict,
    dismissStoryConflict,
    revokeStoryConflict,
  } = useBeginChapter()

  const runGate = useMemo(() => ({
    state: runState,
    rewrittenConflicts,
    begin,
    resolveRevise,
    abort,
    takeover,
    reset,
    resolveStoryConflict,
    dismissStoryConflict,
    revokeStoryConflict,
  }), [runState, rewrittenConflicts, begin, resolveRevise, abort, takeover, reset,
       resolveStoryConflict, dismissStoryConflict, revokeStoryConflict])
  const { runs, refresh: refreshRuns } = useRuns()
  // SP-K field bug: superseded staged runs (a later completed run exists for
  // the same chapter) must not drive the begin-chapter default — see
  // selectResumableStagedRuns.
  const stagedRuns = useMemo(
    () => selectResumableStagedRuns(runs, currentBook?.bookId),
    [currentBook?.bookId, runs],
  )
  // T5: also reflect the LiveRunRegistry's chapter-write run so the begin-chapter
  // button and the Agents kanban agree on a single source of truth (additive —
  // the App-level runState already survives view switches via ship①).
  const { runs: liveRuns } = useLiveRuns()
  const liveChapterRunning = liveRuns.some(
    (r) =>
      r.type === 'chapter-write' &&
      r.bookId === currentBook?.bookId &&
      r.status === 'running',
  )
  const chapterRunInFlight =
    runState.status === 'running' ||
    runState.status === 'awaiting-revise-decision' ||
    runState.status === 'aborting' ||
    liveChapterRunning
  // BookBible active only for concurrency guard (Canvas chapter-start / runInFlight).
  // No global drawer or isPipelineOpen crowding — Workshop owns the run surface.
  const bookbibleState = useBookBibleRun()
  const bookbibleRunInFlight = bookbibleState?.status === 'running'
  const runInFlight = chapterRunInFlight || bookbibleRunInFlight

  // Ship 3 follow-up — the console reads useBeginChapter's runState, but after
  // abort+resume the resumed run lives only in the LiveRunRegistry (this hook's
  // runState was reset to idle by event:run-purged / a runId mismatch). Fall back
  // to a live-run-derived ticket so the panel shows the running chapter instead of
  // the blank 未有排场 state (panel 罢工 fix).
  const liveChapterRun = liveRuns.find(
    (r) =>
      r.type === 'chapter-write' &&
      r.bookId === currentBook?.bookId &&
      (r.status === 'running' || r.status === 'blocked'),
  )
  const consoleRunState =
    runState.status === 'idle' && liveChapterRun && liveChapterRun.type === 'chapter-write'
      ? chapterLiveRunToRunState(liveChapterRun, Date.now())
      : runState

  // Chapter Console auto-open only (chapterRunInFlight). BookBible never drives
  // global surfaces — not drawer, not isPipelineOpen.
  const { consoleOpen, setConsoleOpen } = usePipelineSurfaces(chapterRunInFlight)

  const handleTogglePipeline = () => {
    setConsoleOpen((open) => {
      const next = !open
      if (next) {
        setConsoleView('status')
      }
      return next
    })
  }

  const expanded = sidebarState === 'expanded'
  const showPeek = !expanded && hoverPeek

  // Global keyboard shortcuts: ⌘B sidebar · ⌘K search · ⌘, settings · ⌘O book picker · ⌘L bookshelf/workshop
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
        openSettings()
      } else if (key === 'o') {
        e.preventDefault()
        setBookPickerTab('recent')
      } else if (key === 'l') {
        e.preventDefault()
        void handleToggleBookshelf()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleToggleBookshelf, openSettings])

  const cancelLeave = () => {
    if (peekTimer.current !== null) {
      window.clearTimeout(peekTimer.current)
      peekTimer.current = null
    }
  }
  const startLeave = () => {
    peekTimer.current = window.setTimeout(() => setHoverPeek(false), 210)
  }

  async function preWriteScratchUiState(sessionId: string) {
    const existing = await window.muses.uiState.read({ kind: 'scratch' })
    const openTabs = existing.openTabs.includes(sessionId)
      ? existing.openTabs
      : [...existing.openTabs, sessionId]
    await window.muses.uiState.write(
      { kind: 'scratch' },
      { openTabs, activeTabId: sessionId },
    )
  }

  async function preWriteBookUiState(bookId: string, sessionId: string) {
    const bookScope: ScopeRef = { kind: 'book', bookId }
    const existing = await window.muses.uiState.read(bookScope)
    const openTabs = existing.openTabs.includes(sessionId)
      ? existing.openTabs
      : [...existing.openTabs, sessionId]
    await window.muses.uiState.write(bookScope, { openTabs, activeTabId: sessionId })
  }

  /**
   * Open a session from sidebar / Oracle no-tab. Returns true on success,
   * false when dirty-guard declines (fail-closed for awaiters like Oracle).
   */
  async function openSessionFromSidebar(ref: SessionRef): Promise<boolean> {
    const current = useBookHook.current

    if (ref.scope === 'scratch') {
      if (current === null) {
        openSession(ref.id)
        setActiveView('workshop')
        return true
      }
      // useBook.close() returns false when the dirty guard is declined —
      // in that case don't switch the view; the user refused to leave the
      // current book. On success, preWriteScratchUiState runs inside the
      // beforeClose callback BEFORE setCurrent(null)/scope-flips so useTabs
      // reads the correct scratch uiState on the scope change. (bela r3)
      const closed = await useBookHook.close(() => preWriteScratchUiState(ref.id))
      if (!closed) return false
      setActiveView('workshop')
      return true
    }

    if (ref.bookId === null) {
      throw new Error(`Book session ${ref.id} is missing bookId`)
    }
    if (current?.bookId === ref.bookId) {
      openSession(ref.id)
      setActiveView('workshop')
      return true
    }

    const targetBook = useBookHook.recent.find((book) => book.bookId === ref.bookId)
    if (!targetBook) {
      throw new Error(`Book ${ref.bookId} not in recent list`)
    }
    await preWriteBookUiState(targetBook.bookId, ref.id)
    // useBookHook.open returns null when the Workshop dirty guard is
    // declined — in that case don't switch the view (the user refused
    // to leave the current book). (bela review #2)
    const summary = await useBookHook.open(targetBook.path)
    if (summary) {
      setActiveView('workshop')
      return true
    }
    return false
  }

  async function createScratchFromSidebar() {
    const ref = await window.muses.session.createScratch()
    if (ref) await openSessionFromSidebar(ref)
  }

  const onSessionRename = async (id: string, newTitle: string) => {
    await window.muses?.session.rename(id, newTitle)
  }

  const onSessionDelete = async (id: string) => {
    await window.muses?.session.delete(id)
  }

  const onSessionTogglePin = async (id: string) => {
    await window.muses?.session.togglePin(id)
  }

  const noActiveSessionProps = {
    scope,
    refs: activeRefs,
    onOpenSession: openSessionFromSidebar,
    onNewSession: () => void newTab(),
    onCreateBook: () => setBookPickerTab('new'),
  }

  const handleTakeoverStagedRun = async (chapter: number, modelOverride?: ModelOverrideKey) => {
    // 止血: a staged run parked at a decision gate (awaiting_decisions /
    // awaiting_continuity_acceptance) must NOT go through takeover — in prod
    // that re-runs the pipeline destructively (burns cost, flips the run to
    // aborted, strands the good draft). Surface it instead so the user can
    // purge/clean the slot. Non-gate (writing/revising) staged runs keep the
    // normal resumable takeover path.
    await routeStagedResume(chapter, {
      runs,
      bookId: currentBook?.bookId,
      takeover: async (ch) => {
        await takeover(ch, modelOverride)
        setConsoleOpen(true)
        await refreshRuns()
      },
      surface: (run) => {
        window.dispatchEvent(
          new CustomEvent('parnassus:open-run', {
            detail: { ...run, status: 'staged' },
          }),
        )
        // Reveal the right sidebar so the surfaced run's 清除/purge banner is
        // reachable (RightSidebar switches to the Transcript division on
        // parnassus:open-run).
        setRightOpen(true)
      },
    })
  }

  useEffect(() => {
    const onTakeover = (event: Event) => {
      const chapter = (event as CustomEvent<{ chapter?: unknown }>).detail?.chapter
      if (typeof chapter !== 'number') return
      void handleTakeoverStagedRun(chapter)
    }
    window.addEventListener('parnassus:takeover-staged-run', onTakeover)
    return () => window.removeEventListener('parnassus:takeover-staged-run', onTakeover)
  }, [handleTakeoverStagedRun])

  // Ship 3 §3c — repoint the retired drawer's gate listeners onto the run-tab:
  // resolve the run's chapter and open it in ReviewBoard, or fall back to the
  // console status view when no chapter resolves. (open-workshop-proposal is
  // unrelated and stays a plain listener below.)
  useGateListenerRepoint(runs, liveRuns, {
    onReveal: () => setRightOpen(true),
    onFallback: () => {
      setConsoleView('status')
      setConsoleOpen(true)
    },
  })

  useEffect(() => {
    const handleOpenWorkshop = () => {
      setOutlineWorkshopOpen(true)
    }
    window.addEventListener('parnassus:open-workshop-proposal', handleOpenWorkshop)
    return () => {
      window.removeEventListener('parnassus:open-workshop-proposal', handleOpenWorkshop)
    }
  }, [])

  const shellStyle = {
    '--sidebar-col': expanded ? 'var(--w-sidebar)' : '0px',
    '--right-col': rightOpen ? 'var(--w-right-sidebar)' : '0px',
  } as React.CSSProperties

  return (
    <RunGateStoreProvider>
    <RunGateProvider value={runGate}>
    <RightSidebarProvider>
    <EditorTabsProvider scope={scope}>
    <RunTabsProvider>
    <WorkshopAuditTabProvider onReveal={revealRightSidebar}>
    <FoundationWeakLinksTabProvider onReveal={revealRightSidebar}>
    <LiveRunAutoOpenBridge state={runState} bookId={currentBook?.bookId ?? 'scratch'} />
    <div className="app-shell" style={shellStyle}>
      <AppTitleBar
        tabs={tabs}
        activeTabId={activeTabId ?? ''}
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
        onSelectTab={setActive}
        onCloseTab={closeTab}
        onAddTab={() => void newTab()}
        trailing={<ProviderBadge onClick={() => openSettings()} />}
      />
      <SidebarContent
        activeTabId={activeTabId}
        onOpenSession={openSessionFromSidebar}
        onNewBook={() => setBookPickerTab('new')}
        onNewScratch={() => void createScratchFromSidebar()}
        onRename={onSessionRename}
        onDelete={onSessionDelete}
        onTogglePin={onSessionTogglePin}
        onOpenSettings={() => openSettings()}
        onOpenBookshelf={() => { void handleOpenBookshelf() }}
      />
      {showPeek && (
        <SidebarPeekPortal
          activeTabId={activeTabId}
          onOpenSession={openSessionFromSidebar}
          onNewBook={() => setBookPickerTab('new')}
          onNewScratch={() => void createScratchFromSidebar()}
          onMouseEnter={cancelLeave}
          onMouseLeave={startLeave}
          onRename={onSessionRename}
          onDelete={onSessionDelete}
          onTogglePin={onSessionTogglePin}
          onOpenSettings={() => openSettings()}
          onOpenBookshelf={() => { void handleOpenBookshelf() }}
        />
      )}
      {activeView === 'bookshelf' ? (
        <div className="bookshelf-page">
          <BookshelfPage
            onClose={() => setActiveView('workshop')}
            onCreateBook={() => setBookPickerTab('new')}
          />
        </div>
      ) : (
        <OutlinerRunProvider
          bookId={currentBook?.bookId ?? null}
        >
          <CanvasView
            activeSessionId={activeTabId}
            onToggleRightSidebar={() => setRightOpen((o) => !o)}
            isRightSidebarVisible={rightOpen}
            onTogglePipeline={handleTogglePipeline}
            isPipelineOpen={consoleOpen}
            isRoutingOpen={consoleOpen && consoleView === 'routing'}
            onToggleRouting={() => {
              if (consoleOpen && consoleView === 'routing') {
                setConsoleOpen(false)
                setConsoleView('status')
              } else {
                setConsoleOpen(true)
                setConsoleView('routing')
              }
            }}
            onBeginChapter={(
              chapter,
              tag,
              metadata?: ChatMessageMetadata,
              opts?: { ignorePlan?: boolean; usePlan?: boolean },
            ) => void begin(chapter, tag, metadata, opts)}
            runInFlight={runInFlight}
            runningChapter={runState.chapter}
            stagedRuns={stagedRuns}
            onTakeoverStagedRun={(chapter, modelOverride) =>
              void handleTakeoverStagedRun(chapter, modelOverride)}
            onOpenBookPicker={() => setBookPickerTab('recent')}
            onOpenNewBookWizard={() => setBookPickerTab('new')}
            onOpenSettings={() => openSettings()}
            noActiveSessionProps={noActiveSessionProps}
            onAdopt={(session) => setAdoptingSession(session)}
            outlineWorkshopOpen={outlineWorkshopOpen}
            onOpenOutlineWorkshop={handleOpenOutlineWorkshop}
            onCloseOutlineWorkshop={handleCloseOutlineWorkshop}
          />
          {consoleOpen && (
            <ConsolePanel
              onClose={() => {
                setConsoleOpen(false)
                // Ship 3: migrated from the retired chapter drawer's dismiss —
                // preserve a still-parked run so reopening restores its gate;
                // only clear when the run is already terminal.
                if (shouldResetOnDismiss(runState.status)) reset()
              }}
              runState={consoleRunState}
              onAbort={() => void abort()}
              view={consoleView}
              onOpenRouting={() => setConsoleView('routing')}
              onBackToStatus={() => setConsoleView('status')}
            />
          )}
        </OutlinerRunProvider>
      )}
      <RightSidebar activeSessionId={activeTabId} />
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
      {bookPickerTab !== null && (
        <BookPickerModal
          onClose={() => setBookPickerTab(null)}
          initialTab={bookPickerTab}
        />
      )}
      {adoptingSession && (
        <AdoptToBookModal
          session={adoptingSession}
          onClose={() => setAdoptingSession(null)}
          onBookRefresh={useBookHook.refresh}
        />
      )}
    </div>
    </FoundationWeakLinksTabProvider>
    </WorkshopAuditTabProvider>
    </RunTabsProvider>
    </EditorTabsProvider>
    </RightSidebarProvider>
    </RunGateProvider>
    </RunGateStoreProvider>
  )
}

function LiveRunAutoOpenBridge({
  state,
  bookId,
}: {
  state: Pick<RunState, 'runId' | 'chapter' | 'status'>
  bookId: string
}) {
  useLiveRunAutoOpen(state, bookId)
  return null
}
