// use-run-tabs.tsx
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { RunIndexEntry } from '@muses/writing-contracts'

export interface RunTab {
  runId: string
  bookId: string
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
        runId: entry.runId, bookId: entry.bookId, chapter: entry.chapter,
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

type StageRecoveryEvent = { runId: string }
type StageRecoveryEvents = {
  onStageRetryStarted?: (cb: (event: StageRecoveryEvent) => void) => (() => void)
  onStageResumeStarted?: (cb: (event: StageRecoveryEvent) => void) => (() => void)
  onRunStaged?: (cb: (event: StageRecoveryEvent) => void) => (() => void)
}
type OpenRunEventDetail = {
  runId?: string
  bookId?: string
  chapter?: number
  startedAt?: number
  status?: unknown
}

function isRunTabStatus(value: unknown): value is RunIndexEntry['status'] {
  return (
    value === 'running' ||
    value === 'completed' ||
    value === 'aborted' ||
    value === 'errored' ||
    value === 'staged' ||
    value === 'purged'
  )
}

export function RunTabsProvider({ children }: { children: ReactNode }) {
  const value = useRunTabs()
  useEffect(() => {
    const offs: Array<() => void> = []
    const toRunning = (event: StageRecoveryEvent): void => {
      value.patchRun(event.runId, { status: 'running' })
    }
    const events = window.muses?.events as StageRecoveryEvents | undefined
    const offRetry = events?.onStageRetryStarted?.(toRunning)
    const offResume = events?.onStageResumeStarted?.(toRunning)
    // Fault tab badge (vune v4.1 层1): light the tab the moment its run stages.
    const offStaged = events?.onRunStaged?.((event) => {
      value.patchRun(event.runId, { status: 'staged' })
    })
    if (offRetry) offs.push(offRetry)
    if (offResume) offs.push(offResume)
    if (offStaged) offs.push(offStaged)
    return () => {
      for (const off of offs) off()
    }
  }, [value.patchRun])

  // Bridge: the chat consent card (a separate subtree) fires a decoupled window
  // event to open a chapter's synthetic planning run in the transcript. We turn
  // it into openRun; the history fetch + PlanCards render happen downstream.
  useEffect(() => {
    const onOpenRun = (e: Event): void => {
      const d = (e as CustomEvent<OpenRunEventDetail>).detail
      if (!d?.runId || d.chapter == null) return
      value.openRun({
        runId: d.runId,
        bookId: d.bookId ?? 'scratch',
        chapter: d.chapter,
        startedAt: typeof d.startedAt === 'number' ? d.startedAt : Date.now(),
        status: isRunTabStatus(d.status) ? d.status : 'completed',
      })
    }
    window.addEventListener('parnassus:open-run', onOpenRun)
    return () => window.removeEventListener('parnassus:open-run', onOpenRun)
  }, [value.openRun])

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
