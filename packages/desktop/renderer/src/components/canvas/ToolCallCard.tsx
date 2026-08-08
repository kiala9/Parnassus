import { useState } from 'react'
import type { ChatSegment, ToolCallChecklistItem } from '../../../../shared/session'

type ToolCallSegment = Extract<ChatSegment, { kind: 'toolCall' }>

export interface ToolCallCardProps {
  segment: ToolCallSegment
  disabled?: boolean
  onApprove: () => void
  onEditApprove: (args: unknown) => void
  onDecline: () => void
}

/** Oracle pending consent: show research track, default agents, quota warning. */
function OracleConsentSummary({ args }: { args: unknown }) {
  const preview =
    args && typeof args === 'object' && args !== null && 'consentPreview' in args
      ? (args as {
          consentPreview?: {
            track?: string
            agentCount?: number
            quotaWarning?: string
            summary?: string
          }
        }).consentPreview
      : undefined
  const track = preview?.track ?? 'xAI 联网研究（网页检索 · 多智能体）'
  const agentCount = preview?.agentCount ?? 4
  const quota =
    preview?.quotaWarning
    ?? '扫榜会调用联网检索与多个智能体，可能快速消耗 xAI 额度；请确认后再运行。'
  const summary = preview?.summary
  return (
    <div className="tc-oracle-consent" data-testid="oracle-consent-preview">
      <div>
        研究轨：<b>{track}</b>
      </div>
      <div>
        默认智能体：<b>{agentCount}</b>
      </div>
      <div className="tc-oracle-quota">{quota}</div>
      {summary ? <div className="tc-oracle-sum">{summary}</div> : null}
    </div>
  )
}

/** Sparkle glyph for a proposed agent dispatch (pending state). */
function GlyphSparkle() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 3v4M3 5h4M6 17v4M4 19h4" />
      <path d="M13 3l3.5 8.5L21 13l-8.5 3.5L9 21l-3.5-8.5L1 9l8.5-3.5z" opacity={0.5} />
    </svg>
  )
}

/** Muted skip glyph for a declined dispatch (the user said "不用"). */
function GlyphSkip() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </svg>
  )
}

/** Check glyph for a completed dispatch (done state). */
function GlyphCheck() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

/**
 * Derive a per-chapter checklist from a planner `chapterRange` arg
 * ("51" | "51-55" | "51–55"). The orchestrator engine dispatches the whole
 * range in one call (no per-chapter progress events), so these items are a
 * preview of the work, not live progress. Returns [] for anything unparseable
 * or for non-planner tools.
 */
function deriveChapterNumbers(args: unknown): number[] {
  const range = (args as { chapterRange?: unknown } | null)?.chapterRange
  if (typeof range !== 'string') return []
  const span = range.match(/^\s*(\d+)\s*[-–—~到]\s*(\d+)\s*$/)
  if (span) {
    const a = Number(span[1])
    const b = Number(span[2])
    if (a >= 1 && a <= b && b - a + 1 <= 12) {
      return Array.from({ length: b - a + 1 }, (_, i) => a + i)
    }
    return []
  }
  const single = range.match(/^\s*(\d+)\s*$/)
  return single ? [Number(single[1])] : []
}

export function checklistFor(segment: ToolCallSegment): ToolCallChecklistItem[] {
  if (segment.items && segment.items.length > 0) return segment.items
  if (segment.agent !== 'planner') return []
  const itemState: ToolCallChecklistItem['state'] = segment.state === 'done' ? 'done' : 'pending'
  return deriveChapterNumbers(segment.args).map((n) => ({
    label: `第 ${n} 章 细纲`,
    state: itemState,
  }))
}

const TAG_BY_STATE: Record<ToolCallSegment['state'], string> = {
  pending: '需你同意',
  running: '执行中',
  done: '已存档',
  declined: '已跳过',
}

const BADGE_BY_STATE: Record<ToolCallSegment['state'], 'info' | 'neutral'> = {
  pending: 'info',
  running: 'info',
  done: 'neutral',
  declined: 'neutral',
}

