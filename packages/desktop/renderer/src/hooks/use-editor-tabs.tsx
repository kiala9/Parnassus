import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { ScopeRef, UiState } from '../../../shared/session'

export interface EditorTab {
  id: string
  relPath: string
  title: string
}

export interface UseEditorTabsReturn {
  tabs: EditorTab[]
  activeTabId: string | null
  openFile: (input: { relPath: string; title: string }) => void
  closeTab: (id: string) => void
  setActive: (id: string) => void
  loading: boolean
}

const DEBOUNCE_MS = 200

function genId(): string {
  // ts36 + rand6 — project convention (no external dep)
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 8)
  return `tab_${ts}_${rand}`
}

function scopeKey(scope: ScopeRef): string {
  return scope.kind === 'scratch' ? 'scratch' : `book:${scope.bookId}`
}

/**
 * Raw hook. Each call creates an independent state instance — use only when
 * a single owner needs the editor-tabs lifecycle (tests, the provider below).
 * Application code should use `useEditorTabsContext()` so RightSidebar and
 * EditorDivision share one source of truth (P3-2 hotfix B1).
 */
export function useEditorTabs(scope: ScopeRef): UseEditorTabsReturn {
  const [tabs, setTabs] = useState<EditorTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const reqId = useRef(0)
  const writeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastScopeKey = useRef<string>(scopeKey(scope))
  const key = scopeKey(scope)

  // Load initial state on scope change (also cancels any in-flight load)
  useEffect(() => {
    lastScopeKey.current = key
    const id = ++reqId.current
    setLoading(true)
    void (async () => {
      try {
        const state = (await window.muses?.uiState.read(scope)) ?? null
        if (id !== reqId.current) return
        const next = state?.editorTabs
        if (next) {
          const titles: EditorTab[] = next.openFiles.map((f) => ({
            id: f.id,
            relPath: f.relPath,
            title: normalizeTitle(f.title) ?? shortTitle(f.relPath),
          }))
          setTabs(titles)
          setActiveTabId(next.activeFileId ?? null)
        } else {
          setTabs([])
          setActiveTabId(null)
        }
      } finally {
        if (id === reqId.current) setLoading(false)
      }
    })()
    // Cancel any pending debounced write from previous scope so it does not
    // land in the new scope's slot.
    return () => {
      if (writeTimer.current) {
        clearTimeout(writeTimer.current)
        writeTimer.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // Debounced persist whenever tabs / activeTabId changes (after initial load)
  useEffect(() => {
    if (loading) return
    if (writeTimer.current) clearTimeout(writeTimer.current)
    const key = lastScopeKey.current
    writeTimer.current = setTimeout(() => {
      // Guard against scope changing during debounce
      if (key !== scopeKey(scope)) return
      const editorTabs: NonNullable<UiState['editorTabs']> = {
        openFiles: tabs.map((t) => {
          const title = normalizeTitle(t.title)
          return title
            ? { id: t.id, relPath: t.relPath, title }
            : { id: t.id, relPath: t.relPath }
        }),
        activeFileId: activeTabId,
      }
      void (async () => {
        await window.muses?.uiState.write(scope, { editorTabs })
      })()
    }, DEBOUNCE_MS)
    return () => {
      if (writeTimer.current) {
        clearTimeout(writeTimer.current)
        writeTimer.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, activeTabId, loading])

  const openFile = useCallback(
    ({ relPath, title }: { relPath: string; title: string }) => {
      setTabs((prev) => {
        const existing = prev.find((t) => t.relPath === relPath)
        const nextTitle = normalizeTitle(title) ?? shortTitle(relPath)
        if (existing) {
          setActiveTabId(existing.id)
          if (existing.title === nextTitle) return prev
          return prev.map((t) => (t.id === existing.id ? { ...t, title: nextTitle } : t))
        }
        const next: EditorTab = { id: genId(), relPath, title: nextTitle }
        setActiveTabId(next.id)
        return [...prev, next]
      })
    },
    [],
  )

  const closeTab = useCallback((id: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id)
      if (idx === -1) return prev
      const next = prev.filter((t) => t.id !== id)
      setActiveTabId((curActive) => {
        if (curActive !== id) return curActive
        if (next.length === 0) return null
        // Fall back to the tab now at the same index, or the last one.
        const fallback = next[Math.min(idx, next.length - 1)]
        return fallback?.id ?? null
      })
      return next
    })
  }, [])

  const setActive = useCallback((id: string) => {
    setActiveTabId(id)
  }, [])

  return { tabs, activeTabId, openFile, closeTab, setActive, loading }
}

function shortTitle(relPath: string): string {
  // '.swarm/chapters/0001/text.md' → '0001/text.md'; truth.json/0001 kept as-is.
  const parts = relPath.split(/[/\\]/)
  if (parts.length <= 2) return relPath
  return parts.slice(-2).join('/')
}

function normalizeTitle(title: string | undefined): string | undefined {
  const trimmed = title?.trim()
  return trimmed ? trimmed : undefined
}

// ── Provider + context (P3-2 hotfix B1) ──────────────────────────────────
// Mounted in App.tsx above the right-sidebar tree so RightSidebar (for
// openFile via FilesDivision row click) and EditorDivision (for tabs render)
// share one state instance instead of duplicating per-call useEditorTabs.

const EditorTabsContext = createContext<UseEditorTabsReturn | null>(null)

export function EditorTabsProvider({
  scope,
  children,
}: {
  scope: ScopeRef
  children: ReactNode
}) {
  const value = useEditorTabs(scope)
  // useMemo to keep referential equality stable across renders that don't
  // change any of the returned values. The hook already memoizes its
  // callbacks, so this is mostly defensive against `tabs`/`activeTabId`
  // shape-equal re-renders.
  const stable = useMemo(() => value, [
    value.tabs,
    value.activeTabId,
    value.loading,
    value.openFile,
    value.closeTab,
    value.setActive,
  ])
  return (
    <EditorTabsContext.Provider value={stable}>
      {children}
    </EditorTabsContext.Provider>
  )
}

export function useEditorTabsContext(): UseEditorTabsReturn {
  const ctx = useContext(EditorTabsContext)
  if (!ctx) {
    throw new Error(
      'useEditorTabsContext must be used inside EditorTabsProvider',
    )
  }
  return ctx
}
