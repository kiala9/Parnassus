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

export function useTabs(scope: ScopeRef): UseTabsResult {
  const [openSessionIds, setOpenSessionIds] = useState<string[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)

  // Refs always called (rules of hooks); pick by scope.
  const scratch = useScratchSessions()
  const book = useBookSessions(scope.kind === 'book' ? scope.bookId : null)
  const refs: SessionRef[] = scope.kind === 'scratch' ? scratch.refs : book.refs
  const refsLoading: boolean = scope.kind === 'scratch' ? scratch.loading : book.loading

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

  // Scope-keyed effect: on scope change, flush old + read new.
  const key = scopeKey(scope)
  useEffect(() => {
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

  // Listen for session deletion (sidebar right-click → 删除) and prune any
  // tab pointing to the deleted session. Without this, useSession(staleId)
  // keeps firing `session:read` and surfaces "Session not found" in the
  // error banner.
  useEffect(() => {
    const off = window.muses?.events.onSessionDeleted((p) => {
      setOpenSessionIds((prev) => {
        if (!prev.includes(p.id)) return prev
        const idx = prev.indexOf(p.id)
        const next = prev.filter((x) => x !== p.id)
        let newActive: string | null = activeTabId
        if (activeTabId === p.id) {
          // Fall to right neighbor; else left neighbor; else null.
          newActive = next[idx] ?? next[idx - 1] ?? null
          setActiveTabId(newActive)
        }
        scheduleWrite(next, newActive)
        return next
      })
    })
    return () => {
      off?.()
    }
  }, [activeTabId, scheduleWrite])

  // Cold-start reconciliation: ui-state.json may carry STALE ids that point
  // to sessions deleted in a previous app session (debounced write didn't
  // flush before exit, or live onSessionDeleted handler wasn't subscribed
  // at the time of delete). Once refs finish loading from the IPC list,
  // drop any openSessionIds / activeTabId not in refs — otherwise
  // useSession(staleId) fires `session:read` → "Session not found".
  useEffect(() => {
    if (refsLoading) return
    const validIds = new Set(refs.map((r) => r.id))
    const currentValid = openSessionIds.filter((id) => validIds.has(id))
    const needPrune = currentValid.length < openSessionIds.length
    const activeStale = activeTabId !== null && !validIds.has(activeTabId)
    if (!needPrune && !activeStale) return
    const newActive = activeStale ? (currentValid[0] ?? null) : activeTabId
    if (needPrune) setOpenSessionIds(currentValid)
    if (activeStale) setActiveTabId(newActive)
    scheduleWrite(currentValid, newActive)
  }, [refs, refsLoading, openSessionIds, activeTabId, scheduleWrite])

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

  const closeTab = useCallback(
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

  return { tabs, activeTabId, openSession, closeTab, setActive, newTab }
}
