import { useEffect, type MouseEvent } from 'react'
import { useGateDraft } from '../../hooks/use-gate-draft'
import type { RendererEvents, ReviseIssueDigest } from '../../../../shared/ipc-contract'
import { IconUndo, IconStar, IconCheck, IconRevise } from '../icons'
import { getDefaultSelectedIds, getIssueSignature } from '../../utils/revise-issue-selection'

export type AuditReport = RendererEvents['event:revise-gate-pending']['auditReport']

export interface ReviseGateProps {
  /** The active run id — scopes the draft (issue selection) store. */
  runId: string
  auditReport: AuditReport
  /** P7-3 picker: per-issue digests. Empty/undefined → fall back to read-only summary. */
  reviseIssues?: ReviseIssueDigest[]
  /** When false, accept-draft stays disabled until continuity gate is settled. */
  continuitySettled?: boolean
  /**
   * Whether a continuity gate is actually rendered above. Distinguishes "handle
   * the gate up there" from "the continuity audit hasn't returned yet" when
   * the common audit wins the race. Defaults to true (legacy: gate present).
   */
  continuityGatePending?: boolean
  /** Background 小CA extraction/reconcile status for normal chapters. */
  smallCa?: RendererEvents['event:revise-gate-pending']['smallCa']
  availableActions?: RendererEvents['event:revise-gate-pending']['availableActions']
  onResolve: (action: 'skip' | 'run' | 'revert' | 'revert-best', selectedIssueIds?: string[]) => void
  onOpenComments?: () => void
}

type IssueLevel = 'info' | 'warn' | 'error' | 'default'

interface ParsedIssue {
  level: IssueLevel
  text: string
}

function parseIssue(raw: string): ParsedIssue {
  const m = raw.match(/^\[(info|warn|error)\]\s*/i)
  if (!m) return { level: 'default', text: raw }
  return { level: m[1]!.toLowerCase() as IssueLevel, text: raw.slice(m[0].length) }
}

