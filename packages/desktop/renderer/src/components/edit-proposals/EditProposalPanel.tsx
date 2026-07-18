import { useCallback, useEffect, useMemo, useState } from 'react'
import type { EditProposal, EditProposalTarget } from '@muses/writing-contracts'
import { IconCheck, IconUndo } from '../icons'

export interface EditProposalPanelProps {
  bookId: string
  target: EditProposalTarget
  expectedOutlineVersion?: number
}

const STATUS_LABEL: Record<EditProposal['segments'][number]['status'], string> = {
  pending: '待处理',
  applied: '已应用',
  conflict: '冲突',
  failed: '失败',
  reverted: '已撤销',
  skipped: '已跳过',
  rejected: '已拒绝',
}

const STATUS_BADGE: Record<
  EditProposal['segments'][number]['status'],
  'info' | 'success' | 'warn' | 'fail' | 'neutral'
> = {
  pending: 'info',
  applied: 'success',
  conflict: 'warn',
  failed: 'fail',
  reverted: 'neutral',
  skipped: 'neutral',
  rejected: 'neutral',
}

export function EditProposalPanel({
  bookId,
  target,
  expectedOutlineVersion,
}: EditProposalPanelProps) {
  const [proposals, setProposals] = useState<EditProposal[]>([])
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const next = await window.muses?.editProposal.list({ bookId, target })
    setProposals(next ?? [])
    setChecked((prev) => {
      const nextChecked = new Set(prev)
      for (const proposal of next ?? []) {
        for (const segment of proposal.segments) {
          if (segment.status === 'pending' && !nextChecked.has(segment.id)) {
            nextChecked.add(segment.id)
          }
        }
      }
      return nextChecked
    })
  }, [bookId, target])

  useEffect(() => {
    void load().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [load])

  useEffect(() => {
    const offProposal = window.muses?.events.onEditProposalUpdated((event) => {
      if (event.bookId === bookId && sameTarget(event.proposal.target, target)) void load()
    })
    const offBible = target.kind === 'bible'
      ? window.muses?.events.onBookBibleLiveEdited((event) => {
          if (event.bookId === bookId) void load()
        })
      : undefined
    return () => {
      offProposal?.()
      offBible?.()
    }
  }, [bookId, load, target])

  const selectedByProposal = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const proposal of proposals) {
      map.set(
        proposal.id,
        proposal.segments
          .filter((segment) => segment.status === 'pending' && checked.has(segment.id))
          .map((segment) => segment.id),
      )
    }
    return map
  }, [checked, proposals])

  const toggle = (id: string): void => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const apply = async (proposalId: string): Promise<void> => {
    const itemIds = selectedByProposal.get(proposalId) ?? []
    if (itemIds.length === 0) return
    setBusy(`apply:${proposalId}`)
    setError(null)
    try {
      await window.muses?.editProposal.applyItems({
        bookId,
        proposalId,
        itemIds,
        ...(expectedOutlineVersion !== undefined ? { expectedOutlineVersion } : {}),
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const revert = async (proposalId: string, itemId: string): Promise<void> => {
    setBusy(`revert:${proposalId}:${itemId}`)
    setError(null)
    try {
      await window.muses?.editProposal.revertItem({
        bookId,
        proposalId,
        itemId,
        ...(expectedOutlineVersion !== undefined ? { expectedOutlineVersion } : {}),
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="edit-proposal-panel" aria-label="编辑提案">
      <div className="edit-proposal-panel-head">
        <span>编辑提案</span>
        <strong>{proposals.length}</strong>
      </div>
      {error && <div className="edit-proposal-error" role="alert">{error}</div>}
      {proposals.length === 0 ? (
        <div className="edit-proposal-empty">暂无编辑提案</div>
      ) : proposals.map((proposal) => {
        const selectedIds = selectedByProposal.get(proposal.id) ?? []
        return (
          <article className="edit-proposal-card" key={proposal.id}>
            <div className="edit-proposal-card-head">
              <strong>{proposal.id}</strong>
              <span>{proposal.status}</span>
            </div>
            <div className="edit-proposal-segments">
              {proposal.segments.map((segment) => (
                <div className="edit-proposal-segment" key={segment.id}>
                  <label className="edit-proposal-segment-main">
                    <input
                      type="checkbox"
                      checked={checked.has(segment.id)}
                      disabled={segment.status !== 'pending'}
                      onChange={() => toggle(segment.id)}
                    />
                    <span className={`card-badge card-badge--${STATUS_BADGE[segment.status]}`}>
                      {STATUS_LABEL[segment.status]}
                    </span>
                    <span className="edit-proposal-segment-id">{segment.id}</span>
                  </label>
                  <div className="edit-proposal-diff">
                    <del>{segment.anchor.oldText || '插入点'}</del>
                    <ins>{segment.newText}</ins>
                  </div>
                  {segment.reason && <div className="edit-proposal-reason">{segment.reason}</div>}
                  {segment.status === 'applied' && segment.undo && (
                    <button
                      className="util-btn"
                      type="button"
                      aria-label={`撤销 ${segment.id}`}
                      disabled={busy !== null}
                      onClick={() => void revert(proposal.id, segment.id)}
                    >
                      <IconUndo size={12} />
                      <span>撤销</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
            <button
              className="util-btn edit-proposal-apply"
              type="button"
              aria-label="应用所选"
              disabled={selectedIds.length === 0 || busy !== null}
              onClick={() => void apply(proposal.id)}
            >
              <IconCheck size={12} />
              <span>应用所选</span>
            </button>
          </article>
        )
      })}
    </section>
  )
}

function sameTarget(a: EditProposalTarget, b: EditProposalTarget): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'bible' && b.kind === 'bible') return a.section === b.section
  if (a.kind === 'node' && b.kind === 'node') {
    return a.nodeId === b.nodeId && a.chapterNumber === b.chapterNumber
  }
  return false
}
