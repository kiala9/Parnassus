import { useEffect, useMemo, useRef, useState } from 'react'
import type { CodexChangeProposal, CodexMutationIntent } from '@muses/writing-contracts'
import type {
  CodexProposalFieldEdit,
  CodexProposalFieldRow,
  CodexProposalReviewDetail,
} from '../../../../../shared/ipc-contract.js'
import { IconCheck, IconEdit, IconX } from '../../icons.js'
import './CodexProposalReviewPanel.css'

export interface CodexProposalReviewPanelProps {
  readonly detail: CodexProposalReviewDetail
  readonly busy?: boolean
  readonly error?: string | null
  readonly onAccept: () => void
  readonly onAcceptEdited: (edits: readonly CodexProposalFieldEdit[]) => void
  readonly onReject: () => void
  /** Report unsaved proposal draft edits to the host dirty guard. */
  readonly onDirtyChange?: (dirty: boolean) => void
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined) return ''
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/**
 * Type hint for edit wire values.
 * - string fields: keep raw input (so '123'/'true'/'null' stay strings)
 * - number/boolean/object/array: JSON.parse when possible
 */
export function editValueTypeHint(
  row: CodexProposalFieldRow,
  proposal: CodexChangeProposal,
): 'string' | 'json' {
  const op = updateOpForRow(proposal, row)
  const candidates: unknown[] = []
  if (op && op.op === 'set') candidates.push(op.value)
  candidates.push(row.proposed, row.current, row.base)
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue
    if (typeof candidate === 'string') return 'string'
    return 'json'
  }
  return 'string'
}

