import { createContext, useContext, useReducer, type ReactNode, type Dispatch } from 'react'
import {
  workshopReducer,
  INITIAL_STATE,
  type WorkshopState,
  type WorkshopAction,
} from './workshop-reducer.js'

interface WorkshopContextValue {
  readonly state: WorkshopState
  readonly dispatch: Dispatch<WorkshopAction>
}

const WorkshopContext = createContext<WorkshopContextValue | null>(null)

export function WorkshopProvider({ children }: { readonly children: ReactNode }) {
  const [state, dispatch] = useReducer(workshopReducer, INITIAL_STATE)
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
