import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from 'react'
import { useRightSidebar } from './use-right-sidebar'

/** Sentinel tab id in the Transcript strip; runIds are run UUIDs, no collision. */
export const FOUNDATION_WEAK_LINKS_TAB_ID = 'foundation-weak-links'

export interface UseFoundationWeakLinksTabReturn {
  tab: { title: string } | null
  active: boolean
  hostElement: HTMLElement | null
  openTab: (title: string) => void
  activate: () => void
  deactivate: () => void
  closeTab: () => void
  registerHost: (el: HTMLElement | null) => void
}

const Ctx = createContext<UseFoundationWeakLinksTabReturn | null>(null)

/**
 * Peer-tab host for Foundation weak-link disposition, mirroring the Workshop
 * audit tab: a singleton tab in the Transcript strip whose content is portaled
 * in by the owning subtree (CanvasView). Deliberately a parallel provider
 * rather than a generalization of the audit one — the audit path keeps its
 * proven mechanics untouched.
 */
export function FoundationWeakLinksTabProvider({
  children,
  onReveal,
}: {
  children: ReactNode
  onReveal?: () => void
}) {
  const [tab, setTab] = useState<{ title: string } | null>(null)
  const [active, setActive] = useState(false)
  const [hostElement, setHostElement] = useState<HTMLElement | null>(null)
  // openTab must do BOTH: reveal the sidebar (App-level rightOpen) and switch
  // the division to transcript — mirroring the audit tab's reveal contract.
  const { setActive: setDivision } = useRightSidebar()
  // Ref-held so openTab's identity never depends on the caller's inline callback.
  const onRevealRef = useRef(onReveal)
  useEffect(() => { onRevealRef.current = onReveal })

  // Singleton: re-open only re-activates.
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

export function useFoundationWeakLinksTab(): UseFoundationWeakLinksTabReturn {
  const ctx = useContext(Ctx)
  if (ctx === null) throw new Error('useFoundationWeakLinksTab must be used inside FoundationWeakLinksTabProvider')
  return ctx
}
