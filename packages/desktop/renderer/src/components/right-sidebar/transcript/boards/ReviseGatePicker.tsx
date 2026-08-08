import { useEffect } from 'react'
import type { RendererEvents, ReviseIssueDigest } from '../../../../../../shared/ipc-contract'
import type { AuditIssue } from '@muses/writing-contracts'
import { useGateDraft } from '../../../../hooks/use-gate-draft'
import { IconUndo, IconStar, IconCheck, IconRevise } from '../../../icons'
import { getDefaultSelectedIds, getIssueSignature } from '../../../../utils/revise-issue-selection'

export type AuditReport = RendererEvents['event:revise-gate-pending']['auditReport']

export interface ReviseGatePayload {
  payload: {
    auditReport: AuditReport
    reviseIssues?: ReviseIssueDigest[] | undefined
    continuitySettled?: boolean | undefined
    smallCa?: RendererEvents['event:revise-gate-pending']['smallCa'] | undefined
    availableActions?: RendererEvents['event:revise-gate-pending']['availableActions'] | undefined
    lengthValidation?: RendererEvents['event:revise-gate-pending']['lengthValidation'] | undefined
  }
  resolveRevise: (action: 'skip' | 'run' | 'revert' | 'revert-best', selectedIssueIds?: string[]) => void
  currentAuditSeq: number | null
  onJumpToProse: (attemptId: string | null, line: number | null) => void
  continuityGatePending?: boolean
}

export interface ReviseGatePickerProps {
  runId: string
  auditReport: AuditReport
  reviseIssues?: ReviseIssueDigest[] | undefined
  againstAttemptId: string | null
  resolveRevise: (action: 'skip' | 'run' | 'revert' | 'revert-best', selectedIssueIds?: string[]) => void
  onJumpToProse: (attemptId: string | null, line: number | null) => void
  issues?: AuditIssue[] | undefined
  continuitySettled?: boolean | undefined
  smallCa?: RendererEvents['event:revise-gate-pending']['smallCa'] | undefined
  availableActions?: RendererEvents['event:revise-gate-pending']['availableActions'] | undefined
  lengthValidation?: RendererEvents['event:revise-gate-pending']['lengthValidation'] | undefined
  continuityGatePending?: boolean | undefined
}

