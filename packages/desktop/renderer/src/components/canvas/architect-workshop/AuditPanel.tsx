import { useMemo, useState } from 'react'
import type {
  BookBibleDraftWithDiff,
  MarkerIssue,
} from '../../../../../shared/ipc-contract'
import { checkHarness, type FieldDiffStats } from '../../../../../shared/bookbible-diff'
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconEdit,
  IconRetry,
  IconSparkle,
  IconWand,
  IconX,
} from '../../icons'
import { MarkerIssueCard } from './MarkerIssueCard'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import { isLocked as computeIsLocked } from './marker-revision-reducer'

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
  /** Required for AI batch revise IPC. */
  bookId?: string
}

export function AuditPanel({ draft, running, runningLabel, onReauditDraft, bookId }: AuditPanelProps) {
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

  const markerCtx = useOptionalMarkerRevision()
  const markerState = markerCtx?.state
  const markerDispatch = markerCtx?.dispatch

  const issuesByDim = useMemo(() => {
    const map: Record<string, MarkerIssue[]> = {}
    if (markerState?.mode !== 'loaded') return map
    for (const issue of markerState.markerResult.issues) {
      const key = issue.dimension
      if (!map[key]) map[key] = []
      map[key].push(issue)
    }
    return map
  }, [markerState])

  const issueStates = markerState?.mode === 'loaded' ? markerState.issueStates : {}
  const checkedIds = markerState?.mode === 'loaded' ? markerState.checked.ids : []
  const checkedSet = useMemo(() => new Set(checkedIds), [checkedIds])
  const batch = markerState?.mode === 'loaded' ? markerState.batch : null
  const isLocked = markerState ? computeIsLocked(markerState) : false
  const checkedCount = checkedIds.length

  const handleToggleChecked = (issueId: string) => {
    if (!markerDispatch) return
    markerDispatch({ type: 'TOGGLE_CHECKED', issueId })
  }
  const handleSelect = (issueId: string) => {
    if (!markerDispatch) return
    markerDispatch({ type: 'SCROLL_TO_ISSUE', issueId })
  }
  const handleStartBatch = async () => {
    if (!markerDispatch || markerState?.mode !== 'loaded') return
    if (checkedIds.length === 0) return
    if (!bookId) return
    const issues = markerState.markerResult.issues.filter((i) => checkedSet.has(i.id))
    const sections = Array.from(new Set(issues.map((i) => i.section)))
    try {
      const r = await window.muses?.pipeline.startBookBibleBatchRevision({
        bookId,
        draftIndex: markerState.draftIndex,
        baseRevision: markerState.revision,
        issueIds: [...checkedIds],
      })
      if (r) {
        markerDispatch({
          type: 'START_BATCH',
          batchId: r.batchId,
          issueIds: checkedIds,
          sections,
        })
      }
    } catch (e) {
      console.warn('startBookBibleBatchRevision failed:', e instanceof Error ? e.message : String(e))
    }
  }
  const handleAbortBatch = async () => {
    if (!markerDispatch || !batch) return
    if (bookId) {
      void window.muses?.pipeline.stopBookBibleRevisionStream({
        bookId,
        batchId: batch.batchId,
      })
    }
    markerDispatch({ type: 'BATCH_ABORT', batchId: batch.batchId })
  }

  return (
    <aside className="aw-audit-panel">
      <div className="aw-audit-body">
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
              const dimIssues = issuesByDim[d.name] ?? []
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
                    {dimIssues.length > 0 && (
                      <span className="aw-dim-issue-count" aria-label={`${dimIssues.length} 条建议`}>
                        {dimIssues.length}
                      </span>
                    )}
                    <span className={`aw-dim-score aw-dim-score-${scoreBucket(d.score)}`}>{d.score}</span>
                  </button>
                  {expanded && (
                    <div className="aw-dim-feedback">{d.feedback}</div>
                  )}
                  {expanded && dimIssues.length > 0 && (
                    <div className="aw-dim-issues">
                      {dimIssues.map((issue) => {
                        const status = issueStates[issue.id] ?? 'open'
                        const checked = checkedSet.has(issue.id)
                        const optionalProps: {
                          checked?: boolean
                          onToggleChecked?: () => void
                          onSelect?: () => void
                          disabled?: boolean
                        } = {}
                        if (markerDispatch && status === 'open') {
                          optionalProps.checked = checked
                          optionalProps.onToggleChecked = () => handleToggleChecked(issue.id)
                        }
                        optionalProps.onSelect = () => handleSelect(issue.id)
                        if (isLocked) optionalProps.disabled = true
                        return (
                          <MarkerIssueCard
                            key={issue.id}
                            issue={issue}
                            status={status}
                            variant="compact"
                            {...optionalProps}
                          />
                        )
                      })}
                    </div>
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
          {markerState?.mode === 'loaded' && (
            <BatchControls
              checkedCount={checkedCount}
              batch={batch}
              isLocked={isLocked}
              onStartBatch={handleStartBatch}
              onAbort={handleAbortBatch}
              onClearChecked={() => markerDispatch?.({ type: 'CLEAR_CHECKED' })}
            />
          )}
        </>
      ) : (
        <div className="aw-audit-pending">
          {running
            ? <><span className="aw-spinner" aria-hidden /> {runningLabel ?? '审核中...'}</>
            : (
              <>
                <p>
                  <IconClock size={13} aria-hidden />
                  <span>审核未完成 — 此版本无评分</span>
                </p>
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
      </div>
    </aside>
  )
}

function BatchControls({
  checkedCount,
  batch,
  isLocked,
  onStartBatch,
  onAbort,
  onClearChecked,
}: {
  checkedCount: number
  batch: { batchId: string; sections: readonly { section: string; status: string; completedIssueIds: readonly string[] }[]; currentIssueId: string | null } | null
  isLocked: boolean
  onStartBatch: () => void
  onAbort: () => void
  onClearChecked: () => void
}) {
  if (batch) {
    const total = batch.sections.length
    const done = batch.sections.filter((s) => s.status === 'complete').length
    return (
      <footer className="aw-marker-batch-bar aw-marker-batch-bar-active">
        <span className="aw-marker-batch-status">
          <span className="aw-spinner" aria-hidden />
          修改中 ({done}/{total} sections)
        </span>
        <button
          type="button"
          className="aw-btn"
          onClick={onAbort}
        >
          <IconX size={11} />
          中止
        </button>
      </footer>
    )
  }
  if (checkedCount === 0) return null
  return (
    <footer className="aw-marker-batch-bar">
      <span className="aw-marker-batch-status">
        已选 {checkedCount} 条
      </span>
      <button
        type="button"
        className="aw-btn"
        onClick={onClearChecked}
        disabled={isLocked}
      >
        取消选择
      </button>
      <button
        type="button"
        className="aw-btn aw-btn-primary"
        onClick={onStartBatch}
        disabled={isLocked || checkedCount === 0}
      >
        <IconWand size={11} />
        AI 批量修改 ({checkedCount})
      </button>
    </footer>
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