export function parseEditedValue(raw: string, hint: 'string' | 'json'): unknown {
  if (hint === 'string') return raw
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  try {
    return JSON.parse(trimmed)
  } catch {
    return raw
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  return formatValue(a) === formatValue(b)
}

function rowKey(row: CodexProposalFieldRow): string {
  return `${row.intentIndex}:${row.field}`
}

/** Only update intents with a matching real patch op may be edited. */
export function isProposalRowEditable(
  proposal: CodexChangeProposal,
  row: CodexProposalFieldRow,
): boolean {
  const intent = proposal.intents[row.intentIndex]
  if (!intent || intent.action !== 'update') return false
  return intent.patch.ops.some((op) => op.field === row.field)
}

function updateOpForRow(
  proposal: CodexChangeProposal,
  row: CodexProposalFieldRow,
): Extract<CodexMutationIntent, { action: 'update' }>['patch']['ops'][number] | null {
  const intent = proposal.intents[row.intentIndex]
  if (!intent || intent.action !== 'update') return null
  return intent.patch.ops.find((op) => op.field === row.field) ?? null
}

function initDraftsFromDetail(detail: CodexProposalReviewDetail): {
  drafts: Record<string, string>
  unset: Set<string>
} {
  const drafts: Record<string, string> = {}
  const unset = new Set<string>()
  for (const row of detail.rows) {
    const key = rowKey(row)
    const op = updateOpForRow(detail.proposal, row)
    if (op?.op === 'unset') {
      unset.add(key)
      drafts[key] = ''
    } else {
      drafts[key] = formatValue(row.proposed)
    }
  }
  return { drafts, unset }
}

export function CodexProposalReviewPanel({
  detail,
  busy = false,
  error = null,
  onAccept,
  onAcceptEdited,
  onReject,
  onDirtyChange,
}: CodexProposalReviewPanelProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [unsetKeys, setUnsetKeys] = useState<ReadonlySet<string>>(() => new Set())
  const identityRef = useRef<string | null>(null)

  useEffect(() => {
    const id = detail.proposal.id
    if (identityRef.current === id) {
      // Same proposal: keep drafts; seed any newly appeared row keys only.
      setDrafts((prev) => {
        const next = { ...prev }
        for (const row of detail.rows) {
          const key = rowKey(row)
          if (key in next) continue
          const op = updateOpForRow(detail.proposal, row)
          next[key] = op?.op === 'unset' ? '' : formatValue(row.proposed)
        }
        return next
      })
      setUnsetKeys((prev) => {
        let changed = false
        const next = new Set(prev)
        for (const row of detail.rows) {
          const key = rowKey(row)
          if (next.has(key)) continue
          const op = updateOpForRow(detail.proposal, row)
          if (op?.op === 'unset') {
            next.add(key)
            changed = true
          }
        }
        return changed ? next : prev
      })
      return
    }
    identityRef.current = id
    const initialized = initDraftsFromDetail(detail)
    setDrafts(initialized.drafts)
    setUnsetKeys(initialized.unset)
  }, [detail])

  useEffect(() => {
    return () => onDirtyChange?.(false)
  }, [onDirtyChange])

  const edits = useMemo((): CodexProposalFieldEdit[] => {
    const out: CodexProposalFieldEdit[] = []
    for (const row of detail.rows) {
      if (!isProposalRowEditable(detail.proposal, row)) continue
      const key = rowKey(row)
      const original = updateOpForRow(detail.proposal, row)
      const originallyUnset = original?.op === 'unset'
      const markedUnset = unsetKeys.has(key)
      const hint = editValueTypeHint(row, detail.proposal)

      if (markedUnset) {
        if (!originallyUnset) {
          out.push({
            intentIndex: row.intentIndex,
            field: row.field,
            edit: { kind: 'unset' },
          })
        }
        continue
      }

      const draftRaw = drafts[key]
      if (draftRaw === undefined) continue
      const nextValue = parseEditedValue(draftRaw, hint)
      if (originallyUnset || !sameValue(nextValue, row.proposed)) {
        out.push({
          intentIndex: row.intentIndex,
          field: row.field,
          edit: { kind: 'set', value: nextValue },
        })
      }
    }
    return out
  }, [detail, drafts, unsetKeys])

  const dirty = edits.length > 0

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  const proposal: CodexChangeProposal = detail.proposal
  const canDecide = proposal.status === 'pending' || proposal.status === 'conflict'

  return (
    <section className="codex-proposal-review" aria-label="待审变更详情">
      <header className="codex-proposal-review-head">
        <div>
          <div className="codex-proposal-review-eyebrow">待审变更</div>
          <h2 className="codex-proposal-review-title">{proposal.id}</h2>
          {proposal.rationale && (
            <p className="codex-proposal-review-rationale">{proposal.rationale}</p>
          )}
        </div>
        <span className={`codex-proposal-status codex-proposal-status--${proposal.status}`}>
          {proposal.status}
        </span>
      </header>

      {error && (
        <div className="codex-proposal-review-error" role="alert">{error}</div>
      )}

      {detail.rows.length === 0 ? (
        <div className="codex-proposal-review-empty">无字段变更</div>
      ) : (
        <div className="codex-proposal-rows">
          {detail.rows.map((row) => {
            const key = rowKey(row)
            const editable = canDecide && isProposalRowEditable(proposal, row)
            const isUnset = unsetKeys.has(key)
            return (
              <article className="codex-proposal-row" key={key}>
                <div className="codex-proposal-row-head">
                  <code className="codex-proposal-field">{row.field}</code>
                  <span className={`codex-proposal-outcome codex-proposal-outcome--${row.outcome}`}>
                    {row.outcome}
                  </span>
                </div>
                <dl className="codex-proposal-triad">
                  <div>
                    <dt>base</dt>
                    <dd>{formatValue(row.base) || '—'}</dd>
                  </div>
                  <div>
                    <dt>current</dt>
                    <dd>{formatValue(row.current) || '—'}</dd>
                  </div>
                  <div>
                    <dt>proposed</dt>
                    <dd>
                      {editable && !isUnset ? (
                        <textarea
                          className="codex-proposal-proposed-input"
                          aria-label={`编辑 ${row.field}`}
                          value={drafts[key] ?? ''}
                          disabled={busy}
                          onChange={(event) => {
                            const value = event.currentTarget.value
                            setDrafts((prev) => ({ ...prev, [key]: value }))
                          }}
                        />
                      ) : (
                        <span className={isUnset ? 'codex-proposal-proposed-unset' : undefined}>
                          {isUnset ? '（已取消设置）' : (formatValue(row.proposed) || '—')}
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>
                {editable && (
                  <div className="codex-proposal-row-edit-controls">
                    {isUnset ? (
                      <button
                        type="button"
                        className="util-btn"
                        disabled={busy}
                        aria-label={`恢复设置 ${row.field}`}
                        onClick={() => {
                          setUnsetKeys((prev) => {
                            const next = new Set(prev)
                            next.delete(key)
                            return next
                          })
                          setDrafts((prev) => ({
                            ...prev,
                            [key]: formatValue(row.proposed),
                          }))
                        }}
                      >
                        恢复设置
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="util-btn"
                        disabled={busy}
                        aria-label={`取消设置 ${row.field}`}
                        onClick={() => {
                          setUnsetKeys((prev) => new Set(prev).add(key))
                        }}
                      >
                        取消设置
                      </button>
                    )}
                  </div>
                )}
                {row.evidence && (
                  <div className="codex-proposal-evidence">
                    <span>evidence</span>
                    <p>{row.evidence}</p>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      {detail.conflicts.length > 0 && (
        <div className="codex-proposal-conflicts" role="status">
          <strong>冲突 {detail.conflicts.length}</strong>
          <ul>
            {detail.conflicts.map((conflict) => (
              <li key={`${conflict.intentIndex}:${conflict.field}`}>
                <code>{conflict.field}</code>
                {' — '}
                {conflict.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      <footer className="codex-proposal-actions">
        <button
          type="button"
          className="util-btn"
          disabled={busy || !canDecide}
          aria-label="采纳"
          onClick={() => onAccept()}
        >
          <IconCheck size={12} />
          <span>采纳</span>
        </button>
        <button
          type="button"
          className="util-btn"
          disabled={busy || !canDecide || edits.length === 0}
          aria-label="编辑后采纳"
          onClick={() => onAcceptEdited(edits)}
        >
          <IconEdit size={12} />
          <span>编辑后采纳</span>
        </button>
        <button
          type="button"
          className="util-btn codex-proposal-btn-danger"
          disabled={busy || !canDecide}
          aria-label="拒绝"
          onClick={() => onReject()}
        >
          <IconX size={12} />
          <span>拒绝</span>
        </button>
      </footer>
    </section>
  )
}
