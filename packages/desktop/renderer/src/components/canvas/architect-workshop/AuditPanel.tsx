import { useState } from 'react'
import type { BookBibleDraftWithDiff } from '../../../../../shared/ipc-contract'
import { checkHarness, type FieldDiffStats } from '../../../../../shared/bookbible-diff'
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconEdit,
  IconRetry,
  IconSparkle,
  IconX,
} from '../../icons'

function scoreBucket(score: number): 'red' | 'yellow' | 'green' {
  if (score < 60) return 'red'
  if (score < 80) return 'yellow'
  return 'green'
}

export interface AuditPanelProps {
  draft: BookBibleDraftWithDiff
  running: boolean
  runningLabel: string | null
  onReauditDraft?: (() => void) | undefined
}

export function AuditPanel({ draft, running, runningLabel, onReauditDraft }: AuditPanelProps) {
  const isChild = draft.parentIndex !== undefined
  const diffStats = draft.diffAgainstParent
  const harnessResult = diffStats ? checkHarness(diffStats) : null
  const isUnauditedManualEdit =
    draft.status === 'manual-edit' && draft.auditReport === null
  const revisionRelevance = draft.auditReport?.revisionRelevance

  const [expandedDims, setExpandedDims] = useState<Set<string>>(new Set())
  const toggleDim = (name: string) => {
    setExpandedDims((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  return (
    <aside className="aw-audit-panel">
      {isChild && diffStats && (
        <section className="aw-diff-stats-card" aria-label="相对原稿的修改统计">
          <header className="aw-diff-stats-header">
            <IconEdit size={12} />
            <span>相对原稿 (#{draft.parentIndex}) 的修改</span>
          </header>
          <DiffStatsBody
            stats={diffStats}
            harness={harnessResult}
            showVerdict={isUnauditedManualEdit}
          />
        </section>
      )}
      {draft.auditReport ? (
        <>
          <div
            className={`aw-audit-overall aw-audit-${draft.auditReport.passed ? 'pass' : 'fail'}`}
          >
            <span className="aw-audit-overall-label">
              总分 {draft.auditReport.totalScore}
            </span>
            <span className="aw-audit-overall-verdict">
              {draft.auditReport.passed
                ? <><IconCheck size={12} /> 通过 — 可以开始写作</>
                : (() => {
                    const belowFloor = draft.auditReport.dimensions.find((d) => d.score < 60)
                    return belowFloor
                      ? `${belowFloor.name.split('（')[0]} ${belowFloor.score} < 60 及格线`
                      : `总分 ${draft.auditReport.totalScore} < 80`
                  })()}
            </span>
          </div>
          <p className="aw-audit-summary">
            {draft.auditReport.overallFeedback}
          </p>
          <div className="aw-audit-dims">
            {draft.auditReport.dimensions.map((d) => {
              const expanded = expandedDims.has(d.name)
              return (
                <div
                  key={d.name}
                  className={`aw-dim aw-dim-${scoreBucket(d.score)}`}
                >
                  <button
                    className="aw-dim-header"
                    onClick={() => toggleDim(d.name)}
                    aria-expanded={expanded}
                  >
                    <span className="aw-dim-toggle">
                      {expanded ? <IconChevronDown size={10} /> : <IconChevronRight size={10} />}
                    </span>
                    <span className="aw-dim-name">
                      {(() => {
                        const pi = d.name.indexOf('（')
                        if (pi === -1) return d.name
                        return (
                          <>
                            {d.name.slice(0, pi)}
                            <span className="aw-dim-subtitle">{d.name.slice(pi + 1, -1)}</span>
                          </>
                        )
                      })()}
                    </span>
                    <span className={`aw-dim-score aw-dim-score-${scoreBucket(d.score)}`}>{d.score}</span>
                  </button>
                  {expanded && (
                    <div className="aw-dim-feedback">{d.feedback}</div>
                  )}
                </div>
              )
            })}
          </div>
          {revisionRelevance && (
            <section
              className={
                revisionRelevance.passed
                  ? 'aw-relevance-card aw-relevance-pass'
                  : 'aw-relevance-card aw-relevance-fail'
              }
              aria-label="修订针对性"
            >
              <header className="aw-relevance-header">
                <IconSparkle size={12} />
                <span>修订针对性</span>
              </header>
              <div className="aw-relevance-body">
                <span className="aw-relevance-verdict">
                  {revisionRelevance.passed
                    ? <><IconCheck size={11} /> 切中</>
                    : <><IconX size={11} /> 未对症</>}
                </span>
                <span className="aw-relevance-rationale">
                  — {revisionRelevance.rationale}
                </span>
              </div>
            </section>
          )}
        </>
      ) : (
        <div className="aw-audit-pending">
          {running
            ? <><span className="aw-spinner" aria-hidden /> {runningLabel ?? '审核中...'}</>
            : (
              <>
                <p>⌛ 审核未完成 — 此版本无评分</p>
                {onReauditDraft && (
                  <button
                    className="aw-btn aw-audit-retry-btn"
                    onClick={onReauditDraft}
                    title="对此稿重新运行 Reviewer 审核"
                  >
                    <IconRetry size={13} />
                    重新审核
                  </button>
                )}
              </>
            )}
        </div>
      )}
    </aside>
  )
}

function DiffStatsBody({
  stats,
  harness,
  showVerdict,
}: {
  stats: ReadonlyArray<FieldDiffStats>
  harness: { passed: boolean; reason?: string } | null
  showVerdict: boolean
}) {
  const changed = stats.filter((s) => s.added + s.removed > 0)
  const maxFieldDiff = changed.length > 0
    ? Math.max(...changed.map((s) => s.added + s.removed))
    : 0
  return (
    <div className="aw-diff-stats-body">
      <div className="aw-diff-stats-fields">
        {changed.length === 0 ? (
          <span className="aw-diff-stats-empty">(无字段改动)</span>
        ) : (
          changed.map((s) => (
            <span key={s.field} className="aw-diff-stats-field-chip">
              {s.field}{' '}
              <span className="aw-diff-stats-added">+{s.added}</span>
              {' / '}
              <span className="aw-diff-stats-removed">-{s.removed}</span>
            </span>
          ))
        )}
      </div>
      {showVerdict && harness && (
        <div
          className={
            harness.passed
              ? 'aw-diff-stats-verdict-pass'
              : 'aw-diff-stats-verdict-fail'
          }
        >
          {harness.passed
            ? `✓ 单字段最大改动 ${maxFieldDiff} ≥ 50 — 可申请重审`
            : `⚠ ${harness.reason ?? 'harness check pending'}`}
        </div>
      )}
    </div>
  )
}
