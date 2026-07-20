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
import { useLiveRuns } from '../../../hooks/use-live-runs.js'
import { CodexSeedNotificationProvider } from '../notifications/codex-seed-notification-context.js'
import { CodexProposalNotificationProvider } from '../notifications/codex-proposal-notification-context.js'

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
  /** Book-open identity for P9·SEED Later (from App current BookSummary). */
  readonly lastOpenedAt?: string | null
  readonly children: ReactNode
}

export function OutlinerRunProvider({
  bookId,
  lastOpenedAt = null,
  children,
}: OutlinerRunProviderProps) {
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

  // T5: keep the outliner spinner consistent with the Agents kanban + resilient
  // to local-state loss. The local activeRun (set by WorkshopScreen, rich label)
  // takes precedence; fall back to a minimal run derived from the LiveRunRegistry
  // when the registry shows an outline-planner run but local state is empty.
  const { runs: liveRuns } = useLiveRuns()
  const registryOutlinerRun = liveRuns.find(
    (r) => r.type === 'outline-planner' && r.bookId === bookId && r.status === 'running',
  )
  const effectiveActiveRun: OutlinerActiveRun | null =
    activeRun ??
    (registryOutlinerRun?.type === 'outline-planner'
      ? { mode: registryOutlinerRun.mode as ProposalMode, label: '大纲规划中…' }
      : null)

  // minor#1: deep-link a kanban "open proposal" surface command to the specific
  // proposal. App opens the workshop window; the provider (which owns
  // requestOpenProposal) focuses the proposal by id.
  useEffect(() => {
    const onOpenProposal = (event: Event) => {
      const id = (event as CustomEvent<{ proposalId?: unknown }>).detail?.proposalId
      if (typeof id === 'string') requestOpenProposal(id)
    }
    window.addEventListener('parnassus:open-workshop-proposal', onOpenProposal)
    return () =>
      window.removeEventListener('parnassus:open-workshop-proposal', onOpenProposal)
  }, [requestOpenProposal])

  const value: OutlinerRunContextValue = {
    outlinerRun,
    activeRun: effectiveActiveRun,
    setActiveRun,
    pendingProposals,
    pendingOpenProposalId,
    requestOpenProposal,
    clearPendingOpenProposal,
  }
  return (
    <OutlinerRunContext.Provider value={value}>
      <CodexSeedNotificationProvider bookId={bookId} lastOpenedAt={lastOpenedAt ?? null}>
        <CodexProposalNotificationProvider bookId={bookId}>
          {children}
        </CodexProposalNotificationProvider>
      </CodexSeedNotificationProvider>
    </OutlinerRunContext.Provider>
  )
}

export function useOutlinerRunCtx(): OutlinerRunContextValue {
  const ctx = useContext(OutlinerRunContext)
  if (!ctx)
    throw new Error('useOutlinerRunCtx must be used inside OutlinerRunProvider')
  return ctx
}