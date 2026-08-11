import { useEffect, useRef } from 'react'
import { continuityIssueRevisableInChapter } from '@muses/writing-contracts'
import type { PipelineLengthValidationSnapshot } from '@muses/writing-core'
import { ensureContinuitySurface, useGateDraft } from '../../hooks/use-gate-draft'
import { continuitySurfaceSig } from './continuity-surface-sig'
import {
  IconCheck,
  IconX,
  IconAlertTriangle,
  IconRetry,
  IconShield,
  IconHistory
} from '../icons'

export interface ContinuityAuditGateProps {
  runId: string
  chapter: number
  phase: string
  pending: unknown
  delegatedContinuityIssueIds?: string[]
  lengthValidation?: PipelineLengthValidationSnapshot
}

interface ContinuityIssue {
  id: string
  severity: 'block' | 'warn' | 'info'
  kind: string
  title: string
  description: string
  evidence: Array<{
    chapter: number
    quote?: string
    source: string
  }>
  suggestedAction: string
}

interface ContinuityAcceptance {
  issueId: string
  decision: 'accepted' | 'resolved'
  userNote?: string
  acceptedAtChapter: number
  createdAt: string
}

type ResolveAction =
  | 'accept-issue'
  | 'revoke-issue'
  | 'accept-all-warn'
  | 'skip-once'
  | 'retry'
  | 'approve'
  | 'delegate-to-reviser'
  | 'revoke-delegation'

