import { useState } from 'react'
import { IconChevron } from '../icons'
import type { PipelineOutput } from '../../hooks/use-pipeline-outputs'

export interface OutputsSectionProps {
  outputs: PipelineOutput[]
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatRelTime(mtime: number): string {
  const diff = Date.now() - mtime
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return `${mins}分前`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}小时前`
  const days = Math.floor(hours / 24)
  return `${days}天前`
}

export function OutputsSection({ outputs }: OutputsSectionProps) {
  const [collapsed, setCollapsed] = useState(false)

  if (outputs.length === 0) return null

  return (
    <section className="outs-section">
      <button
        type="button"
        className="outs-header"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
      >
        <span className={`outs-chevron${collapsed ? '' : ' outs-chevron-open'}`}>
          <IconChevron size={14} />
        </span>
        <span className="outs-title">输出</span>
        <span className="outs-count">{outputs.length}</span>
      </button>
      {!collapsed && (
        <ul className="outs-body">
          {outputs.map((o) => (
            <li key={o.filename} className="outs-item">
              <span className="outs-file-icon" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 2.5h5l3 3v8a.5.5 0 0 1-.5.5h-7.5a.5.5 0 0 1-.5-.5v-10.5a.5.5 0 0 1 .5-.5z" />
                  <path d="M9 2.5v3h3" />
                </svg>
              </span>
              <div className="outs-meta">
                <div className="outs-filename">{o.filename}</div>
                <div className="outs-size-time">
                  {formatSize(o.sizeBytes)} · {formatRelTime(o.mtime)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
