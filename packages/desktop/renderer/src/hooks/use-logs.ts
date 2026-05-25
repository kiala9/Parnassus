import { useEffect, useState } from 'react'
import type { LogLine } from '../../../shared/ipc-contract'

const MAX_LINES = 200

export function useLogs(): { lines: LogLine[] } {
  const [lines, setLines] = useState<LogLine[]>([])

  useEffect(() => {
    const off = window.muses?.events.onLog((line) => {
      setLines((prev) => {
        const next = [...prev, line]
        return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next
      })
    })
    return () => off?.()
  }, [])

  return { lines }
}
