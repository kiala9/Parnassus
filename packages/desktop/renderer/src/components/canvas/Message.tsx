import { useEffect, useRef, useState, type ReactNode } from 'react'
import { InlineSideChat } from './InlineSideChat'
import { MessageActions } from './MessageActions'

export interface MessageProps {
  role: 'system' | 'user' | 'assistant'
  content: string
  time?: string
  msgIdx: number
  isLastAssistant?: boolean
  disabled?: boolean
  onRetry?: (() => void | Promise<void>) | undefined
  onRewind?: (() => void | Promise<void>) | undefined
  onEdit?: ((newContent: string) => Promise<void>) | undefined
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
  isLastAssistant = false,
  disabled = false,
  onRetry,
  onRewind,
  onEdit,
}: MessageProps) {
  const [showSC, setShowSC] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [draft, setDraft] = useState(content)
  const [saving, setSaving] = useState(false)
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
    setIsEditing(false)
    setSaving(false)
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
    setSaving(true)
    try {
      await onEdit(draft)
      setIsEditing(false)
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
            <MsgContent content={content} />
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
        />
      </div>
    </div>
  )
}
