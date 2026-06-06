import { useState } from 'react'
import {
  IconCheck,
  IconX,
  IconAlertTriangle,
  IconRetry,
  IconShield
} from '../icons'

export interface ContinuityAuditGateProps {
  runId: string
  chapter: number
  phase: string
  pending: unknown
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

export function ContinuityAuditGate({ runId, pending }: ContinuityAuditGateProps) {
  const [skipReason, setSkipReason] = useState('')
  const [showSkipInput, setShowSkipInput] = useState(false)
  const [noteInputs, setNoteInputs] = useState<Record<string, string>>({})

  const isFailure = pending && typeof pending === 'object' && 'failureClass' in pending

  const resolve = async (
    action: 'accept-issue' | 'accept-all-warn' | 'skip-once' | 'retry' | 'approve',
    options?: { issueId?: string; note?: string; reason?: string },
  ) => {
    try {
      await window.muses.continuityAudit.resolveGate({
        runId,
        action,
        ...options
      })
    } catch (e) {
      console.error('Failed to resolve continuity gate:', e)
    }
  }

  if (isFailure) {
    const p = pending as {
      failureClass: string
      reason?: string
      chapterRange?: { from: number; to: number }
    }
    const fromChapter = p.chapterRange?.from ?? 1
    const lastAudited = fromChapter > 1 ? `第 ${fromChapter - 1} 章` : '无（首次审计）'

    return (
      <section className="cag-gate" aria-label="Continuity Audit Gate Failure">
        <div className="cag-header">
          <h4 className="cag-title">连续性审计门</h4>
          <span className="cag-status-badge cag-status-failed" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <IconX size={12} aria-hidden="true" />
            运行异常
          </span>
          <span className="cag-cache-note">上次审计：{lastAudited}</span>
        </div>

        <div className="cag-failure-box">
          <strong>连续性审计运行失败 ({p.failureClass})</strong>
          {p.reason && <p>{p.reason}</p>}
        </div>

        {showSkipInput && (
          <div className="cag-skip-reason-input">
            <label htmlFor="cag-skip-reason">跳过原因 (必填):</label>
            <input
              id="cag-skip-reason"
              type="text"
              value={skipReason}
              onChange={(e) => setSkipReason(e.target.value)}
              placeholder="请输入跳过此安全门的原因..."
            />
          </div>
        )}

        <div className="cag-actions">
          <button
            type="button"
            className="rev-btn rev-revert"
            onClick={() => {
              if (showSkipInput && skipReason.trim()) {
                void resolve('skip-once', { reason: skipReason.trim() })
              } else {
                setShowSkipInput(true)
              }
            }}
            disabled={showSkipInput && !skipReason.trim()}
          >
            <IconX size={14} />
            <span className="rev-btn-label">
              {showSkipInput ? '确认跳过本次审计' : '接受风险·本次跳过'}
            </span>
          </button>

          <button
            type="button"
            className="rev-btn rev-run"
            onClick={() => void resolve('retry')}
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

  const totalBlocking = blocks.length + warns.length
  const acceptedIds = new Set(acceptances.map((a) => a.issueId))
  const acceptedBlockingCount = blocks.filter((i) => acceptedIds.has(i.id)).length + warns.filter((i) => acceptedIds.has(i.id)).length
  const settled = acceptedBlockingCount === totalBlocking

  const handleAcceptIssue = (issueId: string) => {
    const note = noteInputs[issueId]?.trim()
    const options: { issueId: string; note?: string } = { issueId }
    if (note) {
      options.note = note
    }
    void resolve('accept-issue', options)
  }

  const handleNoteChange = (issueId: string, value: string) => {
    setNoteInputs((prev) => ({ ...prev, [issueId]: value }))
  }

  return (
    <section className="cag-gate" aria-label="Continuity Audit Gate">
      <div className="cag-header">
        <h4 className="cag-title">连续性审计门</h4>
        <span
          className={`cag-status-badge ${settled ? 'cag-status-pass' : 'cag-status-blocked'}`}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
        >
          {settled ? (
            <>
              <IconCheck size={12} aria-hidden="true" />
              通过 · 风险已确认
            </>
          ) : (
            <>
              <IconX size={12} aria-hidden="true" />
              未通过 · 剩 {totalBlocking - acceptedBlockingCount} 风险未确认
            </>
          )}
        </span>
        <span className="cag-cache-note">上次审计：{lastAudited}</span>
      </div>

      <div className="cag-groups">
        {blocks.length > 0 && (
          <div className="cag-group">
            <div className="cag-group-head">
              <span className="cag-group-title block">
                <IconAlertTriangle size={12} />
                硬性冲突 (Block)
              </span>
              <span className="cag-cache-note">{blocks.filter((i) => acceptedIds.has(i.id)).length} / {blocks.length} 接受</span>
            </div>
            {blocks.map((issue) => {
              const accepted = acceptedIds.has(issue.id)
              return (
                <div key={issue.id} className={`cag-issue-card ${accepted ? 'accepted' : ''}`}>
                  <div className="cag-issue-header">
                    <div className="cag-issue-meta">
                      <span className="cag-issue-kind">{issue.kind}</span>
                      <span className="cag-issue-title">{issue.title}</span>
                    </div>
                    {!accepted && (
                      <button
                        type="button"
                        className="rev-btn rev-accept"
                        onClick={() => handleAcceptIssue(issue.id)}
                        style={{ padding: '4px 8px', fontSize: '11px' }}
                      >
                        <IconCheck size={12} />
                        <span className="rev-btn-label">继续（记录此风险）</span>
                      </button>
                    )}
                  </div>
                  <p className="cag-issue-desc">{issue.description}</p>
                  {issue.evidence && issue.evidence.length > 0 && (
                    <div className="cag-issue-evidence-list">
                      {issue.evidence.map((ev, idx) => (
                        <div key={idx} className="cag-issue-evidence">
                          <strong>{ev.source === 'chapter' ? `第 ${ev.chapter} 章` : ev.source}</strong>: {ev.quote ? <span className="cag-evidence-quote">“{ev.quote}”</span> : '提及'}
                        </div>
                      ))}
                    </div>
                  )}
                  {!accepted && (
                    <div className="cag-issue-note-input">
                      <input
                        type="text"
                        placeholder="添加批注/裁决说明 (可选)..."
                        value={noteInputs[issue.id] ?? ''}
                        onChange={(e) => handleNoteChange(issue.id, e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {warns.length > 0 && (
          <div className="cag-group">
            <div className="cag-group-head">
              <span className="cag-group-title warn">
                <IconAlertTriangle size={12} />
                潜在风险 (Warn)
              </span>
              {!warns.every((i) => acceptedIds.has(i.id)) && (
                <button
                  type="button"
                  className="rev-btn rev-accept"
                  onClick={() => void resolve('accept-all-warn')}
                  style={{ padding: '4px 8px', fontSize: '11px' }}
                >
                  <IconCheck size={12} />
                  <span className="rev-btn-label">全部接受</span>
                </button>
              )}
            </div>
            {warns.map((issue) => {
              const accepted = acceptedIds.has(issue.id)
              return (
                <div key={issue.id} className={`cag-issue-card ${accepted ? 'accepted' : ''}`}>
                  <div className="cag-issue-header">
                    <div className="cag-issue-meta">
                      <span className="cag-issue-kind">{issue.kind}</span>
                      <span className="cag-issue-title">{issue.title}</span>
                    </div>
                    {!accepted && (
                      <button
                        type="button"
                        className="rev-btn rev-accept"
                        onClick={() => handleAcceptIssue(issue.id)}
                        style={{ padding: '4px 8px', fontSize: '11px' }}
                      >
                        <IconCheck size={12} />
                        <span className="rev-btn-label">继续（记录此风险）</span>
                      </button>
                    )}
                  </div>
                  <p className="cag-issue-desc">{issue.description}</p>
                  {issue.evidence && issue.evidence.length > 0 && (
                    <div className="cag-issue-evidence-list">
                      {issue.evidence.map((ev, idx) => (
                        <div key={idx} className="cag-issue-evidence">
                          <strong>{ev.source === 'chapter' ? `第 ${ev.chapter} 章` : ev.source}</strong>: {ev.quote ? <span className="cag-evidence-quote">“{ev.quote}”</span> : '提及'}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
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
                        <strong>{ev.source === 'chapter' ? `第 ${ev.chapter} 章` : ev.source}</strong>: {ev.quote ? <span className="cag-evidence-quote">“{ev.quote}”</span> : '提及'}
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
        <button
          type="button"
          className="rev-btn rev-run"
          onClick={() => void resolve('approve')}
          disabled={!settled}
        >
          <IconCheck size={15} />
          <span className="rev-btn-label">继续</span>
        </button>
      </div>
    </section>
  )
}