export function ContinuityAuditGate({
  runId,
  chapter,
  pending,
  delegatedContinuityIssueIds,
  lengthValidation,
}: ContinuityAuditGateProps) {
  const surfaceSig = continuitySurfaceSig(pending)
  const draft = useGateDraft(runId)
  useEffect(() => {
    if (!draft.hydrated) return
    ensureContinuitySurface(runId, surfaceSig)
  }, [draft.hydrated, runId, surfaceSig])
  // Effective values: only trust the stored draft when it belongs to THIS
  // surface (the ensure effect hasn't run yet on first render after a change).
  const sigMatches = draft.continuitySig === surfaceSig
  const skipReason = sigMatches ? draft.continuitySkipReason : ''
  const showSkipInput = sigMatches ? draft.continuityShowSkipInput : false
  const noteInputs = sigMatches ? draft.continuityNoteInputs : {}
  const setSkipReason = draft.setContinuitySkipReason
  const setShowSkipInput = draft.setContinuityShowSkipInput
  const handleNoteChange = (issueId: string, value: string) => {
    draft.setContinuityNote(issueId, value)
  }
  const hydrationPending = !draft.hydrated
  const lengthFail = lengthValidation?.coverage === 'AVAILABLE' && !lengthValidation.valid

  const isFailure = pending && typeof pending === 'object' && 'failureClass' in pending

  // Per-issue acceptance IS the decision — a trailing 继续 button was a
  // redundant second confirmation (boss feedback 2026-06-10). Once every
  // blocking issue is accepted, the gate releases itself.
  const reviewShape = !isFailure
    ? (pending as { issues?: ContinuityIssue[]; acceptances?: ContinuityAcceptance[] } | null)
    : null
  const allIssues = reviewShape?.issues ?? []
  const acceptedIdSet = new Set((reviewShape?.acceptances ?? []).map((a) => a.issueId))
  const blockingAll = allIssues.filter((i) => i.severity !== 'info')
  const allBlockingAccepted =
    blockingAll.length > 0 && blockingAll.every((i) => acceptedIdSet.has(i.id))
  const autoApprovedRef = useRef(false)

  const resolve = async (
    action: ResolveAction,
    options?: { issueId?: string; note?: string; reason?: string },
  ) => {
    try {
      await window.muses.continuityAudit.resolveGate({
        runId,
        chapter,
        action,
        ...options
      })
    } catch (e) {
      console.error('Failed to resolve continuity gate:', e)
    }
  }

  useEffect(() => {
    if (isFailure || hydrationPending || lengthFail || !allBlockingAccepted) return
    if (autoApprovedRef.current) return
    autoApprovedRef.current = true
    void resolve('approve')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFailure, hydrationPending, lengthFail, allBlockingAccepted])

  if (isFailure) {
    const p = pending as {
      failureClass: string
      reason?: string
      chapterRange?: { from: number; to: number }
    }
    const fromChapter = p.chapterRange?.from ?? 1
    const lastAudited = fromChapter > 1 ? `第 ${fromChapter - 1} 章` : '无（首次审计）'

    return (
      <section className="cag-gate" aria-label="Continuity Audit Gate Failure" data-testid="continuity-gate-root">
        <div className="cag-header">
          <h4 className="cag-title">连续性审计门</h4>
          <span className="cag-status-badge cag-status-failed">
            <IconX size={12} aria-hidden="true" />
            运行异常
          </span>
          <span className="cag-cache-note">上次审计：{lastAudited}</span>
        </div>

        <div className="cag-failure-box">
          <strong>连续性审计运行失败 ({p.failureClass})</strong>
          {p.reason && <p>{p.reason}</p>}
        </div>

        {lengthFail && (
          <div className="cag-failure-box" role="alert">
            <strong>LENGTH_FAIL</strong>
            <p>当前 {lengthValidation.actualCount} · 最低 {lengthValidation.contract.minAcceptable} · {lengthValidation.contract.countingPolicyVersion}</p>
          </div>
        )}

        {!lengthFail && showSkipInput && (
          <div className="cag-skip-reason-input">
            <label htmlFor="cag-skip-reason">跳过原因 (必填):</label>
            <input
              id="cag-skip-reason"
              type="text"
              value={skipReason}
              onChange={(e) => setSkipReason(e.target.value)}
              placeholder="请输入跳过此安全门的原因..."
              disabled={hydrationPending}
            />
          </div>
        )}

        <div className="cag-actions">
          {!lengthFail && <button
            type="button"
            className="rev-btn rev-revert"
            onClick={() => {
              if (showSkipInput && skipReason.trim()) {
                void resolve('skip-once', { reason: skipReason.trim() })
              } else {
                setShowSkipInput(true)
              }
            }}
            disabled={hydrationPending || (showSkipInput && !skipReason.trim())}
          >
            <IconX size={14} />
            <span className="rev-btn-label">
              {showSkipInput ? '确认跳过本次审计' : '接受风险·本次跳过'}
            </span>
          </button>}

          <button
            type="button"
            className="rev-btn rev-run"
            onClick={() => void resolve('retry')}
            disabled={hydrationPending}
          >
            <IconRetry size={14} />
            <span className="rev-btn-label">重试审计</span>
          </button>
        </div>
      </section>
    )
  }

  const review = pending as {
    issues?: ContinuityIssue[]
    acceptances?: ContinuityAcceptance[]
    chapterRange?: { from: number; to: number }
  } | null

  const issues = review?.issues ?? []
  const acceptances = review?.acceptances ?? []
  const fromChapter = review?.chapterRange?.from ?? 1
  const lastAudited = fromChapter > 1 ? `第 ${fromChapter - 1} 章` : '无（首次审计）'

  const blocks = issues.filter((i) => i.severity === 'block')
  const warns = issues.filter((i) => i.severity === 'warn')
  const infos = issues.filter((i) => i.severity === 'info')

  const delegatedIds = new Set(delegatedContinuityIssueIds ?? [])
  const acceptedIds = new Set(acceptances.map((a) => a.issueId))
  const blockingIssues = [...blocks, ...warns]
  const totalBlocking = blockingIssues.length
  const acceptedBlockingCount = blockingIssues.filter((i) => acceptedIds.has(i.id)).length
  const remainingToAccept = blockingIssues.filter(
    (i) => !acceptedIds.has(i.id) && !delegatedIds.has(i.id),
  ).length
  const settled = acceptedBlockingCount === totalBlocking
  // Every undecided blocking issue has been handed to the reviser: nothing left
  // to accept here, but not fully accepted either. The gate's own 继续 is dead
  // in this state — the forward path is the revise gate's 运行 Revise below.
  const handedToReviser = !settled && remainingToAccept === 0

  const handleAcceptIssue = (issueId: string) => {
    const note = noteInputs[issueId]?.trim()
    const options: { issueId: string; note?: string } = { issueId }
    if (note) {
      options.note = note
    }
    void resolve('accept-issue', options)
  }

  const renderAcceptableIssue = (issue: ContinuityIssue) => {
    const accepted = acceptedIds.has(issue.id)
    const delegated = delegatedIds.has(issue.id)
    // Mirrors the backend guard: evidence anchored entirely upstream
    // (truth/summary/earlier chapters) cannot be fixed by revising this
    // chapter — delegating just burns revise rounds (遗老 incident).
    const revisable = continuityIssueRevisableInChapter(issue, chapter)
    return (
      <div
        key={issue.id}
        className={`cag-issue-card ${accepted ? 'accepted' : ''} ${delegated ? 'cag-issue-delegated' : ''}`}
      >
        <div className="cag-issue-header">
          <div className="cag-issue-meta">
            <span className="cag-issue-kind">{issue.kind}</span>
            <span className="cag-issue-title">{issue.title}</span>
          </div>
        </div>
        <p className="cag-issue-desc">{issue.description}</p>
        {issue.evidence && issue.evidence.length > 0 && (
          <div className="cag-issue-evidence-list">
            {issue.evidence.map((ev, idx) => (
              <div key={idx} className="cag-issue-evidence">
                <strong>{ev.source === 'chapter' ? `第 ${ev.chapter} 章` : ev.source}</strong>: {ev.quote ? <span className="cag-evidence-quote">"{ev.quote}"</span> : '提及'}
              </div>
            ))}
          </div>
        )}
        {delegated && (
          <div className="cag-issue-decide">
            <span className="cag-issue-delegated-label">✎ 已交给 reviser</span>
            <button
              type="button"
              className="rev-btn rev-revert cag-issue-accept"
              onClick={() => void resolve('revoke-delegation', { issueId: issue.id })}
              disabled={hydrationPending}
            >
              <IconHistory size={12} />
              <span className="rev-btn-label">撤回</span>
            </button>
          </div>
        )}
        {!delegated && !accepted && (
          <div className="cag-issue-decide">
            <input
              className="cag-issue-note"
              type="text"
              placeholder="添加批注/裁决说明 (可选)..."
              value={noteInputs[issue.id] ?? ''}
              onChange={(e) => handleNoteChange(issue.id, e.target.value)}
              disabled={hydrationPending}
            />
            <button
              type="button"
              className="rev-btn rev-accept cag-issue-accept"
              onClick={() => handleAcceptIssue(issue.id)}
              disabled={hydrationPending}
            >
              <IconCheck size={12} />
              <span className="rev-btn-label">接受风险</span>
            </button>
            <button
              type="button"
              className="rev-btn rev-run cag-issue-delegate"
              onClick={() => void resolve('delegate-to-reviser', { issueId: issue.id })}
              disabled={hydrationPending || !revisable}
              title={revisable
                ? undefined
                : '证据全部来自上游（truth/摘要/更早章节），改本章稿子消不掉——请「接受风险」附批注，或修正上游数据后重审'}
            >
              <span className="rev-btn-label">{revisable ? '交给 reviser 改' : '本章改不动'}</span>
            </button>
          </div>
        )}
        {!delegated && accepted && (
          <div className="cag-issue-decide">
            <span className="cag-issue-accepted-label">已接受 · 记录在案</span>
            <button
              type="button"
              className="rev-btn rev-revert cag-issue-accept"
              onClick={() => resolve('revoke-issue', { issueId: issue.id })}
              disabled={hydrationPending}
            >
              <IconHistory size={12} />
              <span className="rev-btn-label">撤销</span>
            </button>
          </div>
        )}
      </div>
    )
  }

  // Only reached in the blocked branch (!settled && !handedToReviser), where
  // remainingToAccept is always ≥ 1; the all-delegated case is handedToReviser.
  const blockedStatusLabel = `未通过 · 剩 ${remainingToAccept} 风险未确认`

  return (
    <section className="cag-gate" aria-label="Continuity Audit Gate" data-testid="continuity-gate-root">
      <div className="cag-header">
        <h4 className="cag-title">连续性审计门</h4>
        <span
          className={`cag-status-badge ${
            settled
              ? 'cag-status-pass'
              : handedToReviser
                ? 'cag-status-delegated'
                : 'cag-status-blocked'
          }`}
        >
          {settled ? (
            <>
              <IconCheck size={12} aria-hidden="true" />
              通过 · 风险已确认
            </>
          ) : handedToReviser ? (
            <>
              <IconRetry size={12} aria-hidden="true" />
              已交给 reviser
            </>
          ) : (
            <>
              <IconX size={12} aria-hidden="true" />
              {blockedStatusLabel}
            </>
          )}
        </span>
        <span className="cag-cache-note">上次审计：{lastAudited}</span>
      </div>

      <div className="cag-groups">
        {lengthFail && (
          <div className="cag-failure-box" role="alert">
            <strong>LENGTH_FAIL</strong>
            <p>当前 {lengthValidation.actualCount} · 最低 {lengthValidation.contract.minAcceptable} · {lengthValidation.contract.countingPolicyVersion}</p>
          </div>
        )}
        {blocks.length > 0 && (
          <div className="cag-group">
            <div className="cag-group-head">
              <span className="cag-group-title block">
                <IconAlertTriangle size={12} />
                硬性冲突 (Block)
              </span>
              <span className="cag-cache-note">{blocks.filter((i) => acceptedIds.has(i.id)).length} / {blocks.length} 接受</span>
            </div>
            {blocks.map(renderAcceptableIssue)}
          </div>
        )}

        {warns.length > 0 && (
          <div className="cag-group">
            <div className="cag-group-head">
              <span className="cag-group-title warn">
                <IconAlertTriangle size={12} />
                潜在风险 (Warn)
              </span>
              {warns.some((i) => !acceptedIds.has(i.id) && !delegatedIds.has(i.id)) && (
                <button
                  type="button"
                  className="rev-btn rev-accept"
                  onClick={() => void resolve('accept-all-warn')}
                  disabled={hydrationPending}
                >
                  <IconCheck size={12} />
                  <span className="rev-btn-label">全部接受</span>
                </button>
              )}
            </div>
            {warns.map(renderAcceptableIssue)}
          </div>
        )}

        {infos.length > 0 && (
          <div className="cag-group">
            <div className="cag-group-head">
              <span className="cag-group-title info">
                <IconShield size={12} />
                建议提示 (Info)
              </span>
            </div>
            {infos.map((issue) => (
              <div key={issue.id} className="cag-issue-card">
                <div className="cag-issue-header">
                  <div className="cag-issue-meta">
                    <span className="cag-issue-kind">{issue.kind}</span>
                    <span className="cag-issue-title">{issue.title}</span>
                  </div>
                </div>
                <p className="cag-issue-desc">{issue.description}</p>
                {issue.evidence && issue.evidence.length > 0 && (
                  <div className="cag-issue-evidence-list">
                    {issue.evidence.map((ev, idx) => (
                      <div key={idx} className="cag-issue-evidence">
                        <strong>{ev.source === 'chapter' ? `第 ${ev.chapter} 章` : ev.source}</strong>: {ev.quote ? <span className="cag-evidence-quote">"{ev.quote}"</span> : '提及'}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="cag-actions">
        {handedToReviser ? (
          <p className="cag-reviser-hint">已交给 reviser，在下方运行 Revise 修订</p>
        ) : settled && !lengthFail ? (
          <p className="cag-reviser-hint">风险已逐条确认，闸门自动放行</p>
        ) : lengthFail ? (
          <p className="cag-reviser-hint">LENGTH_FAIL 需先通过 Revise 或回退修复，不可放行</p>
        ) : (
          <p className="cag-reviser-hint">逐条处理上方风险后闸门自动放行</p>
        )}
      </div>
    </section>
  )
}
