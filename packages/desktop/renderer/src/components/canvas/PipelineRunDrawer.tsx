import { useEffect } from 'react'
import type { RunState } from '../../hooks/use-begin-chapter'
import type { BookBibleRunState } from '../../hooks/use-bookbible-run'
import { IconCheck, IconSparkle, IconX } from '../icons'
import { SourcesSection } from './SourcesSection'
import { StageArcChart } from './StageArcChart'

export interface PipelineRunDrawerProps {
  chapterState: RunState | null
  bookbibleState: BookBibleRunState | null
  onResolveRevise: (action: 'skip' | 'run') => void
  onAbort: () => void
  onDismiss: () => void
}

const PHASES_ORDER = [
  'awaiting_plan',
  'planning',
  'awaiting_plan_review',
  'awaiting_compose',
  'composing',
  'awaiting_write',
  'writing',
  'awaiting_review',
  'awaiting_extract',
  'extracting',
  'awaiting_reconcile',
  'reconciling',
  'awaiting_audit',
  'auditing',
  'awaiting_decisions',
  'applying',
  'completed',
] as const

function phaseLabel(p: string): string {
  const map: Record<string, string> = {
    awaiting_plan: '准备规划',
    planning: '规划中',
    awaiting_plan_review: '规划审核',
    awaiting_compose: '准备组装上下文',
    composing: '组装上下文',
    awaiting_write: '准备写作',
    writing: '写作中',
    awaiting_review: '写作完成',
    awaiting_extract: '准备抽取',
    extracting: '抽取事实',
    awaiting_reconcile: '准备对账',
    reconciling: '对账',
    awaiting_audit: '准备审核',
    auditing: '审核中',
    awaiting_decisions: '审核结果',
    awaiting_revise: '准备 revise',
    revising: '修订中',
    applying: '提交',
    completed: '完成',
    failed: '失败',
    idle: '空闲',
  }
  return map[p] ?? p
}

export function PipelineRunDrawer({
  chapterState,
  bookbibleState,
  onResolveRevise,
  onAbort,
  onDismiss,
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
}: {
  state: RunState
  onResolveRevise: (action: 'skip' | 'run') => void
  onAbort: () => void
  onDismiss: () => void
}) {
  // Auto-dismiss on completed after 4s
  useEffect(() => {
    if (state.status === 'completed') {
      const t = window.setTimeout(onDismiss, 4000)
      return () => window.clearTimeout(t)
    }
    return
  }, [state.status, onDismiss])

  const currentIdx = PHASES_ORDER.findIndex((p) => p === state.phase)

  return (
    <aside className="pipeline-run-drawer" role="status" aria-live="polite">
      <header className="prd-header">
        <div className="prd-title">
          {state.chapter !== null && (
            <span className="prd-chapter">CH·{String(state.chapter).padStart(2, '0')}</span>
          )}
          <span className="prd-duration">{(state.durationMs / 1000).toFixed(1)}s</span>
        </div>
        <div className="prd-header-actions">
          {(state.status === 'running' || state.status === 'awaiting-revise-decision' || state.status === 'aborting') && (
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
          {(state.status === 'completed' ||
            state.status === 'errored' ||
            state.status === 'aborted') && (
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

      <StageArcChart
        kind="chapter"
        currentPhaseIndex={Math.max(0, PHASES_ORDER.findIndex((p) => p === state.phase))}
        totalPhases={PHASES_ORDER.length}
      />

      <ul className="prd-phases">
        {PHASES_ORDER.map((p, i) => {
          const isPast = i < currentIdx
          const isCurrent = p === state.phase
          return (
            <li
              key={p}
              className={`prd-phase${isPast ? ' prd-phase-done' : ''}${isCurrent ? ' prd-phase-current' : ''}`}
            >
              <span className="prd-phase-icon">
                {isPast ? (
                  <IconCheck size={11} />
                ) : isCurrent ? (
                  <span className="prd-phase-dot" />
                ) : (
                  <span className="prd-phase-pending" />
                )}
              </span>
              <span className="prd-phase-label">{phaseLabel(p)}</span>
            </li>
          )
        })}
      </ul>

      <dl className="prd-counters">
        <div>
          <dt>Prompt</dt>
          <dd>{state.tokensPrompt.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Completion</dt>
          <dd>{state.tokensCompletion.toLocaleString()}</dd>
        </div>
        <div>
          <dt>LLM calls</dt>
          <dd>{state.llmCallCount}</dd>
        </div>
        <div>
          <dt>Cost</dt>
          <dd>${state.costUsd.toFixed(4)}</dd>
        </div>
      </dl>

      <SourcesSection sources={state.sources ?? []} />

      {state.reviseGate && (
        <section
          className="prd-revise-gate"
          aria-label="Revise decision"
        >
          <h4 className="prd-revise-title">
            Audit 完成 · 共 {state.reviseGate.auditReport.totalIssues} 个 issue
          </h4>
          <ul className="prd-revise-modules">
            {state.reviseGate.auditReport.moduleResults.map((m) => (
              <li
                key={m.module}
                className={m.passed ? 'prd-mod-ok' : 'prd-mod-fail'}
              >
                <span className="prd-mod-name">{m.module}</span>
                <span className="prd-mod-count">
                  {m.passed ? '✓' : `⚠ ${m.issueCount}`}
                </span>
              </li>
            ))}
          </ul>
          {state.reviseGate.auditReport.totalIssues > 0 && (
            <ul className="prd-revise-issues">
              {state.reviseGate.auditReport.moduleResults
                .flatMap((m) => m.topIssues)
                .slice(0, 5)
                .map((iss, i) => (
                  <li key={i}>{iss}</li>
                ))}
            </ul>
          )}
          <div className="prd-revise-actions">
            <button
              className="prd-revise-skip"
              onClick={() => onResolveRevise('skip')}
            >
              跳过
            </button>
            <button
              className="prd-revise-run"
              onClick={() => onResolveRevise('run')}
            >
              运行 Revise
            </button>
          </div>
        </section>
      )}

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
        <div className="prd-error">
          <strong>错误</strong>（{state.error.phase}）: {state.error.message}
          {state.error.retriable && (
            <span className="prd-error-retriable"> · 可重试</span>
          )}
        </div>
      )}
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
        <div className="prd-error">
          <strong>错误</strong>（{state.error.phase}）: {state.error.message}
        </div>
      )}
    </aside>
  )
}
