import { useEffect, useRef, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { InlineSideChat } from './InlineSideChat'
import { MessageActions } from './MessageActions'
import { ThinkingBlock } from './ThinkingBlock'
import { PlannerFilmCard } from './PlannerFilmCard'
import { OracleCard } from './OracleCard'
import { ToolCallCard } from './ToolCallCard'
import type { ChatMessage, ChatMessageMetadata, ChatSegment } from '../../../../shared/session'

export interface MessageProps {
  msg: ChatMessage
  time?: string
  messageGroups?: Map<string, ChatMessage[]>
  isLastAssistant?: boolean
  disabled?: boolean
  onRetry?: (() => void | Promise<void>) | undefined
  onRewind?: (() => void | Promise<void>) | undefined
  onEdit?: ((newContent: string, metadata?: ChatMessageMetadata) => Promise<void>) | undefined
  onSetActiveVersion?: ((groupId: string, versionIndex: number) => void | Promise<void>) | undefined
  /** P7-1 Ship 3: resolve an inline orchestrator tool-call consent gate. */
  onResolveToolCall?:
    | ((toolCallId: string, decision: 'approve' | 'decline', editedArgs?: unknown) => void | Promise<void>)
    | undefined
}

const EMPTY_MESSAGE_GROUPS = new Map<string, ChatMessage[]>()

// Preprocess LLM-flavored chat markdown:
//  - Lines starting with 「 (Chinese typographic quote, not standard markdown >) → blockquote
//  - Section headings the planner emits as **方向X**: ... / **修订版**: ... → h3
// Everything else flows through react-markdown + remark-gfm unchanged.
function preprocessMarkdown(content: string): string {
  return content
    .split('\n')
    .map((line) => {
      if (line.startsWith('「')) return `> ${line}`
      if (/^\*\*(方向|修订版)/.test(line)) {
        return '### ' + line.replace(/\*\*/g, '')
      }
      return line
    })
    .join('\n')
}

// ReactMarkdown renders bare <a href=...>. Without an override, click =
// BrowserWindow navigates away from the React app (main has no will-navigate
// / setWindowOpenHandler guard installed). Route every link through
// window.muses.shell.openExternal — main scheme-allowlists http(s)/mailto and
// drops everything else, so model-supplied links can't pivot to file:/javascript:.
function handleMarkdownLinkClick(
  e: MouseEvent<HTMLAnchorElement>,
  href: string | undefined,
): void {
  e.preventDefault()
  e.stopPropagation()
  if (!href) return
  void window.muses?.shell.openExternal(href)
}

const markdownComponents = {
  a: ({
    href,
    children,
    ...rest
  }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      {...rest}
      href={href}
      onClick={(e) => handleMarkdownLinkClick(e, href)}
    >
      {children}
    </a>
  ),
} as const

/** Extract the bare model slug from a "providerId::modelSlug" key. */
export function modelSlugOf(respondedModel?: string): string | undefined {
  if (!respondedModel) return undefined
  return respondedModel.split('::')[1] ?? respondedModel
}

function MsgContent({ content }: { content: string }) {
  return (
    <div className="msg-content">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {preprocessMarkdown(content)}
      </ReactMarkdown>
    </div>
  )
}

export function Message({
  msg,
  time,
  messageGroups = EMPTY_MESSAGE_GROUPS,
  isLastAssistant = false,
  disabled = false,
  onRetry,
  onRewind,
  onEdit,
  onSetActiveVersion,
  onResolveToolCall,
}: MessageProps) {
  const { role, content, id: msgId, versionGroupId, versionIndex, metadata } = msg
  const [showSC, setShowSC] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [draft, setDraft] = useState(content)
  const [saving, setSaving] = useState(false)
  // Optimistic content: when user clicks Save, immediately swap the bubble
  // back to display mode AND show the draft text — don't wait for the LLM
  // round-trip + session-updated refresh. Cleared on success (content prop
  // catches up) or on error (we re-enter edit mode with draft preserved).
  const [optimisticContent, setOptimisticContent] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ msgId?: string }>).detail
      if (detail?.msgId !== undefined && detail.msgId === msgId) {
        setShowSC(true)
      }
    }
    window.addEventListener('parnassus:open-side-chat', onOpen)
    return () => window.removeEventListener('parnassus:open-side-chat', onOpen)
  }, [msgId])

  useEffect(() => {
    setDraft(content)
    // Real content caught up — clear any optimistic override.
    setOptimisticContent(null)
  }, [content])

  useEffect(() => {
    if (!isEditing) return
    textareaRef.current?.focus()
    textareaRef.current?.setSelectionRange(draft.length, draft.length)
  }, [isEditing])

  const startEdit = () => {
    if (disabled) return
    setDraft(content)
    setIsEditing(true)
  }

  const cancelEdit = () => {
    setDraft(content)
    setIsEditing(false)
  }

  const saveEdit = async () => {
    if (disabled || saving || !onEdit) return
    const submitted = draft
    // Optimistic UX (ChatGPT-style): exit edit mode IMMEDIATELY and show the
    // submitted draft in the bubble. The LLM round-trip happens in background
    // (thinking ghost bubble appears below). On error, we re-enter edit mode
    // with the draft preserved.
    setIsEditing(false)
    setOptimisticContent(submitted)
    setSaving(true)
    try {
      await onEdit(submitted)
      // Success: keep optimistic content until the real `content` prop
      // catches up via session-updated (useEffect on [content] clears it).
    } catch {
      // Roll back: re-open edit mode with the unsaved draft retained.
      setIsEditing(true)
      setOptimisticContent(null)
      // draft is already `submitted` — no need to reset
    } finally {
      setSaving(false)
    }
  }

  if (role === 'system') {
    return (
      <div className="msg-system">
        <span className="msg-system-dot" />
        {content}
      </div>
    )
  }

  const group = versionGroupId ? messageGroups.get(versionGroupId) : undefined
  const groupSize = group?.length ?? 1
  const currentIndex = versionIndex ?? 0
  const versionNav =
    role === 'assistant' && versionGroupId && groupSize > 1
      ? {
          groupSize,
          currentIndex,
          onPrev:
            currentIndex > 0 && onSetActiveVersion
              ? () => onSetActiveVersion(versionGroupId, currentIndex - 1)
              : undefined,
          onNext:
            currentIndex < groupSize - 1 && onSetActiveVersion
              ? () => onSetActiveVersion(versionGroupId, currentIndex + 1)
              : undefined,
        }
      : undefined

  if (role === 'user') {
    return (
      <div className="msg msg-user" data-msg-id={msgId}>
        <div className="msg-body">
          {isEditing ? (
            <div className="msg-edit-form">
              <textarea
                ref={textareaRef}
                className="msg-edit-textarea"
                value={draft}
                disabled={disabled || saving}
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="msg-edit-actions">
                <button
                  className="msg-edit-btn msg-edit-save"
                  disabled={disabled || saving}
                  onClick={() => void saveEdit()}
                >
                  保存
                </button>
                <button
                  className="msg-edit-btn"
                  disabled={disabled || saving}
                  onClick={cancelEdit}
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <MsgContent content={optimisticContent ?? content} />
          )}
          {time && <span className="msg-time">{time}</span>}
          {!isEditing && (
            <MessageActions
              role="user"
              disabled={disabled}
              onEdit={startEdit}
              onRewind={onRewind}
            />
          )}
        </div>
      </div>
    )
  }

  const segments: ChatSegment[] = msg.segments ?? [{ kind: 'text', text: msg.content }]
  const isPending = msg.pending === true

  const modelSlug = modelSlugOf(metadata?.respondedModel)

  return (
    <div className="msg msg-assistant" data-msg-id={msgId} data-pending={isPending}>
      <div className="msg-body">
        <div className="msg-segments">
          {segments.map((seg, i) => {
            if (seg.kind === 'thinking') {
              // P5-3 DRB fix 5: streaming = isPending (the whole message is in
              // flight), NOT "this is the last segment". Spec says thinking
              // blocks stay expanded while the message is pending; only collapse
              // when the message is fully done. Earlier wiring tied `streaming`
              // to "last segment" which collapsed mid-stream the moment a text
              // segment started, hiding reasoning that's still relevant.
              return (
                <ThinkingBlock
                  key={i}
                  text={seg.text}
                  {...(seg.title !== undefined ? { title: seg.title } : {})}
                  defaultExpanded={isPending}
                  streaming={isPending}
                />
              )
            }
            if (seg.kind === 'toolCall') {
              // TBO Ship3 B7: a planner batch run in flight / archived gets the
              // film-developing card. Consent (pending) and declined stay on
              // ToolCallCard — declined never ran, so there is no film to show.
              if (seg.agent === 'planner' && (seg.state === 'running' || seg.state === 'done')) {
                return <PlannerFilmCard key={i} segment={seg} />
              }
              // P9 2B: Oracle film card for running/done; pending/declined stay ToolCallCard.
              if (seg.agent === 'oracle' && (seg.state === 'running' || seg.state === 'done')) {
                return <OracleCard key={i} segment={seg} />
              }
              return (
                <ToolCallCard
                  key={i}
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
            if (seg.kind === 'askQuestion') {
              return (
                <div className="msg-text-segment msg-ask-summary" key={i}>
                  <span>{seg.question}</span>
                </div>
              )
            }
            const isLastTextSegment =
              i === segments.length - 1 && seg.kind === 'text'
            const cursorActive = isPending && isLastTextSegment
            // P5-3 DRB fix 1: route text segments through MsgContent so
            // ReactMarkdown renders **bold** / headings / lists / code blocks.
            // The earlier raw `<div>{text}</div>` lost formatting on every
            // existing assistant message in saved sessions.
            //
            // P5-3 DRB fix 1 follow-up: a sibling cursor `<span>` ends up below
            // the markdown block paragraph, not inline. Instead toggle a class
            // and let CSS render the cursor as a blinking ::after on the
            // markdown's last inline node so it appears at end-of-text.
            return (
              <div
                className={`msg-text-segment${cursorActive ? ' is-pending-last' : ''}`}
                data-pending-last={cursorActive || undefined}
                key={i}
              >
                <MsgContent content={seg.text} />
              </div>
            )
          })}
          {isPending && segments.length === 0 && (
            <div className="msg-text-segment msg-text-placeholder">...</div>
          )}
        </div>
        {!msg.recovered && msg.aborted && <span className="msg-status msg-status-aborted">⏸ 已中止</span>}
        {msg.recovered && <span className="msg-status msg-status-aborted">⏸ 上次中断已恢复</span>}
        {msg.finish && <span className="msg-status msg-status-warning">⚠ 输出可能被截断</span>}
        {msg.error && <span className="msg-status msg-status-error">✗ 流式中断: {msg.error}</span>}
        {/* Byline footer: model slug · cost · time, one muted row. The
         * `·` dividers are CSS pseudo-elements between present items, so
         * missing fields (e.g. legacy msg without cost/model) don't leave
         * dangling separators. */}
        {(modelSlug || msg.cost !== undefined || time) && (
          <div className="msg-footer">
            {time && <span className="msg-footer-time">{time}</span>}
            {modelSlug && <span className="msg-footer-model">{modelSlug}</span>}
            {msg.cost !== undefined && (
              <span className="msg-footer-cost" title="本次响应费用">
                ${msg.cost.toFixed(4)}
              </span>
            )}
          </div>
        )}
        {showSC && <InlineSideChat onClose={() => setShowSC(false)} />}
        <MessageActions
          role="assistant"
          isLastAssistant={isLastAssistant}
          disabled={disabled}
          onRetry={onRetry}
          onRewind={onRewind}
          onSideChat={() => setShowSC(true)}
          versionNav={versionNav}
        />
      </div>
    </div>
  )
}
