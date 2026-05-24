import { useEffect, useRef, useState, type ReactNode } from 'react'
import { InlineSideChat } from './InlineSideChat'
import { MessageActions } from './MessageActions'
import type { ChatMessage } from '../../../../shared/session'

export interface MessageProps {
  role: 'system' | 'user' | 'assistant'
  content: string
  time?: string
  msgIdx: number
  versionGroupId: string | undefined
  versionIndex: number | undefined
  messageGroups: Map<string, ChatMessage[]>
  isLastAssistant?: boolean
  disabled?: boolean
  onRetry?: (() => void | Promise<void>) | undefined
  onRewind?: (() => void | Promise<void>) | undefined
  onEdit?: ((newContent: string) => Promise<void>) | undefined
  onSetActiveVersion: ((groupId: string, versionIndex: number) => void | Promise<void>) | undefined
}

function renderLine(line: string, i: number): ReactNode {
  if (!line.trim()) return null
  if (line.startsWith('「')) {
    return (
      <blockquote
        key={i}
        className="msg-quote"
        dangerouslySetInnerHTML={{ __html: applyBold(line) }}
      />
    )
  }
  if (/^\*\*方向|^\*\*修订版/.test(line)) {
    const clean = line.replace(/\*\*/g, '')
    return (
      <p key={i} className="msg-heading">
        {clean}
      </p>
    )
  }
  return <p key={i} dangerouslySetInnerHTML={{ __html: applyBold(line) }} />
}

function applyBold(line: string): string {
  return line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
}

function MsgContent({ content }: { content: string }) {
  const lines = content.split('\n')
  return <div className="msg-content">{lines.map(renderLine).filter(Boolean)}</div>
}

export function Message({
  role,
  content,
  time,
  msgIdx,
  versionGroupId,
  versionIndex,
  messageGroups,
  isLastAssistant = false,
  disabled = false,
  onRetry,
  onRewind,
  onEdit,
  onSetActiveVersion,
}: MessageProps) {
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
      if (detail?.msgId !== undefined && String(detail.msgId) === String(msgIdx)) {
        setShowSC(true)
      }
    }
    window.addEventListener('parnassus:open-side-chat', onOpen)
    return () => window.removeEventListener('parnassus:open-side-chat', onOpen)
  }, [msgIdx])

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
      <div className="msg msg-user" data-msg-id={String(msgIdx)}>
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

  return (
    <div className="msg msg-assistant" data-msg-id={String(msgIdx)}>
      <div className="msg-avatar" aria-hidden="true">
        M
      </div>
      <div className="msg-body">
        <MsgContent content={content} />
        {time && <span className="msg-time">{time}</span>}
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
