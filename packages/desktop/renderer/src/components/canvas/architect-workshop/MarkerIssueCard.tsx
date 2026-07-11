import { useEffect, useRef, useState } from 'react'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconEdit,
  IconRetry,
  IconSparkle,
  IconWand,
  IconX,
} from '../../icons'

export type IssueStatus = 'open' | 'accepted' | 'dismissed'

export interface StreamingPreview {
  candidate: string
  status: 'streaming' | 'complete' | 'error' | 'aborted'
  error?: string
}

export interface MarkerIssueCardProps {
  issue: MarkerIssue
  status: IssueStatus
  variant: 'inline' | 'rail' | 'compact'
  disabled?: boolean
  selected?: boolean

  // Compact variant
  checked?: boolean
  onToggleChecked?: () => void
  onSelect?: () => void

  // Inline / rail variant
  onManualEdit?: () => void
  onAIRevise?: (prompt: string) => void
  onDismiss?: () => void
  onReopen?: () => void

  // Streaming preview (driven by markerRevisionReducer) — inline only
  streaming?: StreamingPreview
  onAcceptStream?: () => void
  onRejectStream?: () => void
  onRetryStream?: (prompt: string) => void
}

const SECTION_LABELS: Record<MarkerIssue['section'], string> = {
  storyFrame: '世界',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '伏笔',
}

const SEVERITY_LABELS: Record<MarkerIssue['severity'], string> = {
  block: '必改',
  warn: '建议',
  info: '提示',
}

function severityClass(sev: MarkerIssue['severity']): string {
  return `aw-marker-sev-${sev}`
}

export function MarkerIssueCard(props: MarkerIssueCardProps) {
  if (props.variant === 'compact') return <CompactCard {...props} />
  if (props.variant === 'rail') return <RailCard {...props} />
  return <InlineCard {...props} />
}

function RailCard({
  issue,
  status,
  disabled,
  selected,
  onSelect,
  onManualEdit,
  onAIRevise,
  onDismiss,
  streaming,
}: MarkerIssueCardProps) {
  const sevCls = severityClass(issue.severity)
  const isInert = status === 'accepted' || status === 'dismissed'
  const suggestion = issue.suggestion.trim()
  const streamingActive = streaming !== undefined && streaming.status === 'streaming'
  const aiActive = streaming !== undefined
  // Any non-null streaming slot (streaming/complete/error/aborted) locks
  // Rail mutation actions; selection stays open. Inline owns accept/reject/retry.
  const mutationsLocked = disabled || aiActive
  const railClassName = [
    'aw-marker-card-rail',
    sevCls,
    isInert ? 'aw-marker-inert' : '',
    selected ? 'is-selected' : '',
    aiActive ? 'is-ai-active' : '',
  ].filter(Boolean).join(' ')

  return (
    <article
      className={railClassName}
      data-issue-id={issue.id}
      data-selected={selected ? 'true' : 'false'}
      data-ai-active={aiActive ? 'true' : 'false'}
      aria-current={selected ? 'true' : undefined}
    >
      <button
        type="button"
        className="aw-marker-rail-select"
        data-rail-entry
        onClick={onSelect}
        disabled={!onSelect}
        aria-label={`${SEVERITY_LABELS[issue.severity]} · ${issue.dimension} · ${issue.description}`}
      >
        <span className="aw-marker-rail-meta">
          <span className={`aw-marker-badge ${sevCls}`}>
            {SEVERITY_LABELS[issue.severity]}
          </span>
          <span className="aw-marker-dim">{issue.dimension}</span>
        </span>
        <p className="aw-marker-desc">{issue.description}</p>
        {suggestion.length > 0 && (
          <p className="aw-marker-sugg">{suggestion}</p>
        )}
        {streamingActive && (
          <span className="aw-marker-rail-streaming" aria-hidden>改写中</span>
        )}
      </button>
      {!isInert && (
        <div className="aw-marker-rail-actions">
          <button
            type="button"
            className="aw-marker-btn"
            onClick={onManualEdit}
            disabled={mutationsLocked || !onManualEdit}
            title="手动编辑此段"
          >
            <IconEdit size={11} />
            <span>手动改</span>
          </button>
          <button
            type="button"
            className={`aw-marker-btn aw-marker-btn-primary${aiActive ? ' is-ai-active' : ''}`}
            onClick={() => {
              if (!onAIRevise || mutationsLocked) return
              onAIRevise(issue.suggestion)
            }}
            disabled={
              mutationsLocked ||
              !onAIRevise ||
              suggestion.length === 0
            }
            title="AI 辅助修改"
            data-ai-active={aiActive ? 'true' : 'false'}
          >
            <IconWand size={11} />
            <span>AI 改</span>
          </button>
          <button
            type="button"
            className="aw-marker-btn"
            onClick={onDismiss}
            disabled={mutationsLocked || !onDismiss}
            title="忽略此条建议"
          >
            <IconX size={11} />
            <span>忽略</span>
          </button>
        </div>
      )}
    </article>
  )
}