export function ReviseGatePicker({
  runId,
  auditReport,
  reviseIssues = [],
  againstAttemptId,
  resolveRevise,
  onJumpToProse,
  issues = [],
  continuitySettled = true,
  smallCa,
  availableActions,
  lengthValidation,
  continuityGatePending = true,
}: ReviseGatePickerProps) {
  const pickable = reviseIssues ?? []
  const hasPicker = pickable.length > 0

  const defaultSelectedIds = getDefaultSelectedIds(pickable)
  const issueSig = getIssueSignature(pickable)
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
    if (!hydrated) return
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

  const smallCaPending = smallCa?.status === 'pending'

  return (
    <div className="tx-audit-report c-selectable-item--cinema-parent vdk-verdict" data-testid="revise-picker-root" data-vdk-anchor="critic">
      <div className="tx-audit-picker-head">
        <span className={`rev-verdict ${auditReport.passed ? 'rev-verdict-pass' : 'rev-verdict-fail'} tx-audit-picker-verdict`}>
          {auditReport.passed ? '✓ 通过 · 无硬伤' : `✗ 未通过 · ${blockCount} 硬伤`}
        </span>
        <span className="tx-audit-picker-score">
          {auditReport.totalIssues}个问题
        </span>
      </div>

      {/* v2d: only the WORSE warning keeps a text line; the neutral trend
          moves into the LED dock (mock: 90 → 96 under the denominator). */}
      {prev !== undefined && worse && (
        <p className="rev-trend rev-trend-worse tx-audit-picker-trend">
          本轮改稿后审稿变差：
          {prev.overallScore} → {auditReport.overallScore}分 · 硬伤 {prev.blockCount} → {blockCount}
        </p>
      )}

      {lengthValidation?.coverage === 'AVAILABLE' && !lengthValidation.valid && (
        <p className="rev-continuity-hint is-action" role="alert">
          LENGTH_FAIL · 当前 {lengthValidation.actualCount} · 最低 {lengthValidation.contract.minAcceptable}
          {' · '}{lengthValidation.contract.countingPolicyVersion}
        </p>
      )}

      {/* TBO Ship5 T2 (boss 拍板): LED score column — pixel-font figure on an
          LCD face; trend arrow vs prev; worse badge. Semantic badges stay in
          the paper font (LCD is for instrument data only). */}
      <div className="vdk-verdict-body">
        <div className={`vdk-score${worse ? ' is-worse' : ''}`}>
          <span className="vdk-score-num">
            {auditReport.overallScore}
            {prev !== undefined && auditReport.overallScore !== prev.overallScore && (
              <span className="vdk-score-arrow" aria-hidden="true">
                {auditReport.overallScore < prev.overallScore ? '↓' : '↑'}
              </span>
            )}
          </span>
          <span className="vdk-score-den">100</span>
          {prev !== undefined && (
            <span className="vdk-score-hist">{prev.overallScore} → {auditReport.overallScore}</span>
          )}
          {worse && <span className="vdk-score-worse">worse</span>}
        </div>
        <div className="vdk-verdict-main">
      {hasPicker ? (
        <ul className="rev-picker tx-review-issues tx-audit-picker-list">
          {pickable.map((iss) => {
            const anchor = getAnchor(iss.id)
            return (
              <li
                key={iss.id}
                className={`c-selectable-item ${selected.has(iss.id) ? 'is-selected' : ''} tx-audit-picker-item`}
                onClick={() => {
                  if (hydrated) toggle(iss.id)
                }}
              >
                <input
                  type="checkbox"
                  className="c-selectable-checkbox"
                  checked={selected.has(iss.id)}
                  onChange={() => toggle(iss.id)}
                  onClick={(e) => e.stopPropagation()}
                  disabled={!hydrated}
                />
                {/* E29 (boss): the two-deck body rides INSIDE the sanctioned
                    c-selectable atom — deck 1 gem + description, deck 2 the
                    mono ledger line (severity word · L · 跳正文). */}
                <div className="vdk-iss-body">
                  <div className="vdk-iss-top">
                    <span className={`vdk-gem vdk-gem-${iss.severity}`} aria-hidden="true" />
                    <span className="tx-review-issue-desc tx-audit-picker-desc" title={iss.description}>
                      {iss.description}
                    </span>
                  </div>
                  <div className="vdk-iss-meta">
                    <span className={`vdk-sev vdk-sev-${iss.severity}`}>{iss.severity}</span>
                    {anchor?.line !== undefined && (
                      <span className="vdk-hist-l">L{anchor.line}</span>
                    )}
                    {anchor?.line !== undefined && (
                      <button
                        type="button"
                        className="tx-jump-prose vdk-iss-jump"
                        onClick={(e) => {
                          e.stopPropagation()
                          onJumpToProse(againstAttemptId, anchor.line ?? null)
                        }}
                      >
                        跳正文
                      </button>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        auditReport.totalIssues > 0 && (
          <ul className="rev-issues tx-review-issues tx-audit-picker-list">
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
        </div>
      </div>

      <div className="tx-audit-picker-actions">
        {(canRevert || canRevertBest) && (
          <div className="tx-audit-picker-actions-left">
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
        {(availableActions === undefined || availableActions.includes('skip')) && <button
          type="button"
          className="rev-btn rev-accept tx-audit-picker-btn-accept"
          onClick={() => resolveRevise('skip')}
          disabled={!continuitySettled || smallCaPending || !hydrated}
        >
          <IconCheck size={14} />
          <span className="rev-btn-label tx-audit-picker-btn-label">接受现稿</span>
        </button>}
        {!continuitySettled && (
          <p className={`rev-continuity-hint ${continuityGatePending ? 'is-action' : 'is-waiting'}`}>
            {continuityGatePending ? '请先处理上方连贯性' : '等待连续性审计返回…'}
          </p>
        )}
        {smallCaPending && (
          <p className="rev-continuity-hint is-waiting">
            等待小CA完成…
          </p>
        )}
        <button
          type="button"
          className="rev-btn rev-run tx-audit-picker-btn-run"
          onClick={() => resolveRevise('run', hasPicker ? Array.from(selected) : undefined)}
          disabled={smallCaPending || (hasPicker && selected.size === 0) || !hydrated}
        >
          <IconRevise size={14} />
          <span className="rev-btn-label tx-audit-picker-btn-label">
            运行 Revise{hasPicker && selected.size > 0 ? ` · ${selected.size} 项` : ''}
          </span>
        </button>
      </div>
    </div>
  )
}
