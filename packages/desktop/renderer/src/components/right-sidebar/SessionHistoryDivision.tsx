import { useState } from 'react'
import { useSession } from '../../hooks/use-session'

export interface SessionHistoryDivisionProps {
  activeSessionId: string | null
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function jumpToMessage(msgId: string): void {
  // `data-msg-id` is the stable ChatMessage.id (not positional). Survives
  // optimistic ghost insertions + version-group swaps that would otherwise
  // shift the positional index between Thread render and click.
  const el = document.querySelector(
    `[data-msg-id="${CSS.escape(msgId)}"]`,
  )
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.add('msg-jump-highlight')
  window.setTimeout(() => el.classList.remove('msg-jump-highlight'), 1500)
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
            const idx = messages.indexOf(m)
            return (
              <li key={m.id} className={`rs-history-item rs-history-${m.role}`}>
                <button
                  type="button"
                  className="rs-history-btn"
                  onClick={() => jumpToMessage(m.id)}
                  title={m.content}
                >
                  <span className="rs-history-dot" />
                  <span className="rs-history-index">#{idx + 1}</span>
                  <span className="rs-history-time">{formatTime(m.createdAt)}</span>
                  <span className="rs-history-snippet">{m.content}</span>
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
