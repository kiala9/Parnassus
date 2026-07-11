import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from 'react'
import { useRightSidebar } from './use-right-sidebar'

/** Sentinel tab id in the Transcript strip; runIds are run UUIDs, no collision. */
export const AUDIT_TAB_ID = 'workshop-audit'

export interface UseWorkshopAuditTabReturn {
  tab: { title: string } | null
  active: boolean
  hostElement: HTMLElement | null
  openTab: (title: string) => void
  activate: () => void
  deactivate: () => void
  closeTab: () => void
  registerHost: (el: HTMLElement | null) => void
}

const Ctx = createContext<UseWorkshopAuditTabReturn | null>(null)

export function WorkshopAuditTabProvider({
  children,
  onReveal,
}: {
  children: ReactNode
  onReveal?: () => void
}) {
  const [tab, setTab] = useState<{ title: string } | null>(null)
  const [active, setActive] = useState(false)
  const [hostElement, setHostElement] = useState<HTMLElement | null>(null)
  // Division switching is part of the reveal contract (spec §7.2): setActive
  // alone cannot un-collapse the sidebar (App-level rightOpen), and onReveal
  // alone cannot switch the division. openTab does BOTH.
  const { setActive: setDivision } = useRightSidebar()
  // Ref-held so openTab's identity never depends on the caller's inline
  // callback — Task 4 puts openTab in handler code and the bootstrap .then;
  // an unstable identity would risk repeated effects (review item P1-7).
  const onRevealRef = useRef(onReveal)
  useEffect(() => { onRevealRef.current = onReveal })

  // Singleton: re-open only re-activates. activeRunId is deliberately NOT
  // part of this state — audit is a boolean overlay on the Transcript
  // surface, so "close returns to the previous run" needs no bookkeeping.
  const openTab = useCallback((title: string) => {
    setTab((prev) => prev ?? { title })
    setActive(true)
    onRevealRef.current?.()
    setDivision('transcript')
  }, [setDivision])
  const activate = useCallback(() => setActive(true), [])
  const deactivate = useCallback(() => setActive(false), [])
  const closeTab = useCallback(() => {
    setTab(null)
    setActive(false)
  }, [])
  const registerHost = useCallback((el: HTMLElement | null) => setHostElement(el), [])

  const value = useMemo(
    () => ({ tab, active, hostElement, openTab, activate, deactivate, closeTab, registerHost }),
    [tab, active, hostElement, openTab, activate, deactivate, closeTab, registerHost],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useWorkshopAuditTab(): UseWorkshopAuditTabReturn {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useWorkshopAuditTab must be used inside WorkshopAuditTabProvider')
  return ctx
}
