import { createContext, useContext, useReducer, type ReactNode, type Dispatch } from 'react'
import {
  markerRevisionReducer,
  initialMarkerRevisionState,
  type MarkerRevisionAction,
  type MarkerRevisionState,
} from './marker-revision-reducer'

interface MarkerRevisionContextValue {
  state: MarkerRevisionState
  dispatch: Dispatch<MarkerRevisionAction>
}

const MarkerRevisionContext = createContext<MarkerRevisionContextValue | null>(null)

export function MarkerRevisionProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(markerRevisionReducer, initialMarkerRevisionState)
  return (
    <MarkerRevisionContext.Provider value={{ state, dispatch }}>
      {children}
    </MarkerRevisionContext.Provider>
  )
}

export function useMarkerRevision(): MarkerRevisionContextValue {
  const ctx = useContext(MarkerRevisionContext)
  if (!ctx) {
    throw new Error(
      'useMarkerRevision must be used within a MarkerRevisionProvider',
    )
  }
  return ctx
}

export function useOptionalMarkerRevision(): MarkerRevisionContextValue | null {
  return useContext(MarkerRevisionContext)
}
