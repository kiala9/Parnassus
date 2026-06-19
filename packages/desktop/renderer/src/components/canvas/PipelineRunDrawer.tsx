import { useEffect } from 'react'
import type { RunState } from '../../hooks/use-begin-chapter'
import type { BookBibleRunState } from '../../hooks/use-bookbible-run'
import { IconCheck, IconSparkle, IconX } from '../icons'
import { StageArcChart } from './StageArcChart'
import { ChapterCard } from './ChapterCard'
import { ProgressSection, type ProgressStation } from './ProgressSection'
import { OutputsSection } from './OutputsSection'
import { SourcesSection } from './SourcesSection'
import { ReviseGate } from './ReviseGate'
import { ContinuityAuditGate } from './ContinuityAuditGate'
import { StoryConflictCards } from './StoryConflictCards'
import {
  isContinuityAuditFailurePending,
  shouldRenderStoryConflictCards,
} from './story-conflict-visibility'
import { shouldRenderContinuityGate } from './continuity-gate-visibility'
import { PipelineCounters } from './PipelineCounters'
import { useChapterCardData } from '../../hooks/use-chapter-card-data'
import { usePipelineOutputs } from '../../hooks/use-pipeline-outputs'

// ---------------------------------------------------------------------------
// Error rendering helpers
// ---------------------------------------------------------------------------

/**
 * Pick a short "headline" version of an error message so the drawer
 * doesn't get dominated by a multi-hundred-char zod schema dump.
 *
 * Strategy (first match wins):
 *   1. split on " — " (em-dash, U+2014) — agents like ReconcilerAgent and
 *      ConsolidatorAgent format errors as "<brief> — <zod dump>"
 *   2. split on first newline
 *   3. truncate to 120 chars + ellipsis
 *
 * Returns `hasMore: false` when the original message already fits as-is,
 * so the caller can skip the collapsible wrapper entirely.
 */
function summarizeError(msg: string): { brief: string; hasMore: boolean } {
  const MAX_BRIEF = 120
  const emIdx = msg.indexOf(' — ')
  if (emIdx > 0 && emIdx < msg.length - 3) {
    return { brief: msg.slice(0, emIdx), hasMore: true }
  }
  const nlIdx = msg.indexOf('\n')
  if (nlIdx > 0 && nlIdx < msg.length - 1) {
    return { brief: msg.slice(0, nlIdx), hasMore: true }
  }
  if (msg.length > MAX_BRIEF) {
    return { brief: msg.slice(0, MAX_BRIEF) + '…', hasMore: true }
  }
  return { brief: msg, hasMore: false }
}

interface ErrorBlockProps {
  phase: string
  message: string
  retriable?: boolean
}

function ErrorBlock({ phase, message, retriable }: ErrorBlockProps) {
  const { brief, hasMore } = summarizeError(message)
  const retriableNode = retriable ? (
    <span className="prd-error-retriable"> · 可重试</span>
  ) : null

  if (!hasMore) {
    return (
      <div className="prd-error">
        <strong>错误</strong>（{phase}）: {message}
        {retriableNode}
      </div>
    )
  }

  return (
    <div className="prd-error prd-error-collapsible">
      <details>
        <summary>
          <strong>错误</strong>（{phase}）: {brief}
          {retriableNode}
        </summary>
        <pre className="prd-error-full">{message}</pre>
      </details>
    </div>
  )
}

