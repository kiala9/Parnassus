import { useEffect, useRef, useState } from 'react'
import { IconSearch, IconX } from '../icons'
import { SEARCH_RESULTS } from '../../mock-data'

export interface GlobalSearchModalProps {
  onClose: () => void
}

type Scope = 'project' | 'recent' | 'all'

interface ScopeChipProps {
  label: string
  count: string
  active: boolean
  onClick: () => void
}

function ScopeChip({ label, count, active, onClick }: ScopeChipProps) {
  return (
    <button
      className={`scope-chip${active ? ' scope-chip-active' : ''}`}
      onClick={onClick}
    >
      {label}
      <span className="scope-count">{count}</span>
    </button>
  )
}

interface ResultItemProps {
  icon?: string
  title?: string
  sub?: string
  time?: string
  snippet?: string
  session?: string
}

function ResultItem({ icon, title, sub, time, snippet, session }: ResultItemProps) {
  return (
    <div className="result-item" role="option">
      <span className="result-icon">{icon ?? '💬'}</span>
      <div className="result-body">
        {title && <span className="result-title">{title}</span>}
        {snippet && <span className="result-snippet">{snippet}</span>}
        <span className="result-sub">{sub ?? session}</span>
      </div>
      {time && <span className="result-time">{time}</span>}
    </div>
  )
}

export function GlobalSearchModal({ onClose }: GlobalSearchModalProps) {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<Scope>('project')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="modal-backdrop"
      onMouseDown={onClose}
      role="dialog"
      aria-label="Global search"
    >
      <div className="search-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="search-row">
          <IconSearch
            size={16}
            style={{ color: 'var(--text-4)', flexShrink: 0 }}
          />
          <input
            ref={inputRef}
            className="search-input"
            placeholder="搜索章节、对话、项目…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search"
          />
          {query && (
            <button
              className="search-clear"
              onClick={() => setQuery('')}
              aria-label="Clear"
            >
              <IconX size={11} />
            </button>
          )}
        </div>

        <div className="scope-bar">
          <ScopeChip
            label="本项目"
            count="12"
            active={scope === 'project'}
            onClick={() => setScope('project')}
          />
          <ScopeChip
            label="最近90天"
            count="87"
            active={scope === 'recent'}
            onClick={() => setScope('recent')}
          />
          <ScopeChip
            label="全部"
            count="340"
            active={scope === 'all'}
            onClick={() => setScope('all')}
          />
        </div>

        <div className="search-results" role="listbox">
          <div className="result-group">
            <div className="result-group-header">最近对话</div>
            {SEARCH_RESULTS.sessions.map((r) => (
              <ResultItem key={r.id} icon={r.icon} title={r.title} sub={r.sub} time={r.time} />
            ))}
          </div>
          <div className="result-group">
            <div className="result-group-header">消息片段</div>
            {SEARCH_RESULTS.messages.map((r) => (
              <ResultItem key={r.id} snippet={r.snippet} session={r.session} time={r.time} />
            ))}
          </div>
        </div>

        <div className="search-footer">
          <span className="kbd">↑↓</span> 导航&ensp;
          <span className="kbd">↵</span> 打开&ensp;
          <span className="kbd">Esc</span> 关闭
          <span className="search-footer-right">
            {query ? `"${query}" · 结果来自索引` : '正在索引 3 / 5 个工作区'}
          </span>
        </div>
      </div>
    </div>
  )
}
