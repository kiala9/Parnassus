import { useEffect, useState, type ReactNode } from 'react'
import type { RunState } from '../../hooks/use-begin-chapter'
import type { BookBibleRunState } from '../../hooks/use-bookbible-run'
import {
  IconCheck,
  IconSparkle,
  IconX,
  IconChevronDown,
  IconChevronRight,
  IconFileText,
  IconSettings,
} from '../icons'
import { MusesChapterCard } from '../overlays/MusesChapterCard'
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

interface WorkflowSectionProps {
  title: string
  badge?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}

function WorkflowSection({ title, badge, defaultOpen = false, children }: WorkflowSectionProps) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="rws-section">
      <button className="rws-section-header" onClick={() => setOpen((o) => !o)}>
        <span className="rws-section-chevron">
          {open ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
        </span>
        <span className="rws-section-title">{title}</span>
        {badge && <span className="rws-section-badge">{badge}</span>}
      </button>
      {open && <div className="rws-section-body">{children}</div>}
    </div>
  )
}

interface ProgressListProps {
  state: RunState
  currentIdx: number
}

function ProgressList({ state, currentIdx }: ProgressListProps) {
  return (
    <ul className="wf-list" style={{ maxHeight: '220px', overflowY: 'auto' }}>
      {PHASES_ORDER.map((p, i) => {
        const isPast = i < currentIdx
        const isCurrent = p === state.phase
        const itemState = isPast ? 'done' : isCurrent ? 'active' : 'todo'
        return (
          <li key={p} className={`wf-item wf-item-${itemState}`}>
            <span className="wf-icon">
              {itemState === 'done' && <IconCheck size={11} />}
              {itemState === 'active' && <span className="wf-dot-active" />}
              {itemState === 'todo' && <span className="wf-dot-todo" />}
            </span>
            <span className="wf-label">{phaseLabel(p)}</span>
            {isCurrent && (
              <span className="wf-meta">
                {state.status === 'errored' ? '错误' : '运行中'}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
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

  // Build output files dynamically based on current progress index
  const outputs: Array<{ name: string; size: string; time: string }> = []
  const currentChapter = state.chapter ?? 1
  const chStr = String(currentChapter).padStart(2, '0')

  if (currentIdx >= 3) {
    outputs.push({
      name: `chapter_${chStr}_plan.md`,
      size: '1.2 KB',
      time: '刚才',
    })
  }
  if (currentIdx >= 8) {
    outputs.push({
      name: `chapter_${chStr}_draft.md`,
      size: '12.4 KB',
      time: '刚才',
    })
  }
  if (state.chapterPath) {
    const fileName = state.chapterPath.split(/[/\\]/).pop() ?? `chapter_${chStr}_final.md`
    outputs.push({
      name: fileName,
      size: '12.8 KB',
      time: '刚才',
    })
  } else if (state.status === 'completed') {
    outputs.push({
      name: `chapter_${chStr}_final.md`,
      size: '12.8 KB',
      time: '刚才',
    })
  }

  if (outputs.length === 0) {
    outputs.push({
      name: `chapter_${chStr}_final.md`,
      size: '--',
      time: '待生成',
    })
  }

  // Build sources dynamically
  const sources = [
    { tag: '大纲', name: `卷一：沉默的列车 · 第 ${currentChapter} 章细纲` },
    {
      tag: '上下文',
      name:
        currentChapter > 1
          ? `CH·${String(currentChapter - 1).padStart(2, '0')} 飞驰的记忆（正文）`
          : '无前章上下文',
    },
    { tag: '文风', name: '起点精选 · 悬疑冷峻风格模板' },
  ]

  // Calculated completed phase count
  const completedPhases = Math.max(0, currentIdx)
  const totalPhases = PHASES_ORDER.length

  return (
    <aside className="pipeline-popover" role="status" aria-live="polite">
      <header className="prd-header">
        <div className="prd-title">
          <span className="prd-duration">{(state.durationMs / 1000).toFixed(1)}s</span>
        </div>
        <div className="prd-header-actions">
          {(state.status === 'running' || state.status === 'awaiting-revise-decision') && (
            <button
              className="prd-abort"
              onClick={onAbort}
              title="中止"
              aria-label="中止"
            >
              <IconX size={11} />
              <span className="prd-abort-label">中止</span>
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

      <MusesChapterCard chapterNumber={`CH·${chStr}`} />

      <WorkflowSection
        title="进度"
        badge={`${completedPhases}/${totalPhases}`}
        defaultOpen
      >
        <ProgressList state={state} currentIdx={currentIdx} />
      </WorkflowSection>

      <WorkflowSection title="输出" badge={String(outputs.length)}>
        <ul className="out-list">
          {outputs.map((it, i) => (
            <li key={i} className="out-item">
              <span className="out-icon">
                <IconFileText size={12} />
              </span>
              <div className="out-body">
                <span className="out-name">{it.name}</span>
                <span className="out-meta">
                  {it.size} · {it.time}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </WorkflowSection>

      <WorkflowSection title="来源" badge={String(sources.length)}>
        <ul className="src-list">
          {sources.map((it, i) => (
            <li key={i} className="src-item">
              <span className="src-tag">{it.tag}</span>
              <span className="src-name">{it.name}</span>
            </li>
          ))}
        </ul>
      </WorkflowSection>

      <WorkflowSection title="技术参数与日志" badge={<IconSettings size={10} />}>
        <div className="tech-stats-section">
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
        </div>
      </WorkflowSection>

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

      {state.error && (
        <div className="prd-error">
          <strong>错误</strong>（{state.error.phase}）: {state.error.message}
          {state.error.retriable && <span className="prd-error-retriable"> · 可重试</span>}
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