function scrollTranscriptStage(phase: string): void {
  const prefix = `stage-${phase}-`
  const target = Array.from(document.querySelectorAll<HTMLElement>('[id^="stage-"]'))
    .find((el) => el.id.startsWith(prefix))
  target?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

export interface PipelineRunDrawerProps {
  chapterState: RunState | null
  bookbibleState: BookBibleRunState | null
  onResolveRevise: (action: 'skip' | 'run' | 'revert' | 'revert-best', selectedIssueIds?: string[]) => void
  onAbort: () => void
  onDismiss: () => void
  /** 采纳本章 / 改本章 on a story-conflict card → backend IPC. */
  onResolveStoryConflict?: (warningId: string, action: 'accept-new' | 'rewrite-chapter') => void
  /** 两说待定 → front-end-only dismiss for this run. */
  onDismissStoryConflict?: (warningId: string) => void
  /** 撤回 a pending 采纳本章 → backend IPC. */
  onRevokeStoryConflict?: (warningId: string) => void
  /** SP1: 改本章-queued warning ids for conflict-card feedback. */
  rewrittenConflicts?: ReadonlySet<string>
}

// Route-prediction station map (UI batch 2026-06-12, boss's 7 stations:
// 规划→写作（修订）→审计→审计结果→抽取→对账→完成). One row per station;
// transient awaiting_* phases light their owning station instead of
// rendering their own rows. Order = the post-rearrange pipeline truth
// (audit-first critical path: write → audit → verdict → post-processing).
// The revise loop does NOT append rows: it re-enters 写作 in place
// (ProgressSection relabels via returnLabel + plays the 打回 animation).
// Extraction/reconcile sit under the 后处理 divider per the boss ruling
// ("extraction phase 一律视为后处理").
function buildStations(state: {
  phase: string
  costByPhase?: Partial<Record<string, number>>
}): ProgressStation[] {
  const reviseTouched =
    state.phase === 'awaiting_revise'
    || state.phase === 'revising'
    || state.costByPhase?.awaiting_revise != null
    || state.costByPhase?.revising != null
  return [
    {
      id: 'plan',
      label: '规划',
      phases: ['awaiting_plan', 'planning', 'awaiting_plan_review'],
      jump: 'planning',
    },
    {
      id: 'write',
      label: '写作',
      returnLabel: '修订',
      // composing is writer prep — it lights this station, not its own row.
      phases: [
        'awaiting_compose',
        'composing',
        'awaiting_write',
        'writing',
        'awaiting_review',
        'awaiting_revise',
        'revising',
      ],
      jump: reviseTouched ? 'revising' : 'writing',
      // data-known 打回: a fresh mount mid-revise (or a completed run that
      // revised) still relabels 写作 → 修订 without observing the transition.
      ...(reviseTouched ? { returned: true } : {}),
    },
    { id: 'audit', label: '审计', phases: ['awaiting_audit', 'auditing'], jump: 'auditing' },
    {
      id: 'verdict',
      label: '审计结果',
      // gate phases — no transcript anchor, so no jump.
      phases: ['awaiting_decisions', 'awaiting_continuity_acceptance'],
    },
    {
      id: 'extract',
      label: '抽取',
      phases: ['awaiting_extract', 'extracting'],
      jump: 'extracting',
      postProcess: true,
    },
    {
      id: 'reconcile',
      label: '对账',
      phases: ['awaiting_reconcile', 'reconciling'],
      jump: 'reconciling',
      postProcess: true,
    },
    { id: 'done', label: '完成', phases: ['applying', 'completed'] },
  ]
}

export function PipelineRunDrawer({
  chapterState,
  bookbibleState,
  onResolveRevise,
  onAbort,
  onDismiss,
  onResolveStoryConflict,
  onDismissStoryConflict,
  onRevokeStoryConflict,
  rewrittenConflicts,
}: PipelineRunDrawerProps) {
  if (bookbibleState !== null) {
    return (
      <BookBibleRunView
        state={bookbibleState}
        onAbort={onAbort}
        onDismiss={onDismiss}
      />
    )
  }

  if (chapterState !== null) {
    return (
      <ChapterRunView
        state={chapterState}
        onResolveRevise={onResolveRevise}
        onAbort={onAbort}
        onDismiss={onDismiss}
        onResolveStoryConflict={onResolveStoryConflict}
        onDismissStoryConflict={onDismissStoryConflict}
        onRevokeStoryConflict={onRevokeStoryConflict}
        rewrittenConflicts={rewrittenConflicts}
      />
    )
  }

  return null
}

function ChapterRunView({
  state,
  onResolveRevise,
  onAbort,
  onDismiss,
  onResolveStoryConflict = () => {},
  onDismissStoryConflict = () => {},
  onRevokeStoryConflict = () => {},
  rewrittenConflicts,
}: {
  state: RunState
  onResolveRevise: (action: 'skip' | 'run' | 'revert' | 'revert-best', selectedIssueIds?: string[]) => void
  onAbort: () => void
  onDismiss: () => void
  onResolveStoryConflict?:
    | ((warningId: string, action: 'accept-new' | 'rewrite-chapter') => void)
    | undefined
  onDismissStoryConflict?: ((warningId: string) => void) | undefined
  onRevokeStoryConflict?: ((warningId: string) => void) | undefined
  rewrittenConflicts?: ReadonlySet<string> | undefined
}) {
  // Auto-dismiss on completed after 4s
  useEffect(() => {
    if (state.status === 'completed') {
      const t = window.setTimeout(onDismiss, 4000)
      return () => window.clearTimeout(t)
    }
    return
  }, [state.status, onDismiss])

  const stations = buildStations(state)
  const currentIdx = stations.findIndex((s) => s.phases.includes(state.phase))
  const progress = currentIdx < 0 ? 0 : (currentIdx + 1) / stations.length
  const cardData = useChapterCardData(state.chapterPath)
  const outputs = usePipelineOutputs(state.chapterPath)
  const isActive =
    state.status === 'running' ||
    state.status === 'awaiting-revise-decision' ||
    state.status === 'aborting'
  const isTerminal =
    state.status === 'completed' ||
    state.status === 'errored' ||
    state.status === 'aborted' ||
    state.status === 'staged'

  return (
    <aside className="pipeline-run-drawer" role="status" aria-live="polite">
      <header className="prd-header">
        <div className="prd-title">
          <span className="prd-duration">{(state.durationMs / 1000).toFixed(1)}s</span>
        </div>
        <div className="prd-header-actions">
          {isActive && (
            <button
              className="prd-abort"
              onClick={onAbort}
              disabled={state.status === 'aborting'}
              title={state.status === 'aborting' ? '取消中...' : '中止'}
              aria-label={state.status === 'aborting' ? '取消中' : '中止'}
            >
              <IconX size={11} />
              <span className="prd-abort-label">
                {state.status === 'aborting' ? '取消中…' : '中止'}
              </span>
            </button>
          )}
          {isTerminal && (
            <button
              className="prd-dismiss"
              onClick={onDismiss}
              title="关闭"
              aria-label="关闭"
            >
              <IconX size={11} />
            </button>
          )}
        </div>
      </header>

      <ChapterCard
        chapterNumber={state.chapter}
        chapterTitle={cardData?.title ?? null}
        wordCount={cardData?.wordCount ?? null}
        revisionCount={cardData?.revisionCount ?? null}
        progress={progress}
      />

      {state.status === 'staged' && (
        <div className="prd-staged">
          <strong>已暂存</strong>
          <span>运行现场已保留，可从 Transcript 清除暂存记录。</span>
        </div>
      )}

      {state.error && (
        <ErrorBlock
          phase={state.error.phase}
          message={state.error.message}
          retriable={state.error.retriable}
        />
      )}

      {/* Coexistence: continuity gate above revise gate at awaiting_decisions.
          Key off gate objects, not phase races. Legacy serial continuity still
          parks at awaiting_continuity_acceptance — revise is suppressed only
          in that legacy phase (resolver dead / park gap). Hidden while the
          reviser is running (phase revising) — see continuity-gate-visibility. */}
      {state.continuityGate &&
        shouldRenderContinuityGate({
          status: state.status,
          phase: state.phase,
          pending: state.continuityGate.pending,
        }) && (
        <ContinuityAuditGate
          runId={state.runId || ''}
          chapter={state.chapter || 1}
          phase={state.continuityGate.phase}
          pending={state.continuityGate.pending}
          {...(state.continuityGate.delegatedContinuityIssueIds !== undefined
            ? { delegatedContinuityIssueIds: state.continuityGate.delegatedContinuityIssueIds }
            : {})}
        />
      )}

      {/* Legacy park gap: SM parked at continuity but payload hasn't landed. */}
      {(state.status === 'running' || state.status === 'awaiting-revise-decision') &&
        state.phase === 'awaiting_continuity_acceptance' &&
        !(state.continuityGate && state.continuityGate.pending != null) && (
        <div className="cag-gate cag-gate-pending" role="status" aria-live="polite">
          <strong>连续性审计门</strong>
          <span>侧车审计已挂起，正在等待门控数据…</span>
        </div>
      )}

      {state.status === 'awaiting-revise-decision' &&
        state.reviseGate &&
        state.phase !== 'awaiting_continuity_acceptance' && (
        <ReviseGate
          runId={state.runId || ''}
          auditReport={state.reviseGate.auditReport}
          reviseIssues={state.reviseGate.reviseIssues}
          continuitySettled={state.reviseGate.continuitySettled ?? true}
          continuityGatePending={
            state.continuityGate != null && state.continuityGate.pending != null
          }
          smallCa={state.reviseGate.smallCa}
          onResolve={onResolveRevise}
          onOpenComments={() => scrollTranscriptStage('writing')}
        />
      )}

      {shouldRenderStoryConflictCards({
        status: state.status,
        continuityGatePending: state.continuityGate?.pending,
        hasWarnings: (state.storyConflictWarnings?.length ?? 0) > 0,
        continuityAuditDue: state.continuityAuditDue,
        continuityAuditFailed: isContinuityAuditFailurePending(state.continuityGate?.pending),
      }) && (
        <StoryConflictCards
          warnings={state.storyConflictWarnings}
          decisions={state.storyConflictDecisions}
          {...(rewrittenConflicts ? { rewrittenConflicts } : {})}
          onResolve={onResolveStoryConflict}
          onDismiss={onDismissStoryConflict}
          onRevoke={onRevokeStoryConflict}
        />
      )}

      <ProgressSection
        stations={stations}
        currentPhase={state.phase}
        costByPhase={state.costByPhase}
        onPhaseSelect={scrollTranscriptStage}
        active={isActive}
      />

      <OutputsSection outputs={outputs} />

      <SourcesSection sources={state.sources} />

      <PipelineCounters
        llmCallCount={state.llmCallCount}
        cost={state.cost}
      />
    </aside>
  )
}

function kindLabel(k: BookBibleRunState['kind']): string {
  switch (k) {
    case 'bookbible-bootstrap':
      return '起草设定稿'
    case 'bookbible-retry':
      return '重起草设定稿'
    case 'bookbible-reaudit':
      return '重审设定稿'
  }
}

function BookBibleRunView({
  state,
  onAbort,
  onDismiss,
}: {
  state: BookBibleRunState
  onAbort: () => void
  onDismiss: () => void
}) {
  return (
    <aside className="pipeline-run-drawer pipeline-run-drawer-bookbible" role="status" aria-live="polite">
      <header className="prd-header">
        <div className="prd-title">
          <IconSparkle size={12} />
          <span className="prd-bb-label">{kindLabel(state.kind)}</span>
          {state.draftIndex !== null && (
            <span className="prd-bb-draft">· 草稿 {state.draftIndex}</span>
          )}
          <span className="prd-duration">{(state.durationMs / 1000).toFixed(1)}s</span>
        </div>
        <div className="prd-header-actions">
          {state.status === 'running' && (
            <button
              className="prd-abort"
              onClick={onAbort}
              title="中止当前工作"
              aria-label="中止"
            >
              <IconX size={11} />
              <span className="prd-abort-label">中止</span>
            </button>
          )}
          {(state.status === 'completed' || state.status === 'aborted' || state.status === 'errored') && (
            <button
              className="prd-dismiss"
              onClick={onDismiss}
              title="关闭面板"
              aria-label="关闭"
            >
              <IconX size={11} />
            </button>
          )}
        </div>
      </header>

      <StageArcChart
        kind={state.kind}
        currentPhaseIndex={state.stage === 'reviewer' ? 1 : 0}
        totalPhases={state.kind === 'bookbible-reaudit' ? 1 : 2}
      />

      <ul className="prd-bb-stages">
        {state.kind !== 'bookbible-reaudit' && (
          <li className={`prd-bb-stage${state.stage === 'reviewer' || state.stage === null ? ' prd-bb-stage-done' : ' prd-bb-stage-current'}`}>
            <span className="prd-bb-stage-icon">
              {state.stage === 'reviewer' ? <IconCheck size={11} /> : <span className="prd-phase-dot" />}
            </span>
            <span>Architect 起草</span>
          </li>
        )}
        <li className={`prd-bb-stage${state.stage === 'reviewer' ? ' prd-bb-stage-current' : ''}`}>
          <span className="prd-bb-stage-icon">
            {state.stage === 'reviewer' ? <span className="prd-phase-dot" /> : <span className="prd-phase-pending" />}
          </span>
          <span>FoundationReviewer 审核</span>
        </li>
      </ul>

      <div className="prd-tail">
        {state.logTail.length === 0 ? (
          <span className="prd-tail-empty">…</span>
        ) : (
          state.logTail.map((line, i) => (
            <div key={i} className="prd-tail-line">
              {line}
            </div>
          ))
        )}
      </div>

      {state.error && (
        <ErrorBlock
          phase={state.error.phase}
          message={state.error.message}
        />
      )}
    </aside>
  )
}
