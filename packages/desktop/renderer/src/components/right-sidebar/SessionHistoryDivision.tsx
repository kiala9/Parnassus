import { useState } from 'react'
import { useSession } from '../../hooks/use-session'

export interface SessionHistoryDivisionProps {
  activeSessionId: string | null
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function SessionHistoryDivision({ activeSessionId }: SessionHistoryDivisionProps) {
  const { session } = useSession(activeSessionId)
  const [filter, setFilter] = useState('')

  if (!activeSessionId) {
    return <div className="rs-empty">无会话</div>
  }

  const messages = session?.messages ?? []
  const needle = filter.trim().toLowerCase()
  const filtered = needle
    ? messages.filter((m) => m.content.toLowerCase().includes(needle))
    : messages

  return (
    <div className="rs-history-pane">
      <div className="rs-history-header">
        <span className="rs-history-title">消息</span>
        <span className="rs-history-count">{messages.length}</span>
      </div>
      <input
        className="rs-history-filter"
        placeholder="筛选消息..."
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      {filtered.length === 0 ? (
        <div className="rs-empty">{messages.length === 0 ? '暂无消息' : '无匹配'}</div>
      ) : (
        <ol className="rs-history-list">
          {filtered.map((m) => {
            const index = messages.indexOf(m) + 1
            return (
              <li key={m.id} className={`rs-history-item rs-history-${m.role}`}>
                <div className="rs-history-row">
                  <span className="rs-history-dot" />
                  <span className="rs-history-index">#{index}</span>
                  <span className="rs-history-time">{formatTime(m.createdAt)}</span>
                </div>
                <div className="rs-history-content">{m.content}</div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
