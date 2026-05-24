import { useEffect, useState, type ReactNode } from 'react'
import { IconCheck, IconChevronDown, IconChevronRight, IconFileText } from '../icons'
import { MusesChapterCard } from './MusesChapterCard'
import {
  OUTPUT_ITEMS,
  PROGRESS_ITEMS,
  SOURCE_ITEMS,
  type ProgressItem,
} from '../../mock-data'

export interface MusesPipelinePopoverProps {
  onClose: () => void
}

interface WorkflowSectionProps {
  title: string
  badge?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}

function WorkflowSection({ title, badge, defaultOpen = false, children }: WorkflowSectionProps) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="rws-section">
      <button className="rws-section-header" onClick={() => setOpen((o) => !o)}>
        <span className="rws-section-chevron">
          {open ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
        </span>
        <span className="rws-section-title">{title}</span>
        {badge && <span className="rws-section-badge">{badge}</span>}
      </button>
      {open && <div className="rws-section-body">{children}</div>}
    </div>
  )
}

function ProgressList({ items }: { items: ProgressItem[] }) {
  return (
    <ul className="wf-list">
      {items.map((it, i) => (
        <li key={i} className={`wf-item wf-item-${it.state}`}>
          <span className="wf-icon">
            {it.state === 'done' && <IconCheck size={11} />}
            {it.state === 'active' && <span className="wf-dot-active" />}
            {it.state === 'todo' && <span className="wf-dot-todo" />}
          </span>
          <span className="wf-label">{it.label}</span>
          <span className="wf-meta">{it.meta}</span>
        </li>
      ))}
    </ul>
  )
}

function OutputList() {
  return (
    <ul className="out-list">
      {OUTPUT_ITEMS.map((it, i) => (
        <li key={i} className="out-item">
          <span className="out-icon">
            <IconFileText size={12} />
          </span>
          <div className="out-body">
            <span className="out-name">{it.name}</span>
            <span className="out-meta">
              {it.size} · {it.time}
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}

function SourceList() {
  return (
    <ul className="src-list">
      {SOURCE_ITEMS.map((it, i) => (
        <li key={i} className="src-item">
          <span className="src-tag">{it.tag}</span>
          <span className="src-name">{it.name}</span>
        </li>
      ))}
    </ul>
  )
}

export function MusesPipelinePopover({ onClose }: MusesPipelinePopoverProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null
      if (!t?.closest('.pipeline-popover') && !t?.closest('.util-btn-pipeline')) {
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClick)
    }
  }, [onClose])

  const progressDone = PROGRESS_ITEMS.filter((p) => p.state === 'done').length

  return (
    <div className="pipeline-popover" role="dialog" aria-label="Muses pipeline">
      <MusesChapterCard />
      <WorkflowSection
        title="进度"
        badge={`${progressDone + 1}/${PROGRESS_ITEMS.length}`}
        defaultOpen
      >
        <ProgressList items={PROGRESS_ITEMS} />
      </WorkflowSection>
      <WorkflowSection title="输出" badge={String(OUTPUT_ITEMS.length)}>
        <OutputList />
      </WorkflowSection>
      <WorkflowSection title="来源" badge={String(SOURCE_ITEMS.length)}>
        <SourceList />
      </WorkflowSection>
    </div>
  )
}
