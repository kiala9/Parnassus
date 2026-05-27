import { BrowserWindow } from 'electron'
import chokidar, { type FSWatcher } from 'chokidar'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { LogLine } from '../../shared/ipc-contract'

interface DecisionRecord {
  ts?: string
  level?: string
  type?: string
  msg?: string
  agent?: string
  [k: string]: unknown
}

let watcher: FSWatcher | null = null
let cursor = 0
let currentRootDir: string | null = null
let currentPath: string | null = null
let broadcastLogLines: (lines: readonly LogLine[]) => void = () => {}

type TextLogLine = Extract<LogLine, { kind: 'text' }>

export function recordToLine(rec: DecisionRecord): TextLogLine {
  const time = (rec.ts ?? new Date().toISOString()).slice(11, 19)
  const levelRaw = String(rec.level ?? 'info').toLowerCase()
  const level: TextLogLine['level'] =
    levelRaw === 'debug' || levelRaw === 'warn' || levelRaw === 'error'
      ? levelRaw
      : 'info'
  const text = rec.msg ?? rec.type ?? JSON.stringify(rec)
  const src = typeof rec.agent === 'string' && rec.agent.length > 0 ? rec.agent : 'system'
  return { kind: 'text', time, level, text, src }
}

function closeWatcher(): void {
  void watcher?.close()
  watcher = null
  cursor = 0
  currentRootDir = null
  currentPath = null
}

async function readNewLines(file: string): Promise<LogLine[]> {
  try {
    const stat = await fs.stat(file)
    if (stat.size <= cursor) {
      cursor = stat.size
      return []
    }
    const handle = await fs.open(file, 'r')
    try {
      const length = stat.size - cursor
      const buf = Buffer.alloc(length)
      await handle.read(buf, 0, length, cursor)
      cursor = stat.size
      const lines: LogLine[] = []
      for (const raw of buf.toString('utf-8').split('\n')) {
        if (!raw.trim()) continue
        try {
          lines.push(recordToLine(JSON.parse(raw) as DecisionRecord))
        } catch {
          // tolerate malformed lines
        }
      }
      return lines
    } finally {
      await handle.close()
    }
  } catch {
    return []
  }
}

export function wireLogsTail(): void {
  broadcastLogLines = (lines) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue
      for (const l of lines) w.webContents.send('event:log', l)
    }
  }
}

export function setLogsTailRoot(rootDir: string | null): void {
  if (rootDir !== null && rootDir === currentRootDir && watcher) return

  closeWatcher()
  if (rootDir === null) return

  const path = join(rootDir, '.swarm', 'decisions.jsonl')
  currentRootDir = rootDir
  currentPath = path

  const dispatch = async () => {
    if (currentPath !== path) return
    const lines = await readNewLines(path)
    if (lines.length === 0 || currentPath !== path) return
    broadcastLogLines(lines)
  }

  // Seed cursor at file end so we only push *new* lines after the app starts.
  fs.stat(path)
    .then((s) => {
      if (currentPath !== path) return
      cursor = s.size
    })
    .catch(() => {
      if (currentPath !== path) return
      cursor = 0
    })

  watcher = chokidar.watch(path, { persistent: true, ignoreInitial: true })
  watcher.on('add', dispatch)
  watcher.on('change', dispatch)
}

export function stopLogsTail(): void {
  closeWatcher()
  broadcastLogLines = () => {}
}
