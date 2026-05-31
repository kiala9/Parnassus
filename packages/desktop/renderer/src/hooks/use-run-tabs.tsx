// use-run-tabs.tsx
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import type { RunIndexEntry } from '@muses/writing-contracts'

export interface RunTab {
  runId: string
  chapter: number
  startedAt: number
  status: RunIndexEntry['status']
}

export interface UseRunTabsReturn {
  runTabs: RunTab[]
  activeRunId: string | null
  openRun: (entry: RunIndexEntry) => void
  closeRun: (runId: string) => void
  setActiveRun: (runId: string) => void
  /** Update a tab's status in place (e.g. live run completes). */
  patchRun: (runId: string, patch: Partial<RunTab>) => void
}

export function useRunTabs(): UseRunTabsReturn {
  const [runTabs, setRunTabs] = useState<RunTab[]>([])
  const [activeRunId, setActiveRunId] = useState<string | null>(null)

  const openRun = useCallback((entry: RunIndexEntry) => {
    setRunTabs((prev) => {
      const existing = prev.find((t) => t.runId === entry.runId)
      if (existing) {
        setActiveRunId(existing.runId)
        return prev
      }
      setActiveRunId(entry.runId)
      return [...prev, {
        runId: entry.runId, chapter: entry.chapter,
        startedAt: entry.startedAt, status: entry.status,
      }]
    })
  }, [])

  const closeRun = useCallback((runId: string) => {
    setRunTabs((prev) => {
      const idx = prev.findIndex((t) => t.runId === runId)
      if (idx === -1) return prev
      const next = prev.filter((t) => t.runId !== runId)
      setActiveRunId((cur) => {
        if (cur !== runId) return cur
        if (next.length === 0) return null
        const fallback = next[Math.min(idx, next.length - 1)]
        return fallback?.runId ?? null
      })
      return next
    })
  }, [])

  const setActiveRun = useCallback((runId: string) => { setActiveRunId(runId) }, [])

  const patchRun = useCallback((runId: string, patch: Partial<RunTab>) => {
    setRunTabs((prev) => prev.map((t) => (t.runId === runId ? { ...t, ...patch } : t)))
  }, [])

  return { runTabs, activeRunId, openRun, closeRun, setActiveRun, patchRun }
}

const RunTabsContext = createContext<UseRunTabsReturn | null>(null)

export function RunTabsProvider({ children }: { children: ReactNode }) {
  const value = useRunTabs()
  const stable = useMemo(() => value, [
    value.runTabs, value.activeRunId, value.openRun,
    value.closeRun, value.setActiveRun, value.patchRun,
  ])
  return <RunTabsContext.Provider value={stable}>{children}</RunTabsContext.Provider>
}

export function useRunTabsContext(): UseRunTabsReturn {
  const ctx = useContext(RunTabsContext)
  if (!ctx) throw new Error('useRunTabsContext must be used inside RunTabsProvider')
  return ctx
}
