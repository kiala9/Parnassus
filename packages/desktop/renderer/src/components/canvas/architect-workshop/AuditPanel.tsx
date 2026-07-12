import { useMemo, useState } from 'react'
import type {
  BookBibleDraftWithDiff,
  MarkerIssue,
} from '../../../../../shared/ipc-contract'
import {
  checkHarness,
  FIELD_MIN_DIFF_CHARS,
  type FieldDiffStats,
  type HarnessResult,
} from '../../../../../shared/bookbible-diff'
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
  /** UI-selected revision; audit/marker state reads from this revision. */
  activeRevision?: number
  running: boolean
  runningLabel: string | null
  onReauditDraft?: (() => void) | undefined
  /** Required for AI batch revise IPC. */
  bookId?: string
  /** Per-field char-level diffs between current working content and the
   *  baseRevision content. When provided AND any field has changes, the
   *  panel renders a "working progress" card showing the harness gate
   *  state. Computed upstream so we share the exact threshold + reason
   *  string with the WorkshopFooter's 申请重审 gate. */
  workingDiffStats?: ReadonlyArray<FieldDiffStats>
  workingHarnessResult?: HarnessResult
  /**
   * Shell presentation. `'preview'` hides mutable surfaces (working-diff,
   * marker workshop entry, batch bar) and omits batch checkboxes; default
   * `'full'` is the tab surface.
   */
  presentation?: 'full' | 'preview'
}

