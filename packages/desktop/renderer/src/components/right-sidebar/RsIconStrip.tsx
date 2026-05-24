import { useRef, type ReactNode, type WheelEvent } from 'react'

export interface RsDivisionMeta {
  id: string
  title: string
  icon: ReactNode
}

export interface RsIconStripProps {
  divisions: RsDivisionMeta[]
  active: string
  onChange: (id: string) => void
}

export function RsIconStrip({ divisions, active, onChange }: RsIconStripProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current
    if (!el) return
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY
    }
  }

  return (
    <div className="rs-icon-strip">
      <div className="rs-icon-list" ref={scrollRef} onWheel={onWheel}>
        {divisions.map((d) => (
          <button
            key={d.id}
            className={`rs-icon-tab${d.id === active ? ' is-active' : ''}`}
            onClick={() => onChange(d.id)}
            title={d.title}
            aria-label={d.title}
          >
            {d.icon}
          </button>
        ))}
      </div>
    </div>
  )
}