export function ToolCallCard({
  segment,
  disabled = false,
  onApprove,
  onEditApprove,
  onDecline,
}: ToolCallCardProps) {
  const { agent, summary, state } = segment
  const agentLabel = agent === 'oracle' ? '市场神谕' : agent
  const planArgs = segment.args as { chapterRange?: string; brief?: string } | null
  const editable = agent === 'planner'

  const [editing, setEditing] = useState(false)
  const [chapterRange, setChapterRange] = useState(planArgs?.chapterRange ?? '')
  const [brief, setBrief] = useState(planArgs?.brief ?? '')
  const failed = state === 'done' && !!segment.resultText?.startsWith('ERROR')

  // Ship 2: a consent-free read-tool call renders compact — auto-done, no
  // consent summary or action buttons (consent is meaningless for it).
  if (segment.readonly) {
    const active = state === 'pending' || state === 'running'
    return (
      <div
        className={`toolcard readonly${active ? ' running' : failed ? ' done failed' : ' done'}`}
        data-state={state}
        {...(failed ? { 'data-failed': 'true' } : {})}
      >
        <div className="tc-head">
          <span className={`tc-glyph${active ? '' : failed ? ' fail' : ' ok'}`}>
            {active ? <span className="spin" /> : failed ? <GlyphSkip /> : <GlyphCheck />}
          </span>
          <span className="tc-title">{summary}</span>
          <span className="tc-tag-slot">
            <span className={`card-badge card-badge--${active ? 'info' : failed ? 'fail' : 'neutral'}`}>
              {active ? '读取中' : failed ? '读取中断' : '已读取'}
            </span>
          </span>
        </div>
      </div>
    )
  }

  const items = checklistFor(segment)

  const title =
    state === 'pending' ? (
      <>
        调用 <span className="agent">{agentLabel}</span> · {summary}
      </>
    ) : state === 'running' ? (
      <>
        <span className="agent">{agentLabel}</span> 生成中
      </>
    ) : state === 'done' ? (
      failed ? (
        <>
          <span className="agent">{agentLabel}</span> 中断 · {summary}
        </>
      ) : (
        <>
          <span className="agent">{agentLabel}</span> 完成 · {summary}
        </>
      )
    ) : (
      <>
        <span className="agent">{agentLabel}</span> · 已跳过
      </>
    )

  const stateClass =
    state === 'running' ? ' running' : state === 'done' ? ` done${failed ? ' failed' : ''}` : state === 'declined' ? ' declined' : ''

  return (
    <div className={`toolcard${stateClass}`} data-state={state} {...(failed ? { 'data-failed': 'true' } : {})}>
      <div className="tc-head">
        <span className={`tc-glyph${state === 'done' ? failed ? ' fail' : ' ok' : ''}`}>
          {state === 'running' ? (
            <span className="spin" />
          ) : state === 'done' ? (
            failed ? <GlyphSkip /> : <GlyphCheck />
          ) : state === 'declined' ? (
            <GlyphSkip />
          ) : (
            <GlyphSparkle />
          )}
        </span>
        <span className="tc-title">{title}</span>
        <span className="tc-tag-slot">
          <span className={`card-badge card-badge--${failed ? 'fail' : BADGE_BY_STATE[state]}`}>
            {failed ? '运行中断' : TAG_BY_STATE[state]}
          </span>
        </span>
      </div>

      {state === 'pending' && (
        <div className="tc-summary" data-testid="tc-consent-summary">
          {agent === 'planner' ? (
            <>
              把这场 brainstorm 落成正式 outline，<b>将逐章生成</b>
              （存档后跑到这几章自动跳过 planner、直进 composer）：
            </>
          ) : agent === 'oracle' ? (
            <OracleConsentSummary args={segment.args} />
          ) : (
            <>对目标跑一遍审稿，产出结构化批注。</>
          )}
        </div>
      )}

      {items.length > 0 && (
        <ul className="tc-todo">
          {items.map((item, i) => {
            // A staged chapter links to its synthetic planning run in the
            // transcript; 查看 fires a decoupled window event a RunTabsProvider
            // bridge turns into openRun (cf. parnassus:open-side-chat).
            const openable = item.state === 'done' && !!item.runId
            return (
              <li
                key={i}
                className={`${item.state === 'done' ? 'done' : item.state === 'doing' ? 'doing' : ''}${openable ? ' openable' : ''}`}
              >
                {item.label}
                {openable && (
                  <button
                    type="button"
                    className="tc-link"
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent('parnassus:open-run', {
                          detail: { runId: item.runId, chapter: item.chapter },
                        }),
                      )
                    }
                  >
                    查看 ›
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {state === 'pending' && editing && (
        <div className="tc-edit">
          <label className="tc-edit-row">
            <span className="k">chapterRange</span>
            <input
              aria-label="chapterRange"
              className="tc-edit-input"
              value={chapterRange}
              disabled={disabled}
              onChange={(e) => setChapterRange(e.target.value)}
            />
          </label>
          <label className="tc-edit-row">
            <span className="k">brief</span>
            <textarea
              aria-label="brief"
              className="tc-edit-textarea"
              value={brief}
              disabled={disabled}
              onChange={(e) => setBrief(e.target.value)}
            />
          </label>
        </div>
      )}

      {state === 'pending' && !editing && planArgs?.brief && (
        <div className="tc-args">
          <span className="k">brief</span> = {planArgs.brief}
        </div>
      )}

      {state === 'pending' && (
        <div className="tc-actions">
          {editing ? (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={disabled}
                onClick={() => onEditApprove({ chapterRange, brief })}
              >
                确认修改并执行
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={disabled}
                onClick={() => setEditing(false)}
              >
                取消
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={disabled}
                onClick={onApprove}
              >
                同意并执行
              </button>
              {editable && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={disabled}
                  onClick={() => setEditing(true)}
                >
                  改参数
                </button>
              )}
              <button
                type="button"
                className="btn btn-quiet"
                disabled={disabled}
                onClick={onDecline}
              >
                不用
              </button>
              <span className="tc-hint">和现在聊天一样，点头它才动</span>
            </>
          )}
        </div>
      )}

      {state === 'done' && failed && (
        <div className="tc-done-foot">运行中断 · {segment.resultText?.replace(/^ERROR:\s*/, '')}</div>
      )}

      {state === 'done' && agent === 'planner' && !failed && (
        <div className="tc-done-foot">细纲已存档 · 之后跑到这几章自动认领（直进 composer）</div>
      )}
    </div>
  )
}
