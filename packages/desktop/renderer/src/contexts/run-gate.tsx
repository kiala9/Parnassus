import { createContext, useContext, type ReactNode } from 'react'
import type { useBeginChapter } from '../hooks/use-begin-chapter'

export type RunGateValue = ReturnType<typeof useBeginChapter>

const RunGateContext = createContext<RunGateValue | null>(null)

export function RunGateProvider({ value, children }: { value: RunGateValue; children: ReactNode }) {
  return <RunGateContext.Provider value={value}>{children}</RunGateContext.Provider>
}

export function useRunGate(): RunGateValue {
  const ctx = useContext(RunGateContext)
  if (!ctx) throw new Error('useRunGate must be used within RunGateProvider')
  return ctx
}
