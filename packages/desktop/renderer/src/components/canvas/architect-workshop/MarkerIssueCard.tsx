import { useEffect, useRef, useState } from 'react'
import type {
  BookBibleRevisionPhase,
  MarkerIssue,
} from '../../../../../shared/ipc-contract'
import {
  IconCheck,
  IconEdit,
  IconWand,
  IconX,
} from '../../icons'

export type IssueStatus = 'open' | 'accepted' | 'dismissed'
export type RevisionTerminalPhase = Exclude<BookBibleRevisionPhase, 'running' | 'reviewing'>

export interface MarkerIssueCardProps {
  issue: MarkerIssue
  status: IssueStatus
  variant: 'inline' | 'floating' | 'rail' | 'compact'
  disabled?: boolean
  selected?: boolean

  // Compact variant
  checked?: boolean
  onToggleChecked?: () => void
  onSelect?: () => void

  // Inline / rail variant
  onManualEdit?: () => void
  onAIRevise?: (prompt?: string) => void
  onAIRetry?: () => void
  onDismiss?: () => void
  onReopen?: () => void

  // Shared AI-active projection (any non-null streaming slot for this issue)
  aiActive?: boolean
  aiUnavailableReason?: string
  /** Hook/volume semantic location fail-closed notice (e.g. 位置不可用). */
  locationUnavailableReason?: string
  revisionStatus?: { phase: RevisionTerminalPhase; reason?: string }
}

const SECTION_LABELS: Record<MarkerIssue['section'], string> = {
  synopsis: '简介',
  storyFrame: '世界',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  codexEntries: 'Codex',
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
  return <InlineCard {...props} floating={props.variant === 'floating'} />
}

