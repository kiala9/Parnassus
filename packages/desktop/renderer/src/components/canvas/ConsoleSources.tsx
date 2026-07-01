import { useState } from 'react'
import type { RunState } from '../../hooks/use-begin-chapter'

// SP-C Ship 5 Task 3 — 来源胶卷: a collapsible film-spool reel summarizing the
// composer-context sources for this run. Renders {kind,label} only — parity
// with the existing (drawer-shared) <SourcesSection>; reason/excerpt/layer
// are Ship-5-later polish, not modeled on RunState['sources'] yet. Collapsed
// by default; no reel at all when there are no sources.
const KIND_LABEL: Record<'chapter' | 'note' | 'archive' | 'style', string> = {
  chapter: '章节',
  note: '笔记',
  archive: '档案',
  style: '风格',
}

export function ConsoleSources({ sources }: { sources: RunState['sources'] }) {
  const [open, setOpen] = useState(false)

  if (sources.length === 0) return null

  return (
    <div className={`cc-sources${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className={`cc-roll-hd${open ? ' is-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="cc-spool">
          <b>{sources.length}</b>
        </span>
        <span className="cc-roll-tt">
          <span className="cc-rtt">来源 · {sources.length} 卷参考</span>
          <span className="cc-rsub">写作引用的检索素材</span>
        </span>
        <span className="cc-rchev">
          {open ? '收起' : '展开'}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <ul className="cc-src-list">
          {sources.map((s, i) => (
            <li key={i} className="cc-src">
              <span className="cc-src-pill">{KIND_LABEL[s.kind]}</span>
              <span className="cc-src-label">{s.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
