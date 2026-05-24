import { useEffect, useState } from 'react'
import type { LogLine } from '../../../shared/ipc-contract'
import { LOG_LINES } from '../mock-data'

const MAX_LINES = 200

export function useLogs(): { lines: LogLine[]; isLive: boolean } {
  const [lines, setLines] = useState<LogLine[]>(LOG_LINES)
  const [isLive, setIsLive] = useState(false)

  useEffect(() => {
    const off = window.muses?.events.onLog((line) => {
      setIsLive(true)
      setLines((prev) => {
        const next = [...prev, line]
        return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next
      })
    })
    return () => off?.()
  }, [])

  return { lines, isLive }
}
