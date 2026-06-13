import type { ReactNode } from 'react'
import type { BookBibleDraftIndex } from '../../../../../shared/ipc-contract'
import {
  IconCheck,
  IconEdit,
  IconX,
} from '../../icons'

type DraftSummary = BookBibleDraftIndex['drafts'][number]

function scoreBucket(score: number): 'red' | 'yellow' | 'green' {
  if (score < 60) return 'red'
  if (score < 80) return 'yellow'
  return 'green'
}

function statusBadge(status: DraftSummary['status']): ReactNode {
  switch (status) {
    case 'generating': return <span className="aw-spinner aw-spinner-chip" aria-hidden />
    case 'manual-edit': return <IconEdit size={10} />
    case 'final': return <IconCheck size={10} />
    case 'superseded': return <IconX size={10} />
    case 'pending': return <span className="aw-chip-dot" aria-hidden />
    default: return null
  }
}

export interface DraftStripProps {
  drafts: readonly DraftSummary[]
  activeIndex: number | null
  onSelect: (index: number) => void
}

export function DraftStrip({ drafts, activeIndex, onSelect }: DraftStripProps) {
  return (
    <div className="aw-drafts-strip" role="tablist" aria-label="设定稿草稿">
      {drafts.map((d) => {
        const isActive = activeIndex === d.index
        const isFinalChip = d.status === 'final'
        const badge = statusBadge(d.status)
        return (
          <button
            key={d.index}
            role="tab"
            aria-selected={isActive}
            className={`aw-draft-chip${isActive ? ' aw-draft-chip-active' : ''}${isFinalChip ? ' aw-draft-chip-final' : ''}`}
            onClick={() => onSelect(d.index)}
            title={`${d.status} · ${d.createdAt.slice(0, 16).replace('T', ' ')}`}
          >
            {badge && <span className="aw-chip-badge" aria-hidden>{badge}</span>}
            <span>草稿 {d.index}</span>
            {d.auditTotalScore !== undefined && (
              <span className={`aw-score aw-score-${scoreBucket(d.auditTotalScore)}`}>
                {d.auditTotalScore}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