export function AuditPanel({
  draft,
  activeRevision: activeRevisionProp,
  running,
  runningLabel,
  onReauditDraft,
  bookId,
  workingDiffStats,
  workingHarnessResult,
  presentation = 'full',
}: AuditPanelProps) {
  const isPreview = presentation === 'preview'
  const activeRevisionNum = activeRevisionProp ?? draft.activeRevision ?? 1
  const viewedRevision = draft.revisions?.find(
    (revision) => revision.version === activeRevisionNum,
  )
  const auditReport = viewedRevision?.auditReport ?? draft.auditReport
  const isChild = draft.parentIndex !== undefined
  const diffStats = draft.diffAgainstParent
  const harnessResult = diffStats ? checkHarness(diffStats) : null
  const isUnauditedManualEdit =
    draft.status === 'manual-edit' && auditReport === null
  const revisionRelevance = auditReport?.revisionRelevance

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

  // Manual marker trigger — find the marker result on the active revision
  // and surface a generate / retry / refresh control depending on its
  // status. Local running state covers the optimistic "标注中..." window
  // between click and the marker-updated event landing.
  const activeRevisionMarker = viewedRevision?.markerResult
  const [markerRunning, setMarkerRunning] = useState(false)
  const handleRunMarker = async () => {
    if (!bookId || markerRunning) return
    setMarkerRunning(true)
    try {
      await window.muses?.pipeline.runBookBibleMarker({
        bookId,
        draftIndex: draft.index,
        revision: activeRevisionNum,
      })
    } catch (e) {
      console.warn('runBookBibleMarker failed:', e instanceof Error ? e.message : String(e))
    } finally {
      setMarkerRunning(false)
    }
  }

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
      {auditReport ? (
        <>
          <div
            className={`aw-audit-overall aw-audit-${auditReport.passed ? 'pass' : 'fail'}`}
          >
            <span className="aw-audit-overall-label">
              总分 {auditReport.totalScore}
            </span>
            <span className="aw-audit-overall-verdict">
              {auditReport.passed
                ? <><IconCheck size={12} /> 通过 — 可以开始写作</>
                : (() => {
                    const belowFloor = auditReport.dimensions.find((d) => d.score < 60)
                    return belowFloor
                      ? `${belowFloor.name.split('（')[0]} ${belowFloor.score} < 60 及格线`
                      : `总分 ${auditReport.totalScore} < 80`
                  })()}
            </span>
          </div>
          <p className="aw-audit-summary">
            {auditReport.overallFeedback}
          </p>
          <div className="aw-audit-dims">
            {auditReport.dimensions.map((d) => {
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
                        // Preview is read-only for batch staging; keep location onSelect.
                        if (!isPreview && markerDispatch && status === 'open') {
                          optionalProps.checked = checked
                          optionalProps.onToggleChecked = () => handleToggleChecked(issue.id)
                        }
                        optionalProps.onSelect = () => handleSelect(issue.id)
                        // isLocked disables mutation controls in full tab, but preview
                        // compact cards must stay clickable for location (onSelect).
                        if (isLocked && !isPreview) optionalProps.disabled = true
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
          {!isPreview && workingDiffStats && workingHarnessResult && (
            <WorkingDiffCard
              stats={workingDiffStats}
              harness={workingHarnessResult}
            />
          )}
          {!isPreview && (
            <MarkerControl
              bookId={bookId}
              markerResult={activeRevisionMarker}
              running={markerRunning}
              onRun={handleRunMarker}
            />
          )}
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
          {!isPreview && markerState?.mode === 'loaded' && (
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

const SECTION_LABELS: Record<FieldDiffStats['field'], string> = {
  storyFrame: '世界设定',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '初始伏笔',
}

function WorkingDiffCard({
  stats,
  harness,
}: {
  stats: ReadonlyArray<FieldDiffStats>
  harness: HarnessResult
}) {
  const changed = stats.filter((s) => s.added + s.removed > 0)
  // No edits yet → suppress entirely. The marker section + audit dims
  // already convey "nothing to do here."
  if (changed.length === 0) return null

  const maxFieldDiff = Math.max(...changed.map((s) => s.added + s.removed))
  const progressPct = Math.min(100, Math.round((maxFieldDiff / FIELD_MIN_DIFF_CHARS) * 100))

  return (
    <section
      className={`aw-working-diff ${harness.passed ? 'aw-working-diff-pass' : 'aw-working-diff-fail'}`}
      aria-label="编辑进度"
    >
      <header className="aw-working-diff-head">
        <IconEdit size={11} />
        <span>编辑进度</span>
      </header>
      <div className="aw-working-diff-fields">
        {changed.map((s) => (
          <span key={s.field} className="aw-working-diff-chip">
            <span className="aw-working-diff-chip-field">{SECTION_LABELS[s.field]}</span>
            {s.added > 0 && (
              <span className="aw-working-diff-added">+{s.added}字</span>
            )}
            {s.removed > 0 && (
              <span className="aw-working-diff-removed">-{s.removed}字</span>
            )}
          </span>
        ))}
      </div>
      <div
        className="aw-working-diff-verdict"
        title={harness.passed ? undefined : harness.reason}
      >
        {harness.passed ? (
          <>
            <IconCheck size={11} />
            <span>达标 — 可申请重审</span>
          </>
        ) : (
          <>
            <span className="aw-working-diff-bar" aria-hidden>
              <span
                className="aw-working-diff-bar-fill"
                style={{ width: `${progressPct}%` }}
              />
            </span>
            <span className="aw-working-diff-reason">
              未达标 — 至少修改 {FIELD_MIN_DIFF_CHARS} 字
            </span>
          </>
        )}
      </div>
    </section>
  )
}

function MarkerControl({
  bookId,
  markerResult,
  running,
  onRun,
}: {
  bookId: string | undefined
  markerResult:
    | {
        markerStatus: 'complete' | 'failed' | 'retryable'
        error?: string
        issues: ReadonlyArray<MarkerIssue>
      }
    | undefined
  running: boolean
  onRun: () => void
}) {
  if (!bookId) return null

  // State B — marker running (takes precedence)
  if (running) {
    return (
      <section className="aw-marker-section" aria-label="问题标注 — 生成中">
        <header className="aw-marker-section-head">
          <span className="aw-marker-section-title">问题标注</span>
          <button
            type="button"
            className="aw-btn aw-btn-primary aw-marker-btn-action"
            disabled
          >
            <span className="aw-spinner aw-marker-spinner" aria-hidden />
            标注中…
          </button>
        </header>
        <div className="aw-marker-status-msg aw-marker-status-running">
          <span className="aw-spinner aw-marker-spinner" aria-hidden />
          <span>正在从审核意见中提取问题…</span>
        </div>
        <div className="aw-marker-progress-bar" aria-hidden>
          <div className="aw-marker-progress-indet" />
        </div>
      </section>
    )
  }

  // State A — has audit, no marker yet
  if (!markerResult) {
    return (
      <section className="aw-marker-section" aria-label="问题标注 — 待生成">
        <header className="aw-marker-section-head">
          <span className="aw-marker-section-title">问题标注</span>
          <button
            type="button"
            className="aw-btn aw-btn-primary aw-marker-btn-action"
            onClick={onRun}
            title="从审核意见中提取可定位的问题标注"
          >
            <IconSparkle size={11} />
            生成标注
          </button>
        </header>
        <div className="aw-marker-section-subtitle">
          从审核意见中提取可定位的问题标注
        </div>
      </section>
    )
  }

  // State D — failed / retryable
  if (
    markerResult.markerStatus === 'failed' ||
    markerResult.markerStatus === 'retryable'
  ) {
    return (
      <section className="aw-marker-section" aria-label="问题标注 — 失败">
        <header className="aw-marker-section-head">
          <span className="aw-marker-section-title">问题标注</span>
          <button
            type="button"
            className="aw-btn aw-marker-btn-action aw-marker-btn-danger"
            onClick={onRun}
            title="重新尝试生成行内标注"
          >
            <IconRetry size={11} />
            重试标注
          </button>
        </header>
        <div className="aw-marker-status-msg aw-marker-status-failed">
          <IconX size={12} />
          <span>
            标注生成失败
            {markerResult.error ? ` — ${markerResult.error}` : ''}
          </span>
        </div>
        <div className="aw-marker-section-footnote">
          审核结果不受影响，可继续使用
        </div>
      </section>
    )
  }

  // State C — complete. Aggregate counts by severity.
  let blockN = 0
  let warnN = 0
  let infoN = 0
  for (const issue of markerResult.issues) {
    if (issue.severity === 'block') blockN++
    else if (issue.severity === 'warn') warnN++
    else if (issue.severity === 'info') infoN++
  }
  const totalIssues = markerResult.issues.length
  return (
    <section className="aw-marker-section" aria-label="问题标注 — 已完成">
      <header className="aw-marker-section-head">
        <span className="aw-marker-section-title">问题标注</span>
        <button
          type="button"
          className="aw-btn aw-marker-btn-action aw-marker-btn-subtle"
          onClick={onRun}
          title="如内容已变动，重新生成标注以匹配最新文本"
        >
          <IconRetry size={11} />
          刷新标注
        </button>
      </header>
      <div className="aw-marker-status-msg aw-marker-status-done">
        <IconCheck size={12} />
        <span>已标注 {totalIssues} 条问题</span>
      </div>
      {totalIssues > 0 && (
        <div className="aw-marker-issue-counts">
          {blockN > 0 && (
            <span className="aw-marker-issue-tag aw-marker-issue-tag-block">
              <span className="aw-marker-issue-dot" aria-hidden />
              阻塞 {blockN}
            </span>
          )}
          {warnN > 0 && (
            <span className="aw-marker-issue-tag aw-marker-issue-tag-warn">
              <span className="aw-marker-issue-dot" aria-hidden />
              警告 {warnN}
            </span>
          )}
          {infoN > 0 && (
            <span className="aw-marker-issue-tag aw-marker-issue-tag-info">
              <span className="aw-marker-issue-dot" aria-hidden />
              建议 {infoN}
            </span>
          )}
        </div>
      )}
    </section>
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
