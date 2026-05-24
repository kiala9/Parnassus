import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EMPTY_UI_STATE, type ScopeRef, type SessionRef, type UiState } from '../../../shared/session'
import { useBookSessions } from './use-book-sessions'
import { useScratchSessions } from './use-scratch-sessions'

export interface SessionTab {
  id: string
  title: string
}

export interface UseTabsResult {
  tabs: SessionTab[]
  activeTabId: string | null
  openSession: (id: string) => void
  closeTab: (id: string) => void
  setActive: (id: string) => void
  newTab: () => Promise<void>
}

const WRITE_DEBOUNCE_MS = 200

interface TabsState extends UiState {
  key: string
}

interface PendingRestore {
  key: string
  state: UiState
}

function scopeKey(s: ScopeRef): string {
  return s.kind === 'scratch' ? 'scratch' : `book:${s.bookId}`
}

export function useTabs(scope: ScopeRef): UseTabsResult {
  // Refs always called (rules of hooks); pick by scope.
  const scratch = useScratchSessions()
  const book = useBookSessions(scope.kind === 'book' ? scope.bookId : null)
  const refs: SessionRef[] = scope.kind === 'scratch' ? scratch.refs : book.refs
  const refsLoading: boolean = scope.kind === 'scratch' ? scratch.loading : book.loading
  const key = scopeKey(scope)

  const [tabsState, setTabsState] = useState<TabsState>(() => ({
    key,
    ...EMPTY_UI_STATE,
  }))
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null)

  const openSessionIds = tabsState.key === key ? tabsState.openTabs : []
  const activeTabId = tabsState.key === key ? tabsState.activeTabId : null

  // Track the scope that any pending write should target.
  const writeScopeRef = useRef<ScopeRef>(scope)
  const pendingWriteRef = useRef<UiState | null>(null)
  const writeTimerRef = useRef<number | null>(null)

  const flushWrite = useCallback(() => {
    if (writeTimerRef.current !== null) {
      window.clearTimeout(writeTimerRef.current)
      writeTimerRef.current = null
    }
    const payload = pendingWriteRef.current
    if (payload !== null) {
      pendingWriteRef.current = null
      void window.muses?.uiState.write(writeScopeRef.current, payload)
    }
  }, [])

  const scheduleWrite = useCallback(
    (openTabs: string[], nextActive: string | null) => {
      pendingWriteRef.current = { openTabs, activeTabId: nextActive }
      if (writeTimerRef.current !== null) {
        window.clearTimeout(writeTimerRef.current)
      }
      writeTimerRef.current = window.setTimeout(() => {
        flushWrite()
      }, WRITE_DEBOUNCE_MS)
    },
    [flushWrite],
  )

  // Scope-keyed effect: on scope change, flush old + read new. The restored
  // state is applied only after current-scope refs finish loading below, so a
  // stale persisted activeTabId never reaches useSession.
  useEffect(() => {
    flushWrite()
    writeScopeRef.current = scope
    const restoreKey = key

    let cancelled = false
    setPendingRestore(null)
    setTabsState((prev) => {
      if (
        prev.key === restoreKey &&
        prev.openTabs.length === 0 &&
        prev.activeTabId === null
      ) {
        return prev
      }
      return { key: restoreKey, ...EMPTY_UI_STATE }
    })
    void (async () => {
      const state = (await window.muses?.uiState.read(scope)) ?? EMPTY_UI_STATE
      if (cancelled) return
      setPendingRestore({ key: restoreKey, state })
    })()

    return () => {
      cancelled = true
      flushWrite()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, flushWrite])

  useEffect(() => {
    if (pendingRestore === null || pendingRestore.key !== key || refsLoading) return

    const validIds = new Set(refs.map((r) => r.id))
    const restoredOpenTabs = pendingRestore.state.openTabs.filter((id) => validIds.has(id))
    const restoredActive = pendingRestore.state.activeTabId
    const activeIsOpen =
      restoredActive !== null && restoredOpenTabs.includes(restoredActive)
    const nextActive = activeIsOpen ? restoredActive : (restoredOpenTabs[0] ?? null)
    const nextState: TabsState = {
      key,
      openTabs: restoredOpenTabs,
      activeTabId: nextActive,
    }

    setTabsState(nextState)
    setPendingRestore((prev) => (prev?.key === key ? null : prev))

    if (
      restoredOpenTabs.length !== pendingRestore.state.openTabs.length ||
      nextActive !== pendingRestore.state.activeTabId
    ) {
      scheduleWrite(restoredOpenTabs, nextActive)
    }
  }, [key, pendingRestore, refs, refsLoading, scheduleWrite])

  // Listen for session deletion (sidebar right-click → 删除) and prune any
  // tab pointing to the deleted session. Without this, useSession(staleId)
  // keeps firing `session:read` and surfaces "Session not found" in the
  // error banner.
  useEffect(() => {
    const off = window.muses?.events.onSessionDeleted((p) => {
      setTabsState((prev) => {
        if (prev.key !== key || !prev.openTabs.includes(p.id)) return prev
        const idx = prev.openTabs.indexOf(p.id)
        const next = prev.openTabs.filter((x) => x !== p.id)
        let newActive: string | null = prev.activeTabId
        if (prev.activeTabId === p.id) {
          // Fall to right neighbor; else left neighbor; else null.
          newActive = next[idx] ?? next[idx - 1] ?? null
        }
        scheduleWrite(next, newActive)
        return { ...prev, openTabs: next, activeTabId: newActive }
      })
    })
    return () => {
      off?.()
    }
  }, [key, scheduleWrite])

  const tabs = useMemo<SessionTab[]>(() => {
    const byId = new Map(refs.map((r) => [r.id, r] as const))
    return openSessionIds
      .map((id) => {
        const r = byId.get(id)
        return r ? { id, title: r.title } : null
      })
      .filter((t): t is SessionTab => t !== null)
  }, [openSessionIds, refs])

  const openSession = useCallback(
    (id: string) => {
      setPendingRestore((prev) => (prev?.key === key ? null : prev))
      setTabsState((prev) => {
        const currentOpenTabs = prev.key === key ? prev.openTabs : []
        const next = currentOpenTabs.includes(id) ? currentOpenTabs : [...currentOpenTabs, id]
        scheduleWrite(next, id)
        return { key, openTabs: next, activeTabId: id }
      })
    },
    [key, scheduleWrite],
  )

  const setActive = useCallback(
    (id: string) => {
      setPendingRestore((prev) => (prev?.key === key ? null : prev))
      setTabsState((prev) => {
        const currentOpenTabs = prev.key === key ? prev.openTabs : openSessionIds
        scheduleWrite(currentOpenTabs, id)
        return { key, openTabs: currentOpenTabs, activeTabId: id }
      })
    },
    [key, openSessionIds, scheduleWrite],
  )

  const closeTab = useCallback(
    (id: string) => {
      setPendingRestore((prev) => (prev?.key === key ? null : prev))
      setTabsState((prev) => {
        if (prev.key !== key) return prev
        const idx = prev.openTabs.indexOf(id)
        if (idx < 0) return prev
        const next = prev.openTabs.filter((x) => x !== id)
        let newActive: string | null = prev.activeTabId
        if (prev.activeTabId === id) {
          newActive = next[idx] ?? next[idx - 1] ?? null
        }
        scheduleWrite(next, newActive)
        return { ...prev, openTabs: next, activeTabId: newActive }
      })
    },
    [key, scheduleWrite],
  )

  const newTab = useCallback(async () => {
    const created =
      scope.kind === 'scratch'
        ? await window.muses?.session.createScratch()
        : await window.muses?.session.createInBook(scope.bookId)
    if (!created) return
    openSession(created.id)
  }, [scope, openSession])

  return { tabs, activeTabId, openSession, closeTab, setActive, newTab }
}
