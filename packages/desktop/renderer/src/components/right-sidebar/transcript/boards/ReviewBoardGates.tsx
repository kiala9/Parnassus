import { useEffect } from 'react'
import { useRunGate } from '../../../../contexts/run-gate'
import { ReviewBoard } from './ReviewBoard'
import type { BoardsView } from './boards-view'
import type { AuditReport } from '../../../../components/canvas/ReviseGate'
import type { ReviseIssueDigest } from '../../../../../../shared/ipc-contract'
import type { AuditIssue } from '@muses/writing-contracts'
import { useGateDraft } from '../../../../hooks/use-gate-draft'
import { IconUndo, IconStar, IconCheck, IconRevise } from '../../../icons'

export interface ReviseGatePayload {
  payload: {
    auditReport: AuditReport
    reviseIssues?: ReviseIssueDigest[] | undefined
    continuitySettled?: boolean | undefined
    smallCa?: any
  }
  resolveRevise: (action: 'skip' | 'run' | 'revert' | 'revert-best', selectedIssueIds?: string[]) => void
  currentAuditSeq: number | null
  onJumpToProse: (attemptId: string | null, line: number | null) => void
}

export interface ReviseGatePickerProps {
  runId: string
  auditReport: AuditReport
  reviseIssues?: ReviseIssueDigest[] | undefined
  againstAttemptId: string | null
  resolveRevise: (action: 'skip' | 'run' | 'revert' | 'revert-best', selectedIssueIds?: string[]) => void
  onJumpToProse: (attemptId: string | null, line: number | null) => void
  issues?: AuditIssue[] | undefined
}

