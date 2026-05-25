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

interface ProgressItem {
  label: string
  state: 'done' | 'active' | 'todo'
  meta?: string
}

function ProgressList({ items }: { items: ProgressItem[] }) {
  return (
    <ul className="wf-list">
      {items.map((it, i) => (
        <li key={i} className={`wf-item wf-item-${it.state}`}>
          <span className="wf-icon">
            {it.state === 'done' && <IconCheck size={11} />}
            {it.state === 'active' && <span className="wf-dot-active" />}
            {it.state === 'todo' && <span className="wf-dot-todo" />}
          </span>
          <span className="wf-label">{it.label}</span>
          {it.meta && <span className="wf-meta">{it.meta}</span>}
        </li>
      ))}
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

  // Mapping the 17 runtime phases to the 4 milestones
  const MILESTONES = [
    { label: '第一稿', min: 0, max: 7 },
    { label: '节奏分析', min: 8, max: 13 },
    { label: '第三次修订', min: 14, max: 15 },
    { label: '终稿审校', min: 16, max: 16 },
  ]

  let activeIdx = currentIdx
  if (state.status === 'completed') {
    activeIdx = 16
  } else if (activeIdx === -1) {
    activeIdx = 0
  }

  const progressItems: ProgressItem[] = MILESTONES.map((m) => {
    let itemState: 'done' | 'active' | 'todo' = 'todo'
    let meta = ''

    if (activeIdx > m.max) {
      itemState = 'done'
      meta = '已完成'
    } else if (activeIdx >= m.min && activeIdx <= m.max) {
      itemState = 'active'
      meta = state.status === 'errored' ? '错误' : phaseLabel(state.phase)
    } else {
      itemState = 'todo'
    }

    return {
      label: m.label,
      state: itemState,
      meta,
    }
  })

  const progressDone = progressItems.filter((p) => p.state === 'done').length

  // Build output files dynamically based on current progress index
  const outputs: Array<{ name: string; size: string; time: string }> = []
  const currentChapter = state.chapter ?? 1
  const chStr = String(currentChapter).padStart(2, '0')

  if (activeIdx >= 3) {
    outputs.push({
      name: `chapter_${chStr}_plan.md`,
      size: '1.2 KB',
      time: '刚才',
    })
  }
  if (activeIdx >= 8) {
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
  } else if (activeIdx >= 16) {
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

  return (
    <aside className="pipeline-popover" role="status" aria-live="polite">
      <header
        className="prd-header"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: 'transparent',
          padding: '0 4px',
          border: 'none',
          marginBottom: '8px',
        }}
      >
        <div className="prd-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span
            className="prd-duration"
            style={{ font: '500 11.5px var(--font-mono)', color: 'var(--text-3)' }}
          >
            已运行 {(state.durationMs / 1000).toFixed(1)}s
          </span>
        </div>
        <div className="prd-header-actions" style={{ display: 'flex', gap: '8px' }}>
          {(state.status === 'running' || state.status === 'awaiting-revise-decision') && (
            <button
              className="prd-abort"
              onClick={onAbort}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '3px 8px',
                background: 'var(--brand-soft)',
                border: 'none',
                borderRadius: 'var(--r-pill)',
                color: 'var(--brand)',
                cursor: 'pointer',
                font: '500 10.5px var(--font-sans)',
              }}
              title="中止"
              aria-label="中止"
            >
              <IconX size={10} />
              <span>中止</span>
            </button>
          )}
          {(state.status === 'completed' ||
            state.status === 'errored' ||
            state.status === 'aborted') && (
            <button
              className="prd-dismiss"
              onClick={onDismiss}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '18px',
                height: '18px',
                background: 'transparent',
                border: 'none',
                borderRadius: '50%',
                color: 'var(--text-4)',
                cursor: 'pointer',
              }}
              title="关闭"
              aria-label="关闭"
            >
              <IconX size={12} />
            </button>
          )}
        </div>
      </header>

      <MusesChapterCard chapterNumber={`CH·${chStr}`} />

      <WorkflowSection
        title="进度"
        badge={`${progressDone}/4`}
        defaultOpen
      >
        <ProgressList items={progressItems} />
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

      <WorkflowSection title="运行参数与日志" badge={<IconSettings size={10} />}>
        <div className="tech-stats-section">
          <dl
            className="prd-counters"
            style={{
              margin: '8px 0',
              border: 'none',
              background: 'var(--surface-hover-subtle)',
              borderRadius: 'var(--r-sm)',
              padding: '8px',
            }}
          >
            <div>
              <dt style={{ color: 'var(--text-4)' }}>Prompt</dt>
              <dd style={{ color: 'var(--text-2)' }}>{state.tokensPrompt.toLocaleString()}</dd>
            </div>
            <div>
              <dt style={{ color: 'var(--text-4)' }}>Completion</dt>
              <dd style={{ color: 'var(--text-2)' }}>{state.tokensCompletion.toLocaleString()}</dd>
            </div>
            <div>
              <dt style={{ color: 'var(--text-4)' }}>LLM calls</dt>
              <dd style={{ color: 'var(--text-2)' }}>{state.llmCallCount}</dd>
            </div>
            <div>
              <dt style={{ color: 'var(--text-4)' }}>Cost</dt>
              <dd style={{ color: 'var(--text-2)' }}>${state.costUsd.toFixed(4)}</dd>
            </div>
          </dl>
          <div
            className="prd-tail"
            style={{ maxHeight: '120px', overflowY: 'auto', marginTop: '8px' }}
          >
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
          style={{ marginTop: '8px' }}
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
        <div className="prd-error" style={{ marginTop: '8px' }}>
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
