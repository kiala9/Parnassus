import { useEffect, useMemo, useRef, useState } from 'react'
import { useLogs } from '../../hooks/use-logs'
import type { LogLine } from '../../../../shared/ipc-contract'

type Filter = 'all' | 'info' | 'warn' | 'error'

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all',   label: '全部' },
  { id: 'info',  label: '信息' },
  { id: 'warn',  label: '警告' },
  { id: 'error', label: '错误' },
]

type TextLine = Extract<LogLine, { kind: 'text' }>

function matchesFilter(line: TextLine, filter: Filter): boolean {
  if (filter === 'all') return true
  return line.level === filter
}

export function SettingsLogsPage() {
  const { lines, clear, copyToClipboard, saveToFile } = useLogs()
  const [filter, setFilter] = useState<Filter>('all')
  const [toast, setToast] = useState<string | null>(null)

  // P5-4: SettingsLogsPage shows free-form text logs only. llm-call
  // structured audit rows render in the right-sidebar LogsDivision; the
  // settings page is the legacy verbose text view (info/warn/error).
  const textLines = useMemo(
    () => lines.filter((l): l is TextLine => l.kind === 'text'),
    [lines],
  )
  const filtered = useMemo(
    () => textLines.filter((l) => matchesFilter(l, filter)),
    [textLines, filter],
  )

  // auto-stick-to-bottom when user already at bottom
  const containerRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    if (stickToBottomRef.current) el.scrollTop = el.scrollHeight
  }, [filtered.length])

  const handleScroll = () => {
    const el = containerRef.current
    if (!el) return
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    stickToBottomRef.current = dist < 4
  }

  const showToast = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2500)
  }

  const handleCopy = async () => {
    const n = await copyToClipboard()
    showToast(`已复制 ${n} 行到剪贴板`)
  }
  const handleSave = async () => {
    const p = await saveToFile()
    if (p) showToast(`已导出到 …${p.slice(-40)}`)
  }
  const handleClear = () => {
    clear()
    showToast('已清空（不影响磁盘日志）')
  }

  return (
    <div className="settings-logs-page">
      <div className="settings-logs-bar">
        <div className="settings-segment">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={`settings-segment-btn${filter === f.id ? ' is-active' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        <span className="settings-logs-count">
          已显 <strong>{filtered.length}</strong> / {textLines.length}
        </span>
        <button className="settings-btn-ghost" onClick={handleCopy} disabled={lines.length === 0}>
          复制
        </button>
        <button className="settings-btn-ghost" onClick={handleSave} disabled={lines.length === 0}>
          导出文件
        </button>
        <button className="settings-btn-ghost" onClick={handleClear} disabled={lines.length === 0}>
          清空
        </button>
        {toast && <span className="settings-logs-toast">{toast}</span>}
      </div>
      <div className="settings-logs-table" ref={containerRef} onScroll={handleScroll}>
        {filtered.length === 0 ? (
          <div className="settings-logs-empty">
            {lines.length === 0
              ? '暂无日志（启动后会自动出现）'
              : '没有匹配的日志'}
          </div>
        ) : (
          filtered.map((l, i) => {
            const full = `${l.time} [${l.level}] ${l.src ?? ''} ${l.text}`
            return (
              <div
                key={i}
                className={`settings-log-row settings-log-${l.level}`}
                title={full}
                onDoubleClick={() => { void navigator.clipboard.writeText(full).then(() => showToast('已复制此行')) }}
              >
                <span className="settings-log-time">{l.time}</span>
                <span className="settings-log-level">{l.level}</span>
                <span className="settings-log-src" title={l.src ?? ''}>{l.src ?? ''}</span>
                <span className="settings-log-msg">{l.text}</span>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
