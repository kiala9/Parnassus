import { useEffect, useMemo, useState } from 'react'
import type {
  BookBibleDraftContent,
  BookBibleDraftContentV1,
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
  MarkerIssue,
} from '../../../../../shared/ipc-contract'
import {
  parseFoundationContent,
  readWorkshopSection,
  type WorkshopSectionId,
} from '../../../../../shared/bookbible-draft-content'
import {
  checkHarness,
  FIELD_MIN_DIFF_CHARS,
  type FieldDiffStats,
  type HarnessResult,
} from '../../../../../shared/bookbible-diff'
import {
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconEdit,
  IconGitBranch,
  IconFileText,
  IconRetry,
  IconSparkle,
  IconStar,
  IconTarget,
  IconWand,
  IconX,
} from '../../icons'
import { MarkerIssueCard } from './MarkerIssueCard'
import { useOptionalMarkerRevision } from './MarkerRevisionContext'
import { isLocked as computeIsLocked } from './marker-revision-reducer'
import {
  isStructuredSemanticIssue,
  isV2AnomalousMarkerIssue,
  resolveSemanticIssueLocation,
} from './semantic-marker-target'

function scoreBucket(score: number): 'red' | 'yellow' | 'green' {
  if (score < 60) return 'red'
  if (score < 80) return 'yellow'
  return 'green'
}

function isWorkingDraftDirty(
  stats: ReadonlyArray<FieldDiffStats> | undefined,
): boolean {
  return Boolean(stats?.some((entry) => entry.added + entry.removed > 0))
}

function readDraftSection(
  content: BookBibleDraftContent | BookBibleDraftEditableContent | null | undefined,
  section: WorkshopSectionId,
): string | undefined {
  if (!content) return undefined
  try {
    if ('schemaVersion' in content && content.schemaVersion === 2) {
      return readWorkshopSection(parseFoundationContent(content), section)
    }
    const { rawResponse: _rawResponse, ...legacy } = content as BookBibleDraftContentV1
    return readWorkshopSection(parseFoundationContent(legacy), section)
  } catch {
    // A marker for a section absent from this foundation version must remain
    // visible but cannot borrow text from another compatibility projection.
    return undefined
  }
}

function splitDimensionName(name: string): { label: string; description?: string } {
  const open = name.indexOf('（')
  if (open === -1 || !name.endsWith('）')) return { label: name }

  return {
    label: name.slice(0, open),
    description: name.slice(open + 1, -1),
  }
}

const SUMMARY_COMPACT_CHAR_THRESHOLD = 180

export interface AuditPanelProps {
  draft: BookBibleDraftWithDiff
  /** UI-selected revision; audit/marker state reads from this revision. */
  activeRevision?: number
  running: boolean
  runningLabel: string | null
  onReauditDraft?: (() => void) | undefined
  /** Required for AI batch revise IPC. */
  bookId?: string
  /**
   * Live viewed/working editable content (ArchitectWorkshop viewedEditable).
   * Semantic V2 Story Frame/Hook/volume location resolves against this, not stale
   * revision snapshots.
   */
  liveEditable?: BookBibleDraftEditableContent | null
  /**
   * Marker-time / base-revision editable content for semantic remint.
   * ArchitectWorkshop passes editState.original while working/saving;
   * otherwise the viewed revision content. Trusted only when
   * stableContentHash(section) === issue.semanticSourceHash.
   */
  markerSourceEditable?: BookBibleDraftEditableContent | null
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
  liveEditable = null,
  markerSourceEditable = null,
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
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  useEffect(() => {
    setSummaryExpanded(false)
  }, [activeRevisionNum, draft.index])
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

