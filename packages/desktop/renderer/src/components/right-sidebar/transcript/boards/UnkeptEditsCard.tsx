// TBO Ship1 B3 — failed/aborted attempts' edit-ops were never kept in any
// draft, so they render as a collapsed intent list (no line anchors, no
// 改动 N/N navigation) instead of being anchored into the PARENT text they
// never touched. Applied ops = "未保留" (kept in the dead scratch only);
// failed ops = "被拒" (forensics: they carry the rejected params/error).
// Expanding shows each op via the regular EditOpCardView (old/new snippets,
// no anchor).
import { useState } from 'react'
import type { EditOpCard } from './boards-view'
import { EditOpCardView } from './EditOpCard'

export function UnkeptEditsCard({ ops }: { ops: readonly EditOpCard[] }) {
  const [open, setOpen] = useState(false)
  const shown = ops.filter((op) => op.tool !== 'finish_revision')
  if (shown.length === 0) return null
  const applied = shown.filter((op) => op.state === 'applied').length
  const rejected = shown.length - applied
  const title = applied > 0
    ? `该稿 ${applied} 处改动未保留${rejected > 0 ? ` · ${rejected} 处被拒` : ''}`
    : `该稿 ${rejected} 处改动被拒`
  return (
    <section className="tx-unkept" aria-label="未保留改动">
      <button
        type="button"
        className="tx-unkept-head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={open ? 'tx-unkept-chev is-open' : 'tx-unkept-chev'}
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
        {title}
        <span className="tx-unkept-hint">{open ? '收起' : '展开查看意图'}</span>
      </button>
      {open && (
        <div className="tx-unkept-list">
          {shown.map((op) => (
            <EditOpCardView key={op.opId} card={op} />
          ))}
        </div>
      )}
    </section>
  )
}
