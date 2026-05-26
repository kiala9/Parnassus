import { createContext, useCallback, useEffect, useState, type ReactNode } from 'react'
import type { LogLine } from '../../../shared/ipc-contract'

const MAX_LINES = 200

export interface LogsContextValue {
  lines: LogLine[]
  clear: () => void
  exportText: () => string
  copyToClipboard: () => Promise<number>
  saveToFile: () => Promise<string | null>
}

export const LogsContext = createContext<LogsContextValue>({
  lines: [],
  clear: () => {},
  exportText: () => '',
  copyToClipboard: async () => 0,
  saveToFile: async () => null,
})

const LEVEL_WIDTH = 6
const SRC_WIDTH = 14

function padOrTrunc(s: string, width: number): string {
  if (s.length === width) return s
  if (s.length > width) return s.slice(0, width)
  return s + ' '.repeat(width - s.length)
}

export function formatLogsForExport(lines: LogLine[]): string {
  const now = new Date()
  const exportTs = now.toISOString().replace('T', ' ').slice(0, 19)
  const header = `# Muses logs — exported ${exportTs}\n# ${lines.length} lines total\n\n`
  const body = lines
    .map((l) => {
      const time = l.time
      const level = padOrTrunc(l.level.toUpperCase(), LEVEL_WIDTH)
      const src = padOrTrunc(l.src ?? '', SRC_WIDTH)
      return `${time} ${level} ${src} ${l.text}`
    })
    .join('\n')
  return header + body
}

function defaultExportName(): string {
  const now = new Date()
  const ts = now.toISOString().replace(/[T:]/g, '-').slice(0, 19)
  return `muses-logs-${ts}.txt`
}

export function LogsProvider({ children }: { children: ReactNode }) {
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

  const clear = useCallback(() => setLines([]), [])

  const exportText = useCallback(() => formatLogsForExport(lines), [lines])

  const copyToClipboard = useCallback(async () => {
    await navigator.clipboard.writeText(exportText())
    return lines.length
  }, [lines, exportText])

  const saveToFile = useCallback(async () => {
    const result = await window.muses?.dialog.saveTextFile({
      content: exportText(),
      defaultName: defaultExportName(),
    })
    return result?.path ?? null
  }, [exportText])

  return (
    <LogsContext.Provider value={{ lines, clear, exportText, copyToClipboard, saveToFile }}>
      {children}
    </LogsContext.Provider>
  )
}