  // First-available foundation version for anomalous roles/bookRules gating.
  // Prefer live working draft, then active revision, then architectOutput.
  // If liveEditable is present and V1, do NOT fall through to a later V2 snapshot
  // (that would break V1 roles locate while the user is editing a V1 draft).
  const isV2Draft = useMemo(() => {
    const candidates: Array<
      BookBibleDraftContent | BookBibleDraftEditableContent | null | undefined
    > = [liveEditable, viewedRevision?.content, draft.architectOutput]
    for (const content of candidates) {
      if (!content || typeof content !== 'object') continue
      if ('schemaVersion' in content) {
        return content.schemaVersion === 2
      }
      // Parsed V1 editable has no schemaVersion discriminator — treat as V1.
      return false
    }
    return false
  }, [liveEditable, viewedRevision?.content, draft.architectOutput])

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
  const markerBlockedByDirty = isWorkingDraftDirty(workingDiffStats)
  const handleRunMarker = async () => {
    if (!bookId || markerRunning || markerBlockedByDirty) return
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
    if (!markerDispatch || markerState?.mode !== 'loaded') return
    const issue = markerState.markerResult.issues.find((entry) => entry.id === issueId)
    // V2 orphan roles/bookRules must never enter batch staging.
    if (issue && isV2AnomalousMarkerIssue(issue, isV2Draft)) return
    markerDispatch({ type: 'TOGGLE_CHECKED', issueId })
  }
  const liveSectionRaw = (section: MarkerIssue['section']): string => (
    readDraftSection(liveEditable, section)
    ?? readDraftSection(viewedRevision?.content, section)
    ?? readDraftSection(draft.architectOutput, section)
    ?? ''
  )
  const markerSourceSectionRaw = (section: MarkerIssue['section']): string => (
    readDraftSection(markerSourceEditable, section)
    ?? readDraftSection(viewedRevision?.content, section)
    ?? readDraftSection(draft.architectOutput, section)
    ?? ''
  )

