import { useEffect, useRef, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { InlineSideChat } from './InlineSideChat'
import { MessageActions } from './MessageActions'
import { resolveModelIcon } from '../../utils/model-icon'
import type { ChatMessage, ChatMessageMetadata } from '../../../../shared/session'

export interface MessageProps {
  role: 'system' | 'user' | 'assistant'
  content: string
  time?: string
  msgIdx: number
  /**
   * Stable `ChatMessage.id`. Used for `data-msg-id` (DOM-level identity) and
   * side-chat event correlation. Distinct from `msgIdx` which is the positional
   * index, used only for "is this the last assistant?" and retry-button
   * placement. Positional indices shift when optimistic ghosts appear / version
   * swaps happen; `msgId` does not.
   */
  msgId: string
  versionGroupId: string | undefined
  versionIndex: number | undefined
  messageGroups: Map<string, ChatMessage[]>
  isLastAssistant?: boolean
  disabled?: boolean
  onRetry?: (() => void | Promise<void>) | undefined
  onRewind?: (() => void | Promise<void>) | undefined
  metadata?: ChatMessageMetadata | undefined
  onEdit?: ((newContent: string, metadata?: ChatMessageMetadata) => Promise<void>) | undefined
  onSetActiveVersion: ((groupId: string, versionIndex: number) => void | Promise<void>) | undefined
}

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

function ModelAvatar({ respondedModel }: { respondedModel?: string | undefined }) {
  const iconSrc = resolveModelIcon(respondedModel)
  if (!iconSrc) {
    return <div className="msg-avatar" aria-hidden="true">M</div>
  }
  return (
    <div className="msg-avatar" aria-hidden="true">
      <img
        src={iconSrc}
        alt=""
        className="msg-avatar-icon"
        onError={(e) => {
          const parent = (e.target as HTMLElement).parentElement
          if (parent) parent.textContent = 'M'
        }}
      />
    </div>
  )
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
  role,
  content,
  time,
  msgIdx,
  msgId,
  versionGroupId,
  versionIndex,
  messageGroups,
  isLastAssistant = false,
  disabled = false,
  metadata,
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

  return (
    <div className="msg msg-assistant" data-msg-id={msgId}>
      <ModelAvatar respondedModel={metadata?.respondedModel} />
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
