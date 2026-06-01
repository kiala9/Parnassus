import { createContext, useCallback, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import type { LogLine } from '../../../shared/ipc-contract'
import type { RouterDecisionEvent } from '@muses/writing-contracts'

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
      if (l.kind === 'text') {
        const level = padOrTrunc(l.level.toUpperCase(), LEVEL_WIDTH)
        const src = padOrTrunc(l.src ?? '', SRC_WIDTH)
        return `${time} ${level} ${src} ${l.text}`
      }
      // llm-call row: render columns inline in export
      const costStr = l.cost !== undefined ? `$${l.cost.toFixed(4)}` : '—'
      const tokensStr = l.tokens
        ? `${l.tokens.prompt}↑/${l.tokens.completion}↓`
        : ''
      const agentCol = padOrTrunc(l.agent, SRC_WIDTH)
      const reason = compactLlmReason(l)
      const suffix = reason ? ` ${reason}` : ''
      return `${time} LLM    ${agentCol} ${l.model} ${tokensStr} ${costStr}${suffix}`
    })
    .join('\n')
  return header + body
}

function compactLlmReason(line: Extract<LogLine, { kind: 'llm-call' }>): string {
  const status = line.status
  const reason = line.stopReason ?? line.errorMessage
  if ((status === undefined || status === 'success') && reason === undefined) {
    return ''
  }
  return [status, reason].filter(Boolean).join(' · ')
}

/**
 * Materialize a router.decision event into a renderer log line so the routing
 * "trace" pillar is visible in the UI (LogsDivision + the text-filtered
 * SettingsLogsPage), not just in .swarm/decisions.jsonl on disk. Rendered as an
 * info `text` row tagged `router`: "<agent> → <model>（专属·<beat> | 默认）".
 */
export function routerDecisionToLine(event: RouterDecisionEvent): LogLine {
  const time = new Date(event.timestamp).toISOString().slice(11, 19)
  const route = event.resolved.matched
    ? event.query.chapterTag
      ? `专属·${event.query.chapterTag}`
      : '专属'
    : '默认'
  return {
    kind: 'text',
    level: 'info',
    time,
    src: 'router',
    text: `${event.query.agent} → ${event.resolved.model}（${route}）`,
  }
}

function optionalStringField<T extends object>(
  value: T,
  key: string,
): string | undefined {
  const field = (value as Record<string, unknown>)[key]
  return typeof field === 'string' ? field : undefined
}

function pushBoundedLine(
  setLines: Dispatch<SetStateAction<LogLine[]>>,
  line: LogLine,
): void {
  setLines((prev) => {
    const next = [...prev, line]
    return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next
  })
}

function defaultExportName(): string {
  const now = new Date()
  const ts = now.toISOString().replace(/[T:]/g, '-').slice(0, 19)
  return `muses-logs-${ts}.txt`
}

export function LogsProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<LogLine[]>([])

  useEffect(() => {
    // P5-4: text-rows come through the legacy event:log channel. Main-
    // process emitters set `kind: 'text'` on the LogLine union; the
    // typed contract enforces it.
    const offText = window.muses?.events.onLog((line) => {
      pushBoundedLine(setLines, line)
    })

    // P5-4: llm-call rows come from the MusesEvent bus. We materialize
    // them into the same lines store so LogsDivision can render mixed
    // text + llm-call rows in time order without two separate streams.
    const offMuses = window.muses?.events.onMusesEvent((event) => {
      if (event.type === 'degradation') {
        const time = new Date(event.timestamp).toISOString().slice(11, 19)
        pushBoundedLine(setLines, {
          kind: 'text',
          time,
          level: 'warn',
          src: event.source,
          text: `${event.source}: ${event.reason}`,
        })
        return
      }
      if (event.type === 'router.decision') {
        pushBoundedLine(setLines, routerDecisionToLine(event))
        return
      }
      if (event.type !== 'llm.call') return
      const time = new Date(event.timestamp).toISOString().slice(11, 19)
      const stopReason = optionalStringField(event, 'stopReason')
      const row: LogLine = {
        kind: 'llm-call',
        time,
        agent: event.agent,
        model: `${event.route.provider}::${event.route.model}`,
        ...(event.tokens ? { tokens: event.tokens } : {}),
        ...(event.cost !== undefined ? { cost: event.cost } : {}),
        durationMs: event.durationMs,
        status: event.status,
        ...(stopReason !== undefined ? { stopReason } : {}),
        ...(event.errorMessage !== undefined ? { errorMessage: event.errorMessage } : {}),
      }
      pushBoundedLine(setLines, row)
    })

    return () => {
      offText?.()
      offMuses?.()
    }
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
