import { useEffect, useRef, useState } from 'react'
import { InlineSideChat } from './InlineSideChat'
import { MessageActions } from './MessageActions'
import { MessageChain, type ChainSegment } from './MessageChain'
import { MsgContent } from './MsgContent'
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

/** Extract the bare model slug from a "providerId::modelSlug" key. */
export function modelSlugOf(respondedModel?: string): string | undefined {
  if (!respondedModel) return undefined
  return respondedModel.split('::')[1] ?? respondedModel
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

  // Ship 4 (方向 A): thinking/toolCall segments hoist OUT of the inline flow
  // into ONE accordion chain rendered above the text (MessageChain). text
  // segments stay inline through MsgContent; askQuestion stays inline exactly
  // as before (out of scope for the chain).
  const chainSegments: ChainSegment[] = segments.filter(
    (s): s is ChainSegment => s.kind === 'thinking' || s.kind === 'toolCall',
  )
  const hasTextContent = segments.some(
    (s) => s.kind === 'text' && s.text.trim().length > 0,
  )
  const tailSegment = segments.at(-1)
  const chainIsActive =
    isPending
    && (tailSegment?.kind === 'thinking' || tailSegment?.kind === 'toolCall')
  // Ship 4: the pending message's LAST text segment gets the render-only
  // streaming-tail repair (unclosed ** / fence / $…$ closers).
  let lastTextIndex = -1
  segments.forEach((s, i) => {
    if (s.kind === 'text') lastTextIndex = i
  })

  const modelSlug = modelSlugOf(metadata?.respondedModel)

  return (
    <div className="msg msg-assistant" data-msg-id={msgId} data-pending={isPending}>
      <div className="msg-body">
        <div className="msg-segments">
          {chainSegments.length > 0 && (
            <MessageChain
              segments={chainSegments}
              isPending={isPending}
              isActive={chainIsActive}
              hasTextContent={hasTextContent}
              onResolveToolCall={onResolveToolCall}
            />
          )}
          {segments.map((seg, i) => {
            // Ship 4: thinking/toolCall segments are hoisted into the chain
            // block above — they never render inline here.
            if (seg.kind === 'thinking' || seg.kind === 'toolCall') return null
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
            // P5-3 DRB fix 1: text segments route through MsgContent so
            // ReactMarkdown renders **bold** / headings / lists / code blocks.
            // The cursor stays a CSS ::after on the markdown's last inline
            // node (fix 1 follow-up). Ship 4 adds the render-only tail repair
            // for the pending message's last text segment.
            return (
              <div
                className={`msg-text-segment${cursorActive ? ' is-pending-last' : ''}`}
                data-pending-last={cursorActive || undefined}
                key={i}
              >
                <MsgContent
                  content={seg.text}
                  streamingTail={isPending && i === lastTextIndex}
                />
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
