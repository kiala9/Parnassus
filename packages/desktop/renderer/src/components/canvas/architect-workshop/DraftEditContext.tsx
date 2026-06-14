import { createContext, useContext, useReducer, type ReactNode, type Dispatch } from 'react'
import {
  draftEditReducer,
  initialDraftEditState,
  type DraftEditAction,
  type DraftEditState,
} from './draft-edit-reducer'

interface DraftEditContextValue {
  state: DraftEditState
  dispatch: Dispatch<DraftEditAction>
}

const DraftEditContext = createContext<DraftEditContextValue | null>(null)

export function DraftEditProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(draftEditReducer, initialDraftEditState)
  return (
    <DraftEditContext.Provider value={{ state, dispatch }}>
      {children}
    </DraftEditContext.Provider>
  )
}

export function useDraftEdit(): DraftEditContextValue {
  const ctx = useContext(DraftEditContext)
  if (!ctx) {
    throw new Error('useDraftEdit must be used within a DraftEditProvider')
  }
  return ctx
}

export function useOptionalDraftEdit(): DraftEditContextValue | null {
  return useContext(DraftEditContext)
}
