import { createContext, useContext, useState, useRef, useEffect, type ReactNode, type Dispatch, type SetStateAction } from 'react'
import type { ProposalMode } from '@muses/writing-contracts'
import { useOutlinerRun, type UseOutlinerRunResult } from './hooks/useOutlinerRun.js'
import { useOutline } from './hooks/useOutline.js'

export interface OutlinerActiveRun {
  readonly mode: ProposalMode
  readonly volumeId?: string
  readonly label: string
}

export interface OutlinerRunContextValue {
  readonly outlinerRun: UseOutlinerRunResult
  readonly activeRun: OutlinerActiveRun | null
  readonly setActiveRun: Dispatch<SetStateAction<OutlinerActiveRun | null>>
}

const OutlinerRunContext = createContext<OutlinerRunContextValue | null>(null)

export interface OutlinerRunProviderProps {
  readonly bookId: string | null
  readonly children: ReactNode
}

export function OutlinerRunProvider({ bookId, children }: OutlinerRunProviderProps) {
  // One outline subscription in the provider: gives docVersion for useOutlinerRun
  // (ship①) AND pending proposals (ship② will read). bookId null → useOutline
  // returns doc=null; useOutlinerRun gets version 0 (idle, no-op).
  const { doc } = useOutline(bookId)
  const outlinerRun = useOutlinerRun(bookId ?? '', doc?.version ?? 0)
  const [activeRun, setActiveRun] = useState<OutlinerActiveRun | null>(null)

  // H2: bookId switch reset. Provider doesn't remount on bookId change (no
  // key), so clear activeRun manually — otherwise book A's activeRun label
  // leaks into B. useOutlinerRun's own run state (isRunning/runId) is cleared
  // by the hook's internal bookId-switch reset, NOT here — so we do NOT call
  // cancelRun (would kill A's in-flight run; the user just left the book, A's
  // run should complete in the background and land via outline:changed when
  // the user returns to A).
  const prevBookIdRef = useRef(bookId)
  useEffect(() => {
    if (prevBookIdRef.current !== bookId) {
      prevBookIdRef.current = bookId
      setActiveRun(null)
    }
  }, [bookId])

  // When the run completes (isRunning flips false), clear activeRun so a
  // stale label doesn't linger on a now-idle trigger.
  const prevRunningRef = useRef(outlinerRun.isRunning)
  useEffect(() => {
    if (prevRunningRef.current && !outlinerRun.isRunning) {
      setActiveRun(null)
    }
    prevRunningRef.current = outlinerRun.isRunning
  }, [outlinerRun.isRunning])

  const value: OutlinerRunContextValue = { outlinerRun, activeRun, setActiveRun }
  return <OutlinerRunContext.Provider value={value}>{children}</OutlinerRunContext.Provider>
}

export function useOutlinerRunCtx(): OutlinerRunContextValue {
  const ctx = useContext(OutlinerRunContext)
  if (!ctx) throw new Error('useOutlinerRunCtx must be used inside OutlinerRunProvider')
  return ctx
}