export function ReviseGatePicker({
  runId,
  auditReport,
  reviseIssues = [],
  againstAttemptId,
  resolveRevise,
  onJumpToProse,
  issues = [],
}: ReviseGatePickerProps) {
  const pickable = reviseIssues ?? []
  const hasPicker = pickable.length > 0

  // Mirror the backend selectReviseIssues policy EXACTLY
  const defaultSelectedIds = (() => {
    const actionable = pickable.filter((i) => i.severity === 'block' || i.severity === 'warn')
    const base = actionable.length > 0 ? actionable : pickable
    return base.map((i) => i.id)
  })()

  const issueSig = pickable.map((i) => `${i.id}:${i.severity}`).join('|')
  const { reviseSelection, reviseSelectionSig, hydrated, setReviseSelection } = useGateDraft(runId)

  const selected =
    reviseSelectionSig === issueSig ? new Set(reviseSelection) : new Set(defaultSelectedIds)

  useEffect(() => {
    if (!hydrated) return
    if (reviseSelectionSig !== issueSig) {
      setReviseSelection(defaultSelectedIds, issueSig)
    }
  }, [hydrated, issueSig, reviseSelectionSig, defaultSelectedIds, setReviseSelection])

  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setReviseSelection(Array.from(next), issueSig)
  }

  const blockCount = auditReport.severityCounts?.block ?? 0
  const prev = auditReport.prev
  const canRevert = prev !== undefined
  const best = auditReport.best
  const canRevertBest = best !== undefined
  const worse =
    prev !== undefined &&
    (blockCount > prev.blockCount || auditReport.overallScore < prev.overallScore)

  const getAnchor = (id: string) => {
    return issues.find((x) => x.id === id)?.anchor
  }

  return (
    <div className="tx-audit-report c-selectable-item--cinema-parent" data-testid="revise-gate-picker">
      <div className="tx-audit-card-head" style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: '8px', marginBottom: '8px' }}>
        <span className={`rev-verdict ${auditReport.passed ? 'rev-verdict-pass' : 'rev-verdict-fail'}`} style={{ fontWeight: 'bold' }}>
          {auditReport.passed ? '✓ 通过 · 无硬伤' : `✗ 未通过 · ${blockCount} 硬伤`}
        </span>
        <span className="rev-score" style={{ marginLeft: 'auto', font: '600 11px var(--font-mono)' }}>
          {auditReport.overallScore}分 · {auditReport.totalIssues}个
        </span>
      </div>

      {prev !== undefined && (
        <p className={`rev-trend${worse ? ' rev-trend-worse' : ''}`} style={{ fontSize: '11px', marginBottom: '8px' }}>
          {worse ? '本轮改稿后审稿变差：' : '本轮：'}
          {prev.overallScore} → {auditReport.overallScore}分 · 硬伤 {prev.blockCount} → {blockCount}
        </p>
      )}

      {hasPicker ? (
        <ul className="rev-picker tx-review-issues" style={{ display: 'flex', flexDirection: 'column', gap: '6px', listStyle: 'none', margin: '8px 0', padding: 0 }}>
          {pickable.map((iss) => {
            const anchor = getAnchor(iss.id)
            return (
              <li
                key={iss.id}
                className={`c-selectable-item ${selected.has(iss.id) ? 'is-selected' : ''}`}
                onClick={() => toggle(iss.id)}
                style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', borderRadius: '4px' }}
              >
                <input
                  type="checkbox"
                  className="c-selectable-checkbox rev-pick-box"
                  checked={selected.has(iss.id)}
                  onChange={() => {}}
                  onClick={(e) => e.stopPropagation()}
                  disabled={!hydrated}
                />
                <span className={`rev-issue-chip rev-chip-${iss.severity}`}>{iss.severity}</span>
                <span className="tx-review-issue-desc" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={iss.description}>
                  {iss.description}
                </span>
                {anchor?.line !== undefined && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span className="tx-review-issue-line">L{anchor.line}</span>
                    <button
                      type="button"
                      className="tx-jump-prose"
                      onClick={(e) => {
                        e.stopPropagation()
                        onJumpToProse(againstAttemptId, anchor.line ?? null)
                      }}
                    >
                      跳正文
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        auditReport.totalIssues > 0 && (
          <ul className="rev-issues tx-review-issues" style={{ margin: '8px 0', padding: 0 }}>
            {auditReport.moduleResults
              .flatMap((m) => m.topIssues ?? [])
              .slice(0, 5)
              .map((iss, i) => (
                <li key={i} className="rev-issue">
                  <span>{iss}</span>
                </li>
              ))}
          </ul>
        )
      )}

      <div className="rev-actions" style={{ display: 'flex', gap: '4px', marginTop: '8px' }}>
        {(canRevert || canRevertBest) && (
          <div className="rev-actions-left" style={{ display: 'flex', gap: '4px' }}>
            {canRevert && (
              <button
                type="button"
                className={`rev-btn rev-revert${worse ? ' rev-revert-strong' : ''}`}
                onClick={() => resolveRevise('revert')}
                disabled={!hydrated}
                title="回到上一稿"
              >
                <IconUndo size={14} />
              </button>
            )}
            {canRevertBest && (
              <button
                type="button"
                className="rev-btn rev-revert rev-revert-best"
                onClick={() => resolveRevise('revert-best')}
                disabled={!hydrated}
                title={`回到最优稿 · ${best!.overallScore}分`}
              >
                <IconStar size={14} filled />
              </button>
            )}
          </div>
        )}
        <button
          type="button"
          className="rev-btn rev-accept"
          onClick={() => resolveRevise('skip')}
          disabled={!hydrated}
          style={{ flex: 1 }}
        >
          <IconCheck size={14} />
          <span className="rev-btn-label" style={{ fontSize: '11px', marginLeft: '4px' }}>接受现稿</span>
        </button>
        <button
          type="button"
          className="rev-btn rev-run"
          onClick={() => resolveRevise('run', hasPicker ? Array.from(selected) : undefined)}
          disabled={(hasPicker && selected.size === 0) || !hydrated}
          style={{ flex: 1 }}
        >
          <IconRevise size={14} />
          <span className="rev-btn-label" style={{ fontSize: '11px', marginLeft: '4px' }}>运行 Revise</span>
        </button>
      </div>
    </div>
  )
}

export function ReviewBoardGates({
  view,
  live,
  onJumpToProse = () => {},
}: {
  view: BoardsView
  live: boolean
  onJumpToProse?: (attemptId: string | null, line: number | null) => void
}) {
  const runGate = useRunGate()
  const { state } = runGate
  const isLive = view.runId === state.runId && live === true && state.status !== 'staged'
  const fresh = view.review.audits.filter((c) => !c.stale)
  const currentAuditSeq = fresh.length ? Math.max(...fresh.map((c) => c.seq)) : null
  const reviseGate = isLive && state.reviseGate
    ? { payload: state.reviseGate, resolveRevise: runGate.resolveRevise, currentAuditSeq, onJumpToProse }
    : undefined

  const renderFallbackPicker = isLive && state.reviseGate && currentAuditSeq === null

  return (
    <>
      <ReviewBoard view={view} live={live} onJumpToProse={onJumpToProse} reviseGate={reviseGate} />
      {isLive && (
        <div data-testid="review-board-live-gates" className="tx-board-gates">
          {renderFallbackPicker && (
            <ReviseGatePicker
              runId={view.runId}
              auditReport={state.reviseGate!.auditReport}
              reviseIssues={state.reviseGate!.reviseIssues}
              againstAttemptId={null}
              resolveRevise={runGate.resolveRevise}
              onJumpToProse={onJumpToProse}
              issues={[]}
            />
          )}
        </div>
      )}
    </>
  )
}
