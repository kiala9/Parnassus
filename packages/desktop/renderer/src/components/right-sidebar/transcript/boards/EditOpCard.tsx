import { useState } from 'react'
import type { EditOpCard } from './boards-view'
import type { OpSummary } from './edit-op-summary'
import type { OpOccurrence } from './edit-op-threads'
import { humanError } from './edit-op-error'

export const TOOL_LABEL: Record<EditOpCard['tool'], string> = {
  replace_range: '替换',
  insert: '插入',
  delete: '删除',
  finish_revision: '完成修订',
  write_field: '写字段',
  insert_list_item: '插入列表项',
  delete_list_item: '删除列表项',
}

type NonAppliedState = Exclude<EditOpCard['state'], 'applied'>

const STATE_LABEL: Record<NonAppliedState, string> = {
  proposed: '待执行',
  running: '执行中',
  failed: '失败',
  skipped: '已跳过',
}

const STATE_CHIP_CLASS: Record<NonAppliedState, string> = {
  proposed: 'is-state-prop',
  running: 'is-state-run',
  failed: 'is-state-fail',
  skipped: 'is-state-skip',
}

export function issueChip(id: string): string {
  const tail = id.split(':').pop()
  return tail ?? id
}

function evidenceLines(text: string, kind: 'del' | 'ins'): JSX.Element[] {
  return text.split('\n').map((line, i) => (
    <div key={i} className={`tx-op-ev-line ${kind === 'del' ? 'rx-del-line' : 'rx-ins-new'}`}>
      {line === '' ? <span className="tx-op-ev-blank">¶</span> : line}
    </div>
  ))
}

/**
 * RX row v2 (L·threadchip). Renders one op occurrence: intent + co-membership
 * chips + summary pills, with evidence (full old/new lines, or the human
 * error) gated behind `summary.expandable` — a pill ≤24 chars with no error
 * has nowhere else for its text to go, so no chevron means no more to show.
 *
 * `selfIssueId` doubles as the flat-vs-threaded discriminator: null means
 * either the ProseBoard "未挂 issue" tail thread or the UnkeptEditsCard flat
 * list, both of which render issue chips neutrally (no peer/self distinction —
 * there is no "current thread" to distinguish against).
 */
export function EditOpRow({
  occ,
  summary,
  selfIssueId,
}: {
  occ: OpOccurrence
  summary: OpSummary
  selfIssueId: string | null
}) {
  const [open, setOpen] = useState(false)
  const { card } = occ
  const start = card.range?.lineStart
  const end = card.range?.lineEnd
  const lineLabel = start !== undefined
    ? `L${start}${end !== undefined && end !== start ? `–${end}` : ''}`
    : null

  const errorTitle = card.error ? `${card.error.code}: ${card.error.message}` : undefined
  const stateLabel = card.state === 'failed' && card.error
    ? humanError(card.error.code)
    : card.state !== 'applied' ? STATE_LABEL[card.state] : null

  const otherIssueIds = occ.issueIds.filter((id) => id !== selfIssueId)
  const dupTitle = occ.occurrence > 0
    ? `同一条改动，也在 ${(selfIssueId === null ? occ.issueIds : otherIssueIds).map(issueChip).join('、')} 下`
    : undefined

  const main = (
    <div className="tx-op-main">
      <div className="tx-op-intent-row">
        {occ.occurrence > 0 && (
          <svg
            className="tx-op-dup"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <title>{dupTitle}</title>
            <path d="m17 2 4 4-4 4" />
            <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
            <path d="m7 22-4-4 4-4" />
            <path d="M21 13v1a4 4 0 0 1-4 4H3" />
          </svg>
        )}
        <div className="tx-op-intent">{card.summary}</div>
      </div>
      <div className="tx-op-chips">
        <span className="tx-op-chip">{TOOL_LABEL[card.tool]}</span>
        {lineLabel !== null && <span className="tx-op-chip">{lineLabel}</span>}
        {card.state !== 'applied' && (
          <span className={`tx-op-chip ${STATE_CHIP_CLASS[card.state]}`} title={errorTitle}>
            {stateLabel}
          </span>
        )}
        {occ.retries > 1 && (
          <span className="tx-op-chip is-x" title={errorTitle}>×{occ.retries}</span>
        )}
        {selfIssueId === null
          ? occ.issueIds.map((id) => (
              <span key={id} className="tx-op-chip is-iss">{issueChip(id)}</span>
            ))
          : (
            <>
              {otherIssueIds.map((id) => (
                <span key={id} className="tx-op-chip is-iss is-peer" title={`也属于 ${issueChip(id)}`}>
                  {issueChip(id)}
                </span>
              ))}
              {occ.issueIds.includes(selfIssueId) && (
                <span className="tx-op-chip is-iss is-self" title="当前线程">
                  {issueChip(selfIssueId)}
                </span>
              )}
            </>
          )}
        {summary.pills.map((pill) => (
          <span
            key={`${pill.kind}-${pill.text}`}
            className={`tx-op-chip is-${pill.kind}`}
            title={pill.full}
          >
            {pill.kind === 'del' ? '−' : '+'}{pill.text}
          </span>
        ))}
      </div>
    </div>
  )

  return (
    <div className={`tx-op-row is-${card.state}`}>
      <span className="tx-op-pip" aria-hidden="true" />
      {summary.expandable ? (
        <button type="button" className="tx-op-head" onClick={() => setOpen((v) => !v)}>
          {main}
          <svg
            className={open ? 'tx-op-chev is-open' : 'tx-op-chev'}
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
        </button>
      ) : (
        <div className="tx-op-head">{main}</div>
      )}
      {summary.expandable && open && (
        <div className="tx-op-ev">
          {card.error
            ? <div className="tx-op-ev-why" title={errorTitle}>{humanError(card.error.code)}</div>
            : (
              <>
                {card.oldSnippet !== undefined && evidenceLines(card.oldSnippet, 'del')}
                {card.newSnippet !== undefined && evidenceLines(card.newSnippet, 'ins')}
              </>
            )}
        </div>
      )}
    </div>
  )
}
