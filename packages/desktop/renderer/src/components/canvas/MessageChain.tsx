import { useState, type ReactNode } from 'react'
import type { ChatSegment } from '../../../../shared/session'
import { IconChevronDown, IconChevronRight } from '../icons'
import { OracleCard } from './OracleCard'
import { PlannerFilmCard } from './PlannerFilmCard'
import { ToolCallCard } from './ToolCallCard'

/**
 * Ship 4 · 方向 A — 统一链外壳 + 垂直时间线
 * (designs/composer-overhaul/ship4-chain-a.html).
 *
 * All non-text segments of an assistant message (thinking + toolCall) hoist
 * OUT of the inline flow into ONE borderless accordion chain rendered above
 * the text. The chain body is a pure-CSS vertical timeline: thinking = hollow
 * dot, toolCall = filled square, failed = red dot, in-flight row pulses.
 */

export type ChainSegment = Extract<ChatSegment, { kind: 'thinking' | 'toolCall' }>
type ToolCallSeg = Extract<ChatSegment, { kind: 'toolCall' }>

export interface MessageChainProps {
  /** thinking/toolCall segments only, in original message order. */
  segments: ChainSegment[]
  /** The whole assistant message is still streaming. */
  isPending: boolean
  /** The full message tail is currently a thinking/tool segment. */
  isActive?: boolean
  /** A text segment with actual content has arrived in the message. */
  hasTextContent: boolean
  onResolveToolCall?:
    | ((toolCallId: string, decision: 'approve' | 'decline', editedArgs?: unknown) => void | Promise<void>)
    | undefined
}