  const handleSelect = (issueId: string) => {
    if (!markerDispatch || markerState?.mode !== 'loaded') return
    const issue = markerState.markerResult.issues.find((entry) => entry.id === issueId)
    // V2 has no roles/bookRules slides — compact locate must fail closed.
    if (issue && isV2AnomalousMarkerIssue(issue, isV2Draft)) return
    if (issue && isStructuredSemanticIssue(issue)) {
      const resolved = resolveSemanticIssueLocation(
        issue,
        liveSectionRaw(issue.section),
        markerSourceSectionRaw(issue.section),
      )
      if (resolved.status === 'unavailable') {
        // Fail-closed: keep the issue visible (card shows 位置不可用) but
        // never fire a range-based jump for structured V2 sections.
        return
      }
    }
    markerDispatch({ type: 'SCROLL_TO_ISSUE', issueId })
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

  const belowFloorCount = auditReport?.dimensions.filter(
    (dimension) => dimension.score < 60,
  ).length ?? 0

  return (
    <aside className="aw-audit-panel aw-audit-glass" aria-label="审阅面板">
      <header className="aw-audit-glass-head">
        <div className="aw-audit-title">
          <h2>Audit</h2>
          <p>架构师 · 大纲评审</p>
        </div>
        <span className="aw-audit-stamp">第 {draft.index} 稿 · v{activeRevisionNum}</span>
      </header>
      <div className="aw-audit-body">
      {isChild && diffStats && (
        <section className="aw-diff-stats-card" aria-label="与父稿差异" role="region">
          <header className="aw-diff-stats-header">
            <span className="aw-diff-stats-title">
              <IconGitBranch size={12} />
              <span>与父稿差异 · 第 {draft.parentIndex} 稿</span>
            </span>
            {harnessResult && (
              <span className={`aw-diff-stats-pill aw-diff-stats-pill-${harnessResult.passed ? 'pass' : 'fail'}`}>
                {harnessResult.passed ? '改动充分' : '改动不足'}
              </span>
            )}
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
          <div className="aw-audit-main">
            <div className="aw-audit-score-rail">
              <IconStar size={18} />
              <span className="aw-audit-score-value">{auditReport.totalScore}</span>
              <span className="aw-audit-score-of">/ 100</span>
              <span className={`aw-audit-verdict aw-audit-verdict-${auditReport.passed ? 'pass' : 'fail'}`}>
                {auditReport.passed ? '通过' : '需修订'}
              </span>
            </div>
            <div className="aw-audit-dims">
              <div className="aw-audit-dims-label">
                <span>维度评分</span>
                <span>及格线 60</span>
              </div>
              {auditReport.dimensions.map((d) => {
                const expanded = expandedDims.has(d.name)
                const dimIssues = issuesByDim[d.name] ?? []
                const bucket = scoreBucket(d.score)
                const dimensionName = splitDimensionName(d.name)
                return (
                  <div
                    key={d.name}
                    className={`aw-dim aw-dim-${bucket}`}
                    data-band={bucket}
                  >
                    <button
                      className="aw-dim-header"
                      onClick={() => toggleDim(d.name)}
                      aria-expanded={expanded}
                    >
                      <span className="aw-dim-rail" aria-hidden />
                      <span
                        className="aw-dim-name"
                        title={dimensionName.description}
                      >
                        {dimensionName.label}
                      </span>
                      <span className="aw-dim-track" aria-hidden>
                        <span
                          className="aw-dim-fill"
                          style={{ width: `${Math.max(0, Math.min(100, d.score))}%` }}
                        />
                      </span>
                      <span className="aw-dim-score">{d.score}</span>
                      {dimIssues.length > 0 ? (
                        <span className="aw-dim-issue-count" aria-label={`${dimIssues.length} 条建议`}>
                          {dimIssues.length}
                        </span>
                      ) : (
                        <span className="aw-dim-issue-count aw-dim-issue-count-empty" aria-hidden />
                      )}
                      <span className="aw-dim-toggle" aria-hidden>
                        {expanded ? <IconChevronDown size={10} /> : <IconChevronRight size={10} />}
                      </span>
                    </button>
                    {expanded && (
                      <div className="aw-dim-detail">
                        <p className="aw-dim-feedback">{d.feedback}</p>
                        {dimIssues.length > 0 && (
                          <>
                            <div className="aw-dim-issues-cap">标注 · {dimIssues.length} 项</div>
                            <div className="aw-dim-issues">
                              {dimIssues.map((issue) => {
                                const status = issueStates[issue.id] ?? 'open'
                                const checked = checkedSet.has(issue.id)
                                const locationUnavailableReason =
                                  isStructuredSemanticIssue(issue)
                                    ? (() => {
                                      const resolved = resolveSemanticIssueLocation(
                                        issue,
                                        liveSectionRaw(issue.section),
                                        markerSourceSectionRaw(issue.section),
                                      )
                                      return resolved.status === 'unavailable'
                                        ? resolved.reason
                                        : undefined
                                    })()
                                    : undefined
                                const anomalousV2 = isV2AnomalousMarkerIssue(issue, isV2Draft)
                                const optionalProps: {
                                  checked?: boolean
                                  onToggleChecked?: () => void
                                  onSelect?: () => void
                                  disabled?: boolean
                                  locationUnavailableReason?: string
                                } = {}
                                // Preview is read-only for batch staging; keep location onSelect
                                // except V2 anomalous roles/bookRules (no slide to jump to).
                                if (
                                  !isPreview
                                  && markerDispatch
                                  && status === 'open'
                                  && !anomalousV2
                                ) {
                                  optionalProps.checked = checked
                                  optionalProps.onToggleChecked = () => handleToggleChecked(issue.id)
                                }
                                if (anomalousV2) {
                                  optionalProps.locationUnavailableReason =
                                    '异常审计段 · 不可定位'
                                } else if (!locationUnavailableReason) {
                                  optionalProps.onSelect = () => handleSelect(issue.id)
                                } else {
                                  optionalProps.locationUnavailableReason =
                                    locationUnavailableReason
                                }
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
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
          <blockquote
            className="aw-audit-summary"
            data-expanded={summaryExpanded ? 'true' : 'false'}
          >
            <span className="aw-audit-summary-copy">{auditReport.overallFeedback}</span>
            <span className="aw-audit-summary-by">
              <span>Auditor · 架构师总评</span>
              {auditReport.overallFeedback.length > SUMMARY_COMPACT_CHAR_THRESHOLD && (
                <button
                  type="button"
                  className="aw-audit-summary-toggle"
                  aria-label={summaryExpanded ? '收起总评' : '展开总评'}
                  onClick={() => setSummaryExpanded((expanded) => !expanded)}
                >
                  {summaryExpanded ? '收起' : '展开'}
                  {summaryExpanded
                    ? <IconChevronDown size={10} />
                    : <IconChevronRight size={10} />}
                </button>
              )}
            </span>
          </blockquote>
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
              dirtyBlocked={markerBlockedByDirty}
              onRun={handleRunMarker}
            />
          )}
          {revisionRelevance && (
            <section
              className={
                revisionRelevance.passed
                  ? 'aw-audit-surface aw-relevance-card aw-relevance-pass'
                  : 'aw-audit-surface aw-relevance-card aw-relevance-fail'
              }
              aria-label="修订针对性"
            >
              <header className="aw-audit-surface-head aw-relevance-header">
                <span className="aw-audit-surface-title">
                  <IconTarget size={11} />
                  修订针对性
                </span>
                <span className={`aw-audit-surface-pill ${revisionRelevance.passed ? 'aw-audit-surface-pill-pass' : 'aw-audit-surface-pill-fail'}`}>
                  {revisionRelevance.passed ? '切中' : '未对症'}
                </span>
              </header>
              <div className="aw-audit-surface-body aw-relevance-body">
                <span className="aw-relevance-rationale">{revisionRelevance.rationale}</span>
              </div>
            </section>
          )}
          <footer className="aw-audit-foot">
            <span>
              <strong>{belowFloorCount}</strong> 项低于 60
              {!auditReport.passed && auditReport.totalScore < 80 ? ' · 总分未达 80' : ''}
            </span>
            <span>Reviewer · v{activeRevisionNum}</span>
          </footer>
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
      {!isPreview && auditReport && markerState?.mode === 'loaded' && (
        <BatchControls
          checkedCount={checkedCount}
          batch={batch}
          isLocked={isLocked}
          onAbort={handleAbortBatch}
          onClearChecked={() => markerDispatch?.({ type: 'CLEAR_CHECKED' })}
        />
      )}
    </aside>
  )
}

function BatchControls({
  checkedCount,
  batch,
  isLocked,
  onAbort,
  onClearChecked,
}: {
  checkedCount: number
  batch: { batchId: string; sections: readonly { section: string; status: string; completedIssueIds: readonly string[] }[]; currentIssueId: string | null } | null
  isLocked: boolean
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
        disabled
        title="批量修改将在原生 Reviser 批处理适配后恢复"
      >
        <IconWand size={11} />
        批量修改适配中
      </button>
    </footer>
  )
}

const SECTION_LABELS: Record<FieldDiffStats['field'], string> = {
  synopsis: '作品简介',
  storyFrame: '世界设定',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  codexEntries: 'Codex 草稿',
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
      className={`aw-audit-surface aw-working-diff ${harness.passed ? 'aw-working-diff-pass' : 'aw-working-diff-fail'}`}
      aria-label="编辑中改动"
    >
      <header className="aw-audit-surface-head aw-working-diff-head">
        <span className="aw-audit-surface-title">
          <IconEdit size={11} />
          编辑中改动 · 未保存
        </span>
        <span className="aw-audit-surface-status">
          {harness.passed ? '改动充分' : '改动不足'}
        </span>
      </header>
      <div className="aw-audit-surface-body">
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
          <span className="aw-working-diff-bar" aria-hidden>
            <span
              className="aw-working-diff-bar-fill"
              style={{ width: `${harness.passed ? 100 : progressPct}%` }}
            />
          </span>
          <span className="aw-working-diff-reason">
            {harness.passed ? '已达标' : `${maxFieldDiff} / ${FIELD_MIN_DIFF_CHARS}`}
          </span>
        </div>
      </div>
    </section>
  )
}

function MarkerControl({
  bookId,
  markerResult,
  running,
  dirtyBlocked,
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
  dirtyBlocked: boolean
  onRun: () => void
}) {
  if (!bookId) return null

  const dirtyNotice = (
    <div className="aw-marker-status-msg aw-marker-status-dirty" role="status">
      <span>当前正文有未保存改动</span>
      <span>先保存并重审后重新生成标注</span>
    </div>
  )

  // State B — marker running (takes precedence)
  if (running) {
    return (
      <section className="aw-audit-surface aw-marker-section" aria-label="标注工房 — 生成中">
        <header className="aw-audit-surface-head aw-marker-section-head">
          <span className="aw-audit-surface-title aw-marker-section-title">
            <IconFileText size={11} />
            标注工房
          </span>
          <span className="aw-audit-surface-status">生成中</span>
        </header>
        <div className="aw-audit-surface-body aw-marker-status-msg aw-marker-status-running">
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
      <section className="aw-audit-surface aw-marker-section" aria-label="标注工房 — 待生成">
        <header className="aw-audit-surface-head aw-marker-section-head">
          <span className="aw-audit-surface-title aw-marker-section-title">
            <IconFileText size={11} />
            标注工房
          </span>
          <span className="aw-audit-surface-status">
            {dirtyBlocked ? '待保存' : '尚未生成'}
          </span>
        </header>
        <div className="aw-audit-surface-body">
          <span className="aw-marker-section-subtitle">从审核意见中提取可定位的问题标注</span>
          {dirtyBlocked ? dirtyNotice : (
            <button
              type="button"
              className="aw-btn aw-btn-primary aw-marker-btn-action"
              onClick={onRun}
              title="从审核意见中提取可定位的问题标注"
            >
              <IconSparkle size={11} />
              生成标注
            </button>
          )}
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
      <section className="aw-audit-surface aw-marker-section" aria-label="标注工房 — 失败">
        <header className="aw-audit-surface-head aw-marker-section-head">
          <span className="aw-audit-surface-title aw-marker-section-title">
            <IconFileText size={11} />
            标注工房
          </span>
          <span className="aw-audit-surface-status">
            {dirtyBlocked ? '待保存' : '失败'}
          </span>
        </header>
        <div className="aw-audit-surface-body aw-marker-surface-failed">
          <div className="aw-marker-status-msg aw-marker-status-failed">
            <IconX size={12} />
            <span>
              标注生成失败
              {markerResult.error ? ` — ${markerResult.error}` : ''}
            </span>
          </div>
          {dirtyBlocked ? dirtyNotice : (
            <button
              type="button"
              className="aw-btn aw-marker-btn-action aw-marker-btn-danger"
              onClick={onRun}
              title="重新尝试生成行内标注"
            >
              <IconRetry size={11} />
              重试标注
            </button>
          )}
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
    <section className="aw-audit-surface aw-marker-section" aria-label="标注工房 — 已完成">
      <header className="aw-audit-surface-head aw-marker-section-head">
        <span className="aw-audit-surface-title aw-marker-section-title">
          <IconFileText size={11} />
          标注工房
        </span>
        <span className="aw-audit-surface-status">
          {dirtyBlocked ? '待保存' : `${totalIssues} 项`}
        </span>
      </header>
      <div className="aw-audit-surface-body">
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
        {dirtyBlocked ? dirtyNotice : (
          <button
            type="button"
            className="aw-btn aw-marker-btn-action aw-marker-btn-subtle"
            onClick={onRun}
            title="如内容已变动，重新生成标注以匹配最新文本"
          >
            <IconRetry size={11} />
            刷新
          </button>
        )}
      </div>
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
  const maxDirectionalDiff = changed.length > 0
    ? Math.max(1, ...changed.flatMap((s) => [s.added, s.removed]))
    : 1
  const barWidth = (value: number) => {
    if (value <= 0) return 0
    return Math.max(3, Math.min(48, Math.round((value / maxDirectionalDiff) * 48)))
  }
  return (
    <div className="aw-diff-stats-body">
      <div className="aw-diff-stats-fields">
        {changed.length === 0 ? (
          <span className="aw-diff-stats-empty">(无字段改动)</span>
        ) : (
          changed.map((s) => (
            <div key={s.field} className="aw-diff-stats-field">
              <span className="aw-diff-stats-field-name">{SECTION_LABELS[s.field]}</span>
              <span className="aw-diff-stats-bi-bar" aria-hidden>
                <span
                  className="aw-diff-stats-minus"
                  style={{ width: `${barWidth(s.removed)}%` }}
                />
                <span
                  className="aw-diff-stats-plus"
                  style={{ width: `${barWidth(s.added)}%` }}
                />
              </span>
              <span className="aw-diff-stats-delta">
                <b>+{s.added}</b>
                <em>−{s.removed}</em>
              </span>
            </div>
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
