import { useRef, type WheelEvent } from 'react'
import { IconPlus } from '../icons'
import { SessionTab } from './SessionTab'
import type { SessionTab as SessionTabType } from '../../hooks/use-tabs'

export interface SessionTabStripProps {
  tabs: SessionTabType[]
  activeId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onAdd: () => void
}

export function SessionTabStrip({
  tabs,
  activeId,
  onSelect,
  onClose,
  onAdd,
}: SessionTabStripProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current
    if (!el) return
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY
    }
  }

  return (
    <div className="tab-strip" onWheel={handleWheel}>
      <div className="tab-scroll" ref={scrollRef}>
        {tabs.map((t) => (
          <SessionTab
            key={t.id}
            title={t.title}
            isActive={t.id === activeId}
            onSelect={() => onSelect(t.id)}
            onClose={() => onClose(t.id)}
          />
        ))}
      </div>
      <button className="tab-add" onClick={onAdd} title="新建对话 (⌘T)" aria-label="New tab">
        <IconPlus size={13} />
      </button>
    </div>
  )
}
