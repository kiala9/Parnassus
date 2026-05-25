import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export type RsDivision =
  | 'transcript'
  | 'files'
  | 'editor'
  | 'diff'
  | 'history'
  | 'logs'

interface RightSidebarContextValue {
  active: RsDivision
  setActive: (next: RsDivision) => void
}

const RightSidebarContext = createContext<RightSidebarContextValue | null>(null)

export function RightSidebarProvider({
  children,
  initialActive = 'transcript',
}: {
  children: ReactNode
  initialActive?: RsDivision
}) {
  const [active, setActiveState] = useState<RsDivision>(initialActive)
  const setActive = useCallback((next: RsDivision) => setActiveState(next), [])
  const value = useMemo(() => ({ active, setActive }), [active, setActive])
  return (
    <RightSidebarContext.Provider value={value}>
      {children}
    </RightSidebarContext.Provider>
  )
}

export function useRightSidebar(): RightSidebarContextValue {
  const ctx = useContext(RightSidebarContext)
  if (!ctx) throw new Error('useRightSidebar must be used inside RightSidebarProvider')
  return ctx
}