function RailCard({
  issue,
  status,
  disabled,
  selected,
  onSelect,
  onManualEdit,
  onAIRevise,
  onAIRetry,
  onDismiss,
  onReopen,
  aiActive = false,
  aiUnavailableReason,
  locationUnavailableReason,
  revisionStatus,
}: MarkerIssueCardProps) {
  const sevCls = severityClass(issue.severity)
  const isInert = status === 'accepted' || status === 'dismissed'
  const canLocate = !isInert && Boolean(onSelect)
  const suggestion = issue.suggestion.trim()
  // Any non-null streaming slot (streaming/complete/error/aborted) locks
  // Rail mutation actions; selection stays open. Target slot owns accept/reject/retry.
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
      data-status={status}
      aria-current={selected ? 'true' : undefined}
    >
      <button
        type="button"
        className="aw-marker-rail-select"
        data-rail-entry
        onClick={canLocate ? onSelect : undefined}
        disabled={!canLocate}
        aria-label={`${SEVERITY_LABELS[issue.severity]} · ${issue.dimension} · ${issue.description}`}
      >
        <span className="aw-marker-rail-meta">
          <span className={`aw-marker-badge ${sevCls}`}>
            {SEVERITY_LABELS[issue.severity]}
          </span>
          <span className="aw-marker-dim">{issue.dimension}</span>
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
        </span>
        <p className="aw-marker-desc">{issue.description}</p>
        {suggestion.length > 0 && (
          <p className="aw-marker-sugg">{suggestion}</p>
        )}
        {locationUnavailableReason && (
          <p className="aw-marker-location-unavailable" role="status">
            {locationUnavailableReason}
          </p>
        )}
        {/* Running/reviewing owns the footer progress row; keep terminal copy here. */}
        {revisionStatus && !aiActive && (
          <RevisionStatusLine
            aiActive={false}
            status={revisionStatus}
          />
        )}
        {aiUnavailableReason && (
          <p className="aw-marker-revision-note">{aiUnavailableReason}</p>
        )}
      </button>
      {!isInert && aiActive && <AiRunningProgressRow />}
      {!isInert && !aiActive && (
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
            className="aw-marker-btn aw-marker-btn-primary"
            onClick={() => {
              if (mutationsLocked) return
              if (revisionStatus) onAIRetry?.()
              else onAIRevise?.()
            }}
            disabled={
              mutationsLocked ||
              Boolean(locationUnavailableReason) ||
              (revisionStatus ? !onAIRetry : !onAIRevise)
            }
            title={
              aiUnavailableReason
              ?? locationUnavailableReason
              ?? (revisionStatus?.reason?.trim()
                ? revisionStatus.reason
                : (revisionStatus ? '重试改写' : 'AI 辅助修改'))
            }
          >
            <IconWand size={11} />
            <span>{revisionStatus ? '重试' : 'AI 改'}</span>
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
      {status === 'dismissed' && onReopen && (
        <div className="aw-marker-rail-actions">
          <button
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
  locationUnavailableReason,
}: MarkerIssueCardProps) {
  const sevCls = severityClass(issue.severity)
  const isInert = status === 'accepted' || status === 'dismissed'
  const locateDisabled = Boolean(locationUnavailableReason) || !onSelect
  return (
    <button
      type="button"
      className={`aw-marker-card-compact ${sevCls}${isInert ? ' aw-marker-inert' : ''}${locationUnavailableReason ? ' is-location-unavailable' : ''}`}
      onClick={onSelect}
      disabled={disabled || locateDisabled}
      title={locationUnavailableReason ?? issue.description}
      aria-label={`${SEVERITY_LABELS[issue.severity]} · ${SECTION_LABELS[issue.section]} · ${issue.description}${locationUnavailableReason ? ` · ${locationUnavailableReason}` : ''}`}
    >
      {onToggleChecked && (
        <span
          role="checkbox"
          aria-label="选择此项"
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
      {locationUnavailableReason && (
        <span className="aw-marker-location-unavailable aw-marker-location-unavailable--compact">
          {locationUnavailableReason}
        </span>
      )}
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
  onAIRetry,
  onDismiss,
  onReopen,
  aiActive = false,
  aiUnavailableReason,
  locationUnavailableReason,
  revisionStatus,
  floating = false,
}: MarkerIssueCardProps & { floating?: boolean }) {
  const sevCls = severityClass(issue.severity)
  const suggestion = issue.suggestion.trim()
  const [promptOpen, setPromptOpen] = useState(false)
  const [promptValue, setPromptValue] = useState('')
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const reopenRef = useRef<HTMLButtonElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const prevStatusRef = useRef(status)

  useEffect(() => {
    if (promptOpen) promptRef.current?.focus()
  }, [promptOpen])

  useEffect(() => {
    if (aiActive) setPromptOpen(false)
  }, [aiActive])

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
  const transientTabIndex = floating ? -1 : undefined

  return (
    <div
      className={`aw-marker-card${floating ? ' aw-marker-card-floating' : ''} ${sevCls}${isInert ? ' aw-marker-inert' : ''}${selected ? ' is-selected' : ''}`}
      role="region"
      aria-label={`${SEVERITY_LABELS[issue.severity]} · ${issue.dimension}`}
      data-floating={floating ? 'true' : undefined}
      data-selected={selected ? 'true' : 'false'}
      data-ai-active={aiActive ? 'true' : 'false'}
      aria-current={selected ? 'true' : undefined}
    >
      <header className="aw-marker-head">
        <span className={`aw-marker-badge ${sevCls}`}>
          <span>{SEVERITY_LABELS[issue.severity]}</span>
        </span>
        <span className="aw-marker-dim">{issue.dimension}</span>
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

      {issue.suggestion.trim() !== '' && (
        <p className="aw-marker-sugg">{issue.suggestion}</p>
      )}

      {locationUnavailableReason && (
        <p className="aw-marker-location-unavailable" role="status">
          {locationUnavailableReason}
        </p>
      )}

      {/* Floating running state owns the action-row slot (§4.5.10); keep the
          compact status line for inline/non-floating and for terminals. */}
      {((aiActive && !floating) || revisionStatus) && (
        <RevisionStatusLine
          aiActive={aiActive && !floating}
          {...(revisionStatus ? { status: revisionStatus } : {})}
        />
      )}
      {aiUnavailableReason && (
        <p className="aw-marker-revision-note">{aiUnavailableReason}</p>
      )}

      {!isInert && floating && aiActive && <AiRunningProgressRow />}

      {!isInert && !aiActive && !promptOpen && (
        <div className="aw-marker-actions" ref={actionsRef}>
          <button
            type="button"
            className="aw-marker-btn"
            tabIndex={transientTabIndex}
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
            tabIndex={transientTabIndex}
            onClick={() => {
              if (revisionStatus) {
                onAIRetry?.()
                return
              }
              if (floating) {
                onAIRevise?.()
                return
              }
              setPromptOpen(true)
            }}
            disabled={
              disabled ||
              Boolean(locationUnavailableReason) ||
              (revisionStatus
                ? !onAIRetry
                : !onAIRevise)
            }
            title={
              aiUnavailableReason
              ?? locationUnavailableReason
              ?? (revisionStatus?.reason?.trim()
                ? revisionStatus.reason
                : (revisionStatus ? '重试改写' : 'AI 辅助修改'))
            }
          >
            <IconWand size={11} />
            <span>{revisionStatus ? '重试' : 'AI 改'}</span>
          </button>
          <button
            type="button"
            className="aw-marker-btn"
            tabIndex={transientTabIndex}
            onClick={onDismiss}
            disabled={disabled}
            title="忽略此条建议"
          >
            <IconX size={11} />
            <span>忽略</span>
          </button>
        </div>
      )}

      {!isInert && !aiActive && !revisionStatus && promptOpen && (
        <div className="aw-marker-prompt">
          <textarea
            ref={promptRef}
            className="aw-marker-prompt-input"
            tabIndex={transientTabIndex}
            value={promptValue}
            onChange={(e) => setPromptValue(e.target.value)}
            placeholder="可选：补充修改要求"
            rows={3}
            disabled={disabled}
          />
          <div className="aw-marker-prompt-actions">
            <button
              type="button"
              className="aw-marker-btn"
              tabIndex={transientTabIndex}
              onClick={() => {
                setPromptOpen(false)
                setPromptValue('')
              }}
              disabled={disabled}
            >
              取消
            </button>
            <button
              type="button"
              className="aw-marker-btn aw-marker-btn-primary"
              tabIndex={transientTabIndex}
              onClick={() => {
                if (!onAIRevise) return
                const instruction = promptValue.trim()
                onAIRevise(instruction.length > 0 ? instruction : undefined)
              }}
              disabled={disabled || !onAIRevise}
            >
              <IconWand size={11} />
              <span>开始改写</span>
            </button>
          </div>
        </div>
      )}

      {status === 'dismissed' && onReopen && (
        <div className="aw-marker-actions">
          <button
            ref={reopenRef}
            type="button"
            className="aw-marker-btn"
            tabIndex={transientTabIndex}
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

function AiRunningProgressRow(): JSX.Element {
  return (
    <div
      className="aw-marker-ai-progress"
      role="status"
      aria-live="polite"
      data-ai-progress="true"
    >
      <span className="aw-spinner aw-spinner-sm" aria-hidden="true" />
      <span>AI 正在定位并修改</span>
    </div>
  )
}

function RevisionStatusLine({
  aiActive,
  status,
}: {
  aiActive: boolean
  status?: { phase: RevisionTerminalPhase; reason?: string }
}) {
  if (aiActive) {
    return <p className="aw-marker-revision-status is-active">AI 正在定位并修改</p>
  }
  if (!status) return null
  const label = ({
    no_change: '无改动',
    failed: '改写失败',
    aborted: '改写已取消',
    conflict: '正文已变化',
  } satisfies Record<RevisionTerminalPhase, string>)[status.phase]
  // Prefer the real session.reason (e.g. LIVE_REANCHOR_*) — never hardcode
  // a fake conflict blurb that hides the actual failure.
  const reason = status.reason?.trim() ? status.reason : undefined
  return (
    <p className={`aw-marker-revision-status is-${status.phase}`}>
      <strong>{label}</strong>
      {reason ? <span>{reason}</span> : null}
    </p>
  )
}
