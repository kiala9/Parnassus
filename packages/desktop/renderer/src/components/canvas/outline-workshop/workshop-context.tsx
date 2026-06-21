import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useRef,
  type ReactNode,
  type Dispatch,
} from 'react'
import {
  workshopReducer,
  INITIAL_STATE,
  type WorkshopState,
  type WorkshopAction,
} from './workshop-reducer.js'
import { registerWorkshopDirtyGuard } from './workshop-dirty-registry.js'

interface WorkshopContextValue {
  readonly state: WorkshopState
  readonly dispatch: Dispatch<WorkshopAction>
}

const WorkshopContext = createContext<WorkshopContextValue | null>(null)

const DEFAULT_LEAVE_MESSAGE = 'Workshop 有未保存的大纲编辑，离开当前书将丢弃更改。继续？'

function defaultConfirm(message: string): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') {
    return true
  }
  return window.confirm(message)
}

interface WorkshopProviderProps {
  readonly children: ReactNode
  /**
   * Test injection seam for the dirty-leave prompt. Production calls
   * window.confirm; jsdom suites pass a stub so they can drive the
   * accept/decline branches deterministically.
   */
  readonly confirmLeave?: (message: string) => boolean
}

export function WorkshopProvider({ children, confirmLeave }: WorkshopProviderProps) {
  const [state, dispatch] = useReducer(workshopReducer, INITIAL_STATE)

  // Keep a live ref to the dirty count + dispatch so the guard
  // function we register once on mount always reads the latest data
  // without re-registering on every render. registerWorkshopDirtyGuard
  // is module-level, last-writer-wins; if we re-registered every
  // render a parent's setState burst could thrash the guard slot.
  const dirtyCountRef = useRef<number>(state.dirtyNodeIds.size)
  dirtyCountRef.current = state.dirtyNodeIds.size
  const dispatchRef = useRef(dispatch)
  dispatchRef.current = dispatch
  const confirmRef = useRef(confirmLeave ?? defaultConfirm)
  confirmRef.current = confirmLeave ?? defaultConfirm

  useEffect(() => {
    return registerWorkshopDirtyGuard(() => {
      if (dirtyCountRef.current === 0) return true
      if (confirmRef.current(DEFAULT_LEAVE_MESSAGE)) {
        // Drop the buffers so the next mount (or app close) doesn't
        // resurrect stale state; the dispatch is cosmetic when the
        // provider is about to unmount with a fresh reducer instance
        // taking over, but it's still the right shape if the guard
        // is called for any other "leave" reason.
        dispatchRef.current({ type: 'CLEAR_ALL_DIRTY' })
        return true
      }
      return false
    })
  }, [])

  return (
    <WorkshopContext.Provider value={{ state, dispatch }}>
      {children}
    </WorkshopContext.Provider>
  )
}

export function useWorkshop(): WorkshopContextValue {
  const ctx = useContext(WorkshopContext)
  if (!ctx) throw new Error('useWorkshop must be used inside WorkshopProvider')
  return ctx
}
