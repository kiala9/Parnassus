import { useState } from 'react'
import type { IssueThread as IssueThreadData } from './edit-op-threads'
import { occurrenceKey } from './edit-op-threads'
import { summarizeOp } from './edit-op-summary'
import { EditOpRow, issueChip } from './EditOpCard'

/**
 * Right-side note on a thread head — spec §4.1 (landed-new, not a mockup
 * literal: L2's own thread heads only ever showed "N op"). Ranges collapse to
 * a single L{a}–{b} when every ranged op in the thread agrees; disagree ⇒
 * min–max; none carry a range ⇒ count only.
 */
export function threadRangeNote(thread: IssueThreadData): string {
  const n = thread.ops.length
  const ranged = thread.ops
    .map((o) => o.card.range)
    .filter((r): r is NonNullable<typeof r> => r?.lineStart !== undefined)
  if (ranged.length === 0) return `${n} op`

  const ends = ranged.map((r) => r.lineEnd ?? r.lineStart!)
  const first = ranged[0]!
  const firstEnd = first.lineEnd ?? first.lineStart!
  const allSame = ranged.every((r) => r.lineStart === first.lineStart && (r.lineEnd ?? r.lineStart!) === firstEnd)

  if (allSame) {
    return firstEnd !== first.lineStart ? `${n} op · L${first.lineStart}–${firstEnd}` : `${n} op · L${first.lineStart}`
  }
  const min = Math.min(...ranged.map((r) => r.lineStart!))
  const max = Math.max(...ends)
  return `${n} op · L${min}–${max}`
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      className={open ? 'tx-th-chev is-open' : 'tx-th-chev'}
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  )
}

/** One issue thread — spec §4.1/§4.2. `issueId: null` is the tail "未挂 issue" bucket, always expanded, no status furniture. */
export function IssueThreadView({ thread }: { thread: IssueThreadData }) {
  const [open, setOpen] = useState(true)

  if (thread.issueId === null) {
    return (
      <div className="tx-th is-orphan">
        <div className="tx-th-orphan-lab">未挂 issue</div>
        <div className="tx-th-body">
          {thread.ops.map((occ) => (
            <EditOpRow
              key={occurrenceKey(occ.card.opId, thread.issueId)}
              occ={occ}
              summary={summarizeOp(occ.card)}
              selfIssueId={null}
            />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className={`tx-th is-${thread.status}${open ? ' is-open' : ''}`}>
      <button type="button" className="tx-th-head" onClick={() => setOpen((v) => !v)}>
        <span className="tx-th-node" aria-hidden="true" />
        <span className="tx-th-id">{issueChip(thread.issueId)}</span>
        <span className="tx-th-badge">{thread.status === 'fixed' ? '已修' : '未落地'}</span>
        <span className="tx-th-meta">{threadRangeNote(thread)}</span>
        <Chevron open={open} />
      </button>
      {open && (
        <div className="tx-th-body">
          {thread.ops.map((occ) => (
            <EditOpRow
              key={occurrenceKey(occ.card.opId, thread.issueId)}
              occ={occ}
              summary={summarizeOp(occ.card)}
              selfIssueId={thread.issueId}
            />
          ))}
        </div>
      )}
    </div>
  )
}
