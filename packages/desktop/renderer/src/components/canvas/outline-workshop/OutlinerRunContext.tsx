import {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from 'react'
import type { ProposalMode, OutlinerProposal } from '@muses/writing-contracts'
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
  readonly pendingProposals: ReadonlyArray<OutlinerProposal>
  readonly pendingOpenProposalId: string | null
  readonly requestOpenProposal: (id: string) => void
  readonly clearPendingOpenProposal: () => void
}

const OutlinerRunContext = createContext<OutlinerRunContextValue | null>(null)

export interface OutlinerRunProviderProps {
  readonly bookId: string | null
  readonly children: ReactNode
}

export function OutlinerRunProvider({ bookId, children }: OutlinerRunProviderProps) {
  const { doc } = useOutline(bookId)
  const outlinerRun = useOutlinerRun(bookId ?? '', doc?.version ?? 0)
  const [activeRun, setActiveRun] = useState<OutlinerActiveRun | null>(null)
  const [pendingOpenProposalId, setPendingOpenProposalId] = useState<string | null>(
    null,
  )

  // pendingProposals = doc.proposals filtered pending (ship② NC 列表源).
  const pendingProposals = useMemo<ReadonlyArray<OutlinerProposal>>(
    () =>
      doc
        ? Object.values(doc.proposals).filter((p) => p.status === 'pending')
        : [],
    [doc],
  )

  const requestOpenProposal = useCallback(
    (id: string) => setPendingOpenProposalId(id),
    [],
  )
  const clearPendingOpenProposal = useCallback(
    () => setPendingOpenProposalId(null),
    [],
  )

  // H2: bookId switch reset — render-time (not useEffect) to avoid a stale
  // activeRun / pendingOpenProposalId flashing one frame on book switch.
  // React "you might not need an effect" pattern: adjust state during render.
  // Use STATE for prevBookId (not ref) — mutating a ref during render is
  // impure; StrictMode double-renders would skip the reset on the second pass.
  const [prevBookId, setPrevBookId] = useState(bookId)
  if (bookId !== prevBookId) {
    setPrevBookId(bookId)
    setActiveRun(null)
    setPendingOpenProposalId(null)
  }

  // When the run completes (isRunning flips false), clear activeRun so a
  // stale label doesn't linger on a now-idle trigger.
  const prevRunningRef = useRef(outlinerRun.isRunning)
  useEffect(() => {
    if (prevRunningRef.current && !outlinerRun.isRunning) {
      setActiveRun(null)
    }
    prevRunningRef.current = outlinerRun.isRunning
  }, [outlinerRun.isRunning])

  const value: OutlinerRunContextValue = {
    outlinerRun,
    activeRun,
    setActiveRun,
    pendingProposals,
    pendingOpenProposalId,
    requestOpenProposal,
    clearPendingOpenProposal,
  }
  return (
    <OutlinerRunContext.Provider value={value}>
      {children}
    </OutlinerRunContext.Provider>
  )
}

export function useOutlinerRunCtx(): OutlinerRunContextValue {
  const ctx = useContext(OutlinerRunContext)
  if (!ctx)
    throw new Error('useOutlinerRunCtx must be used inside OutlinerRunProvider')
  return ctx
}