/** Green check glyph for a finished read-tool row (mirrors Ship 2 ToolCallCard). */
function GlyphCheck() {
  return (
    <svg
      width="12"
      height="12"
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

function GlyphFailure() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}

/** Streaming-chain head title, decided by the tail segment (what's in flight). */
function streamingTitle(last: ChainSegment): string {
  if (last.kind === 'thinking') return '正在思考…'
  if (last.readonly) {
    return last.state === 'done' ? '处理中…' : '读取中…'
  }
  if (last.state === 'pending') return '等待确认…'
  if (last.state === 'running') return '执行中…'
  return '处理中…'
}

const THINKING_CLAMP_LINES = 8

function ChainThinkingRow({ seg, active }: { seg: Extract<ChainSegment, { kind: 'thinking' }>; active: boolean }) {
  const [clamped, setClamped] = useState(true)
  const lines = seg.text === '' ? 0 : seg.text.split('\n').length
  const clampable = lines > THINKING_CLAMP_LINES
  const title = seg.title ?? (active ? '思考中' : '已推理')
  const meta =
    `${active ? '思考中' : '已思考'} · ${seg.text.length} 字` +
    (clampable ? ` · ${lines} 行` : '')

  return (
    <li className={`tl-item${active ? ' is-active' : ''}`} data-kind="thinking">
      <div className="tl-head">
        <span className="tl-title">{title}</span>
        <span className="tl-meta">{meta}</span>
      </div>
      {clampable ? (
        <div className="clamp-wrap" data-clamped={clamped}>
          <div className="tl-body">{seg.text}</div>
          <button
            type="button"
            className="expand-btn"
            onClick={() => setClamped((v) => !v)}
          >
            <span>{clamped ? '展开' : '收起'}</span>
            <IconChevronDown size={10} />
          </button>
        </div>
      ) : (
        <div className="tl-body">{seg.text}</div>
      )}
    </li>
  )
}

function ChainToolRow({
  seg,
  active,
  onResolveToolCall,
}: {
  seg: ToolCallSeg
  active: boolean
  onResolveToolCall: MessageChainProps['onResolveToolCall']
}) {
  // A done call whose result is an ERROR string gets the red timeline node.
  const failed = seg.state === 'done' && !!seg.resultText?.startsWith('ERROR')
  const cls = `tl-item${active ? ' is-active' : ''}`

  // Ship 2 read-tool call → compact row: glyph + summary + 已读取 badge.
  if (seg.readonly) {
    const busy = seg.state === 'pending' || seg.state === 'running'
    return (
      <li className={cls} data-kind="tool" {...(failed ? { 'data-failed': 'true' } : {})}>
        <div className="tl-head">
          <span className={`tl-glyph${busy ? '' : failed ? ' fail' : ' ok'}`}>
            {busy ? <span className="spin" /> : failed ? <GlyphFailure /> : <GlyphCheck />}
          </span>
          <span className="tl-title">{seg.summary}</span>
          <span className={`card-badge card-badge--${busy ? 'info' : failed ? 'fail' : 'neutral'}`}>
            {busy ? '读取中' : failed ? '读取中断' : '已读取'}
          </span>
        </div>
      </li>
    )
  }

  // Planner / oracle in flight or archived → their film cards; consent
  // (pending) and declined stay on the fully interactive ToolCallCard.
  let card: ReactNode
  if (!failed && seg.agent === 'planner' && (seg.state === 'running' || seg.state === 'done')) {
    card = <PlannerFilmCard segment={seg} />
  } else if (!failed && seg.agent === 'oracle' && (seg.state === 'running' || seg.state === 'done')) {
    card = <OracleCard segment={seg} />
  } else {
    card = (
      <ToolCallCard
        segment={seg}
        // A pending tool-call consent is the user's REQUIRED response, so it
        // must stay interactive even while the turn is `disabled` (= sending).
        // The turn is "sending" *because* it awaits this consent — gating the
        // consent buttons on `disabled` deadlocked the orchestrator (could not
        // approve -> turn never ends -> never un-disables). See Message.test.tsx.
        disabled={false}
        onApprove={() => void onResolveToolCall?.(seg.toolCallId, 'approve')}
        onEditApprove={(args) => void onResolveToolCall?.(seg.toolCallId, 'approve', args)}
        onDecline={() => void onResolveToolCall?.(seg.toolCallId, 'decline')}
      />
    )
  }
  return (
    <li className={`${cls} tl-embed`} data-kind="tool" {...(failed ? { 'data-failed': 'true' } : {})}>
      {card}
    </li>
  )
}

export function MessageChain({
  segments,
  isPending,
  isActive,
  hasTextContent,
  onResolveToolCall,
}: MessageChainProps) {
  // Manual user intent: null = follow automation; true/false = user asked.
  const [manualOpen, setManualOpen] = useState<boolean | null>(null)

  // Graceful absence: no chain segments → no chain block (no-reasoning case).
  if (segments.length === 0) return null
  const chainActive = isActive ?? isPending

  const thinkingSegs = segments.filter(
    (s): s is Extract<ChainSegment, { kind: 'thinking' }> => s.kind === 'thinking',
  )
  const toolSegs = segments.filter(
    (s): s is ToolCallSeg => s.kind === 'toolCall',
  )
  const readCount = toolSegs.filter((s) => s.readonly).length
  const thinkChars = thinkingSegs.reduce((n, s) => n + s.text.length, 0)

  // ── Expand/collapse state machine ─────────────────────────────────────
  // Automation: expanded while streaming AND no text content yet; collapse
  // once the first text arrives. A manual toggle wins over automation. A
  // pending consent (non-readonly toolCall awaiting the user) FORCES the
  // chain open — the consent gate must stay visible and interactive. A
  // completed PlannerFilmCard defaults open as well: it is a durable result,
  // not disposable tool noise. Manual collapse still wins after first render.
  const consentPending = toolSegs.some((s) => s.state === 'pending' && !s.readonly)
  const hasCompletedPlannerResult = toolSegs.some((s) =>
    s.agent === 'planner'
    && s.state === 'done'
    && !s.resultText?.startsWith('ERROR'),
  )
  const autoOpen = isPending && !hasTextContent
  const open = consentPending ? true : manualOpen ?? (autoOpen || hasCompletedPlannerResult)

  // ── Accordion chrome wording ──────────────────────────────────────────
  const last = segments[segments.length - 1]
  const title = chainActive && last ? streamingTitle(last) : null
  const doneTitle = () => {
    const parts: string[] = []
    if (thinkingSegs.length > 0) parts.push('已思考')
    if (readCount > 0) parts.push('已读取')
    if (toolSegs.length - readCount > 0) parts.push('已调用工具')
    return parts.join(' · ')
  }
  const headTitle = title ?? doneTitle()

  const subParts: string[] = []
  if (thinkingSegs.length > 0) {
    subParts.push(
      chainActive
        ? `已思考 ${thinkChars} 字`
        : thinkingSegs.length > 1
          ? `思考 ${thinkingSegs.length} 段 · ${thinkChars} 字`
          : `思考 ${thinkChars} 字`,
    )
  }
  if (toolSegs.length > 0) subParts.push(`${toolSegs.length} 步工具调用`)
  if (chainActive) subParts.push('仍在继续')

  return (
    <section className="chain" data-open={open} {...(chainActive ? { 'data-active': 'true' } : {})}>
      <button
        type="button"
        className="chain-head"
        aria-expanded={open}
        onClick={() => setManualOpen(!open)}
      >
        <span className={`chain-title${chainActive && !consentPending ? ' shimmer' : ''}`}>{headTitle}</span>
        <span className="chain-sub">{subParts.join(' · ')}</span>
        <span className="chain-chevron" aria-hidden="true">
          <IconChevronRight size={12} />
        </span>
      </button>
      <div className="chain-body">
        <div className="chain-body-inner">
          <ol className="chain-timeline">
            {segments.map((seg, i) => {
              const active =
                chainActive &&
                i === segments.length - 1 &&
                !(seg.kind === 'toolCall' && seg.state === 'pending')
              return seg.kind === 'thinking' ? (
                <ChainThinkingRow key={i} seg={seg} active={active} />
              ) : (
                <ChainToolRow
                  key={i}
                  seg={seg}
                  active={active}
                  onResolveToolCall={onResolveToolCall}
                />
              )
            })}
          </ol>
        </div>
      </div>
    </section>
  )
}
