import { useState } from 'react'
import { IconChevron } from '../icons'

export type SourceKind = 'chapter' | 'note' | 'archive' | 'style'

export interface SourceItem {
  kind: SourceKind
  label: string
}

export interface SourcesSectionProps {
  sources: SourceItem[]
}

const KIND_LABEL: Record<SourceKind, string> = {
  chapter: '章节',
  note: '笔记',
  archive: '档案',
  style: '风格',
}

export function SourcesSection({ sources }: SourcesSectionProps) {
  const [collapsed, setCollapsed] = useState(false)

  if (sources.length === 0) return null

  return (
    <section className="srcs-section">
      <button
        type="button"
        className="srcs-header"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
      >
        <span className={`srcs-chevron${collapsed ? '' : ' srcs-chevron-open'}`}>
          <IconChevron size={14} />
        </span>
        <span className="srcs-title">来源</span>
        <span className="srcs-count">{sources.length}</span>
      </button>
      {!collapsed && (
        <ul className="srcs-body">
          {sources.map((s, i) => (
            <li key={i} className="srcs-item">
              <span className="srcs-pill">{KIND_LABEL[s.kind]}</span>
              <span className="srcs-label">{s.label}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
