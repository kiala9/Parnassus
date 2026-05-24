import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ScopeRef, SessionRef, UiState } from '../../../shared/session'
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

function scopeKey(s: ScopeRef): string {
  return s.kind === 'scratch' ? 'scratch' : `book:${s.bookId}`
}

// Overload signatures for backward compatibility during Task 1 typecheck
export function useTabs(scope: ScopeRef): UseTabsResult
export function useTabs(initial: SessionTab[]): {
  tabs: SessionTab[]
  activeId: string
  setActiveId: (id: string) => void
  addTab: () => void
  closeTab: (id: string) => void
}

export function useTabs(scopeOrInitial: ScopeRef | SessionTab[]): any {
  const isOldSignature = Array.isArray(scopeOrInitial)

  // Rules of hooks: Call all hooks unconditionally
  const scope: ScopeRef = isOldSignature ? { kind: 'scratch' } : scopeOrInitial
  const [openSessionIds, setOpenSessionIds] = useState<string[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)

  const scratch = useScratchSessions()
  const book = useBookSessions(scope.kind === 'book' ? scope.bookId : null)
  const refs: SessionRef[] = scope.kind === 'scratch' ? scratch.refs : book.refs

  const writeScopeRef = useRef<ScopeRef>(scope)
  const pendingWriteRef = useRef<UiState | null>(null)
  const writeTimerRef = useRef<any>(null)

  const flushWrite = useCallback(() => {
    if (writeTimerRef.current !== null) {
      clearTimeout(writeTimerRef.current)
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
        clearTimeout(writeTimerRef.current)
      }
      writeTimerRef.current = setTimeout(() => {
        flushWrite()
      }, WRITE_DEBOUNCE_MS)
    },
    [flushWrite],
  )

  const key = scopeKey(scope)
  useEffect(() => {
    if (isOldSignature) return
    flushWrite()
    writeScopeRef.current = scope

    let cancelled = false
    void (async () => {
      const state = (await window.muses?.uiState.read(scope)) ?? {
        openTabs: [],
        activeTabId: null,
      }
      if (cancelled) return
      setOpenSessionIds(state.openTabs)
      setActiveTabId(state.activeTabId)
    })()

    return () => {
      cancelled = true
      flushWrite()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, flushWrite])

  const tabs = useMemo<SessionTab[]>(() => {
    if (isOldSignature) return []
    const byId = new Map(refs.map((r) => [r.id, r] as const))
    return openSessionIds
      .map((id) => {
        const r = byId.get(id)
        return r ? { id, title: r.title } : null
      })
      .filter((t): t is SessionTab => t !== null)
  }, [openSessionIds, refs, isOldSignature])

  const openSession = useCallback(
    (id: string) => {
      setOpenSessionIds((prev) => {
        const next = prev.includes(id) ? prev : [...prev, id]
        scheduleWrite(next, id)
        return next
      })
      setActiveTabId(id)
    },
    [scheduleWrite],
  )

  const setActive = useCallback(
    (id: string) => {
      setActiveTabId(id)
      scheduleWrite(openSessionIds, id)
    },
    [openSessionIds, scheduleWrite],
  )

  const closeTabNew = useCallback(
    (id: string) => {
      setOpenSessionIds((prev) => {
        const idx = prev.indexOf(id)
        if (idx < 0) return prev
        const next = prev.filter((x) => x !== id)
        let newActive: string | null = activeTabId
        if (activeTabId === id) {
          newActive = next[idx] ?? next[idx - 1] ?? null
          setActiveTabId(newActive)
        }
        scheduleWrite(next, newActive)
        return next
      })
    },
    [activeTabId, scheduleWrite],
  )

  const newTab = useCallback(async () => {
    const created =
      scope.kind === 'scratch'
        ? await window.muses?.session.createScratch()
        : await window.muses?.session.createInBook(scope.bookId)
    if (!created) return
    openSession(created.id)
  }, [scope, openSession])

  // Backward compatibility state and callbacks for old signature
  const [oldTabs, setOldTabs] = useState<SessionTab[]>(isOldSignature ? scopeOrInitial : [])
  const [oldActiveId, setOldActiveId] = useState<string>(
    isOldSignature && scopeOrInitial[0] ? scopeOrInitial[0].id : '',
  )

  const oldAddTab = useCallback(() => {
    const id = `t${Date.now()}`
    setOldTabs((prev) => [...prev, { id, title: '新对话' }])
    setOldActiveId(id)
  }, [])

  const oldCloseTab = useCallback(
    (id: string) => {
      setOldTabs((prev) => {
        const next = prev.filter((t) => t.id !== id)
        if (oldActiveId === id && next.length > 0) {
          setOldActiveId(next[next.length - 1]!.id)
        }
        return next
      })
    },
    [oldActiveId],
  )

  if (isOldSignature) {
    return {
      tabs: oldTabs,
      activeId: oldActiveId,
      setActiveId: setOldActiveId,
      addTab: oldAddTab,
      closeTab: oldCloseTab,
    }
  }

  return {
    tabs,
    activeTabId,
    openSession,
    closeTab: closeTabNew,
    setActive,
    newTab,
  }
}