export function ReviseGate({
  runId,
  auditReport,
  reviseIssues,
  continuitySettled = true,
  continuityGatePending = true,
  smallCa,
  availableActions,
  onResolve,
  onOpenComments,
}: ReviseGateProps) {
  const pickable = reviseIssues ?? []
  const hasPicker = pickable.length > 0
  // Mirror the backend selectReviseIssues policy EXACTLY (D2): default-check
  // block+warn; if none are actionable (info-only audit), default-check ALL —
  // so "do nothing then 运行 Revise" matches today's auto behavior.
  const defaultSelectedIds = getDefaultSelectedIds(pickable)
  const issueSig = getIssueSignature(pickable)
  const { reviseSelection, reviseSelectionSig, hydrated, setReviseSelection } = useGateDraft(runId)
  // Effective selection: the stored picks when they belong to THIS audit round,
  // otherwise the defaults (avoids an empty first render before the effect runs).
  const selected =
    reviseSelectionSig === issueSig ? new Set(reviseSelection) : new Set(defaultSelectedIds)
  // Persist the default into the store when the audit round changes, so later
  // toggles have a stored baseline (and a reopen keeps the user's picks).
  useEffect(() => {
    if (!hydrated) return
    if (reviseSelectionSig !== issueSig) {
      setReviseSelection(defaultSelectedIds, issueSig)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, issueSig, reviseSelectionSig])
  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setReviseSelection(Array.from(next), issueSig)
  }

  const openComments = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onOpenComments) return
    event.preventDefault()
    onOpenComments()
  }

  // revise-loop v2: pass/fail verdict + severity breakdown + trend vs the
  // previous round. `prev` is present from the 2nd gate onward.
  const blockCount = auditReport.severityCounts?.block ?? 0
  const prev = auditReport.prev
  const canRevert = prev !== undefined
  // "回到最优稿": present only when an earlier round outscored the current one.
  const best = auditReport.best
  const canRevertBest = best !== undefined
  const worse =
    prev !== undefined &&
    (blockCount > prev.blockCount || auditReport.overallScore < prev.overallScore)
  const smallCaPending = smallCa?.status === 'pending'

  return (
    <section className="rev-gate" aria-label="Revise decision" data-testid="revise-gate-root">
      <h4 className="rev-title">
        <span
          className={`rev-verdict ${auditReport.passed ? 'rev-verdict-pass' : 'rev-verdict-fail'}`}
        >
          {auditReport.passed ? '✓ 通过 · 无硬伤' : `✗ 未通过 · ${blockCount} 硬伤`}
        </span>
        <span className="rev-score">
          {auditReport.overallScore} 分 · 共 {auditReport.totalIssues} 个 issue
        </span>
      </h4>

      {prev !== undefined && (
        <p className={`rev-trend${worse ? ' rev-trend-worse' : ''}`}>
          {worse ? '本轮改稿后审稿变差：' : '本轮：'}
          {prev.overallScore} → {auditReport.overallScore} 分 · 硬伤 {prev.blockCount} →{' '}
          {blockCount}
        </p>
      )}

      {auditReport.totalIssues > 0 && (
        <a className="rev-comments-link" href="#stage-writing" onClick={openComments}>
          查看 Writer 输出评论
        </a>
      )}
      <ul className="rev-modules">
        {auditReport.moduleResults.map((m) => (
          <li
            key={m.module}
            className={m.passed ? 'rev-mod-ok' : 'rev-mod-fail'}
          >
            <span className="rev-mod-name">{m.module}</span>
            <span className="rev-mod-count">
              {m.passed ? '✓' : `⚠ ${m.issueCount}`}
            </span>
          </li>
        ))}
      </ul>
      {hasPicker ? (
        <ul className="rev-picker">
          {pickable.map((iss) => (
            <li key={iss.id} className={`rev-pick rev-pick-${iss.severity}`}>
              <label className={`c-selectable-item c-selectable-item--issue${selected.has(iss.id) ? ' is-selected' : ''}`}>
                <input
                  type="checkbox"
                  className="c-selectable-checkbox"
                  checked={selected.has(iss.id)}
                  onChange={() => toggle(iss.id)}
                  disabled={!hydrated}
                />
                <span className={`rev-issue-chip rev-chip-${iss.severity}`}>{iss.severity}</span>
                {iss.userAdded ? (
                  <span className="rev-pick-usertag">✎ {iss.dimension}</span>
                ) : (
                  <span className="rev-pick-dim">{iss.dimension}</span>
                )}
                <span className="rev-pick-desc" title={iss.description}>{iss.description}</span>
                {iss.repairLevel === 'replan_required' && (
                  <span className="rev-pick-replan">需重规划</span>
                )}
              </label>
            </li>
          ))}
        </ul>
      ) : (
        auditReport.totalIssues > 0 && (
          <ul className="rev-issues">
            {auditReport.moduleResults
              .flatMap((m) => m.topIssues)
              .slice(0, 5)
              .map((iss, i) => {
                const { level, text } = parseIssue(iss)
                return (
                  <li key={i} className={`rev-issue rev-issue-${level}`}>
                    {level !== 'default' && <span className="rev-issue-chip">{level}</span>}
                    <span>{text}</span>
                  </li>
                )
              })}
          </ul>
        )
      )}
      {/* Compact icon buttons that expand to their full label on hover/focus,
          so four actions fit the narrow gate without crowding. */}
      <div className="rev-actions">
        {(canRevert || canRevertBest) && (
          <div className="rev-actions-left">
            {canRevert && (
              <button
                type="button"
                className={`rev-btn rev-revert${worse ? ' rev-revert-strong' : ''}`}
                onClick={() => onResolve('revert')}
                disabled={!hydrated}
                aria-label="回到上一稿"
              >
                <IconUndo size={15} />
                <span className="rev-btn-label">回到上一稿</span>
              </button>
            )}
            {canRevertBest && (
              <button
                type="button"
                className="rev-btn rev-revert rev-revert-best"
                onClick={() => onResolve('revert-best')}
                disabled={!hydrated}
                aria-label={`回到最优稿 · ${best!.overallScore}分`}
              >
                <IconStar size={15} filled />
                <span className="rev-btn-label">回到最优稿 · {best!.overallScore}分</span>
              </button>
            )}
          </div>
        )}
        {(availableActions === undefined || availableActions.includes('skip')) && <button
          type="button"
          className="rev-btn rev-accept"
          onClick={() => onResolve('skip')}
          disabled={!continuitySettled || smallCaPending || !hydrated}
          aria-label="接受现稿"
        >
          <IconCheck size={15} />
          <span className="rev-btn-label">接受现稿</span>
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
          className="rev-btn rev-run"
          onClick={() => onResolve('run', hasPicker ? Array.from(selected) : undefined)}
          disabled={smallCaPending || (hasPicker && selected.size === 0) || !hydrated}
          aria-label="运行 Revise"
        >
          <IconRevise size={15} />
          <span className="rev-btn-label">运行 Revise</span>
        </button>
      </div>
    </section>
  )
}