function CompactCard({
  issue,
  status,
  disabled,
  checked,
  onToggleChecked,
  onSelect,
}: MarkerIssueCardProps) {
  const sevCls = severityClass(issue.severity)
  const isInert = status === 'accepted' || status === 'dismissed'
  return (
    <button
      type="button"
      className={`aw-marker-card-compact ${sevCls}${isInert ? ' aw-marker-inert' : ''}`}
      onClick={onSelect}
      disabled={disabled}
      title={issue.description}
      aria-label={`${SEVERITY_LABELS[issue.severity]} · ${SECTION_LABELS[issue.section]} · ${issue.description}`}
    >
      {onToggleChecked && (
        <span
          role="checkbox"
          aria-checked={checked}
          tabIndex={-1}
          className={`aw-marker-check${checked ? ' is-checked' : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            if (!disabled) onToggleChecked()
          }}
        >
          {checked && <IconCheck size={9} />}
        </span>
      )}
      <span className={`aw-marker-dot ${sevCls}`} aria-hidden />
      <span className="aw-marker-section-tag">{SECTION_LABELS[issue.section]}</span>
      <span className="aw-marker-compact-desc">{issue.description}</span>
      <span className={`aw-marker-status aw-marker-status-${status}`} aria-hidden>
        {status === 'accepted' && <IconCheck size={10} />}
        {status === 'dismissed' && <IconX size={10} />}
      </span>
    </button>
  )
}

function InlineCard({
  issue,
  status,
  disabled,
  selected,
  onManualEdit,
  onAIRevise,
  onDismiss,
  onReopen,
  streaming,
  onAcceptStream,
  onRejectStream,
  onRetryStream,
}: MarkerIssueCardProps) {
  const sevCls = severityClass(issue.severity)
  const [suggestionOpen, setSuggestionOpen] = useState(false)
  const [promptOpen, setPromptOpen] = useState(false)
  const [promptValue, setPromptValue] = useState(issue.suggestion)
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const reopenRef = useRef<HTMLButtonElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const prevStatusRef = useRef(status)

  useEffect(() => {
    if (promptOpen) promptRef.current?.focus()
  }, [promptOpen])

  useEffect(() => {
    if (streaming) setPromptOpen(false)
  }, [streaming?.status])

  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = status
    if (prev === status) return
    if (status === 'dismissed' && onReopen) {
      reopenRef.current?.focus({ preventScroll: true })
    } else if (prev === 'dismissed' && status === 'open') {
      const btn = actionsRef.current?.querySelector('button')
      btn?.focus({ preventScroll: true })
    }
  }, [status, onReopen])

  const isInert = status === 'accepted' || status === 'dismissed'
  const showStreaming = streaming !== undefined

  return (
    <div
      className={`aw-marker-card ${sevCls}${isInert ? ' aw-marker-inert' : ''}${showStreaming ? ' aw-marker-has-stream' : ''}${selected ? ' is-selected' : ''}`}
      role="region"
      aria-label={`${SEVERITY_LABELS[issue.severity]} · ${issue.dimension}`}
      data-selected={selected ? 'true' : 'false'}
      data-ai-active={showStreaming ? 'true' : 'false'}
      aria-current={selected ? 'true' : undefined}
    >
      <header className="aw-marker-head">
        <span className={`aw-marker-badge ${sevCls}`}>
          {issue.severity === 'block' ? (
            <IconAlertTriangle size={11} />
          ) : issue.severity === 'warn' ? (
            <IconSparkle size={11} />
          ) : (
            <IconSparkle size={11} />
          )}
          <span>{SEVERITY_LABELS[issue.severity]}</span>
        </span>
        <span className="aw-marker-dim">{issue.dimension}</span>
        <span className="aw-marker-section-tag">{SECTION_LABELS[issue.section]}</span>
        {isInert && (
          <span className={`aw-marker-status aw-marker-status-${status}`}>
            {status === 'accepted' ? (
              <>
                <IconCheck size={10} /> 已采纳
              </>
            ) : (
              <>
                <IconX size={10} /> 已忽略
              </>
            )}
          </span>
        )}
      </header>

      <p className="aw-marker-desc">{issue.description}</p>

      <button
        type="button"
        className="aw-marker-sugg-toggle"
        aria-expanded={suggestionOpen}
        onClick={() => setSuggestionOpen((v) => !v)}
      >
        {suggestionOpen ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
        <span>修改建议</span>
      </button>
      {suggestionOpen && (
        <p className="aw-marker-sugg">{issue.suggestion}</p>
      )}

      {showStreaming && (
        <>
          <div className="aw-marker-stream">
            <span className="aw-marker-stream-old">{issue.evidence}</span>
            <span className="aw-marker-stream-new">{streaming!.candidate}</span>
            {streaming!.status === 'streaming' && (
              <span className="aw-marker-stream-cursor" aria-hidden />
            )}
            {/* Only render the error line for genuine failures. Aborted
                is user-initiated so it shouldn't read as a system error
                (the sr-only announcement + retry/cancel bar are enough). */}
            {streaming!.status === 'error' && (
              <span className="aw-marker-stream-error">
                {streaming!.error ?? '生成失败'}
              </span>
            )}
          </div>
          {/* U5: announce only the streaming status transitions, not the
              candidate text — broadcasting the streamed text would spam
              screen readers character-by-character. */}
          <span className="aw-sr-only" aria-live="polite" aria-atomic="true">
            {streaming!.status === 'streaming'
              ? '改写中'
              : streaming!.status === 'complete'
                ? '改写完成，请确认是否采纳'
                : streaming!.status === 'aborted'
                  ? '改写已取消'
                  : streaming!.status === 'error'
                    ? `改写失败${streaming!.error ? '：' + streaming!.error : ''}`
                    : ''}
          </span>
        </>
      )}

      {!isInert && !showStreaming && !promptOpen && (
        <div className="aw-marker-actions" ref={actionsRef}>
          <button
            type="button"
            className="aw-marker-btn"
            onClick={onManualEdit}
            disabled={disabled}
            title="手动编辑此段"
          >
            <IconEdit size={11} />
            <span>手动改</span>
          </button>
          <button
            type="button"
            className="aw-marker-btn aw-marker-btn-primary"
            onClick={() => setPromptOpen(true)}
            disabled={disabled || !onAIRevise}
            title="AI 辅助修改"
          >
            <IconWand size={11} />
            <span>AI 改</span>
          </button>
          <button
            type="button"
            className="aw-marker-btn"
            onClick={onDismiss}
            disabled={disabled}
            title="忽略此条建议"
          >
            <IconX size={11} />
            <span>忽略</span>
          </button>
        </div>
      )}

      {!isInert && !showStreaming && promptOpen && (
        <div className="aw-marker-prompt">
          <textarea
            ref={promptRef}
            className="aw-marker-prompt-input"
            value={promptValue}
            onChange={(e) => setPromptValue(e.target.value)}
            placeholder="改写指令（可编辑）"
            rows={3}
            disabled={disabled}
          />
          <div className="aw-marker-prompt-actions">
            <button
              type="button"
              className="aw-marker-btn"
              onClick={() => {
                setPromptOpen(false)
                setPromptValue(issue.suggestion)
              }}
              disabled={disabled}
            >
              取消
            </button>
            <button
              type="button"
              className="aw-marker-btn aw-marker-btn-primary"
              onClick={() => {
                if (!onAIRevise) return
                onAIRevise(promptValue.trim() || issue.suggestion)
              }}
              disabled={disabled || !onAIRevise || promptValue.trim().length === 0}
            >
              <IconWand size={11} />
              <span>开始改写</span>
            </button>
          </div>
        </div>
      )}

      {/* U4: accept is only valid when the stream landed cleanly. Aborted
          (user cancelled mid-flight) and error (transport / model failed)
          both get the retry-or-cancel bar instead. */}
      {showStreaming && streaming!.status === 'complete' && (
        <div className="aw-marker-actions aw-marker-actions-stream">
          <button
            type="button"
            className="aw-marker-btn aw-marker-btn-accept"
            onClick={onAcceptStream}
            disabled={disabled || !onAcceptStream}
          >
            <IconCheck size={11} />
            <span>采纳</span>
          </button>
          <button
            type="button"
            className="aw-marker-btn"
            onClick={onRejectStream}
            disabled={disabled || !onRejectStream}
          >
            <IconX size={11} />
            <span>拒绝</span>
          </button>
          <button
            type="button"
            className="aw-marker-btn"
            onClick={() => {
              if (!onRetryStream) return
              onRetryStream(promptValue.trim() || issue.suggestion)
            }}
            disabled={disabled || !onRetryStream}
          >
            <IconRetry size={11} />
            <span>重试</span>
          </button>
        </div>
      )}

      {showStreaming &&
        (streaming!.status === 'error' || streaming!.status === 'aborted') && (
        <div className="aw-marker-actions aw-marker-actions-stream">
          <button
            type="button"
            className="aw-marker-btn"
            onClick={onRejectStream}
            disabled={disabled || !onRejectStream}
          >
            <span>取消</span>
          </button>
          <button
            type="button"
            className="aw-marker-btn aw-marker-btn-primary"
            onClick={() => {
              if (!onRetryStream) return
              onRetryStream(promptValue.trim() || issue.suggestion)
            }}
            disabled={disabled || !onRetryStream}
          >
            <IconRetry size={11} />
            <span>重试</span>
          </button>
        </div>
      )}

      {isInert && onReopen && (
        <div className="aw-marker-actions">
          <button
            ref={reopenRef}
            type="button"
            className="aw-marker-btn"
            onClick={onReopen}
            disabled={disabled}
            title="重新打开此条建议"
          >
            <span>重新打开</span>
          </button>
        </div>
      )}
    </div>
  )
}
