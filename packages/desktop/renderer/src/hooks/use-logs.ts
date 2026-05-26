import { useContext } from 'react'
import { LogsContext, type LogsContextValue } from '../contexts/LogsContext'

export function useLogs(): LogsContextValue {
  return useContext(LogsContext)
}
