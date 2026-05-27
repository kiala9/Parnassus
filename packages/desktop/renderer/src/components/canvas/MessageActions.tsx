import type { ReactNode } from 'react'
import { IconCopy, IconEdit, IconRetry, IconRewind, IconSideChat } from '../icons'

export interface MessageActionsProps {
  role: 'user' | 'assistant'
  isLastAssistant?: boolean
  disabled?: boolean
  versionNav?: {
    groupSize: number
    currentIndex: number
    onPrev?: (() => void | Promise<void>) | undefined
    onNext?: (() => void | Promise<void>) | undefined
  } | undefined
  onSideChat?: (() => void | Promise<void>) | undefined
  onCopy?: (() => void | Promise<void>) | undefined
  onRetry?: (() => void | Promise<void>) | undefined
  onEdit?: (() => void | Promise<void>) | undefined
  onRewind?: (() => void | Promise<void>) | undefined
}

interface ActionButtonProps {
  title: string
  disabled?: boolean
  onClick?: (() => void | Promise<void>) | undefined
  children: ReactNode
}

function ActionButton({ title, disabled = false, onClick, children }: ActionButtonProps) {
  return (
    <button
      className="msg-action"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={() => {
        if (disabled) return
        void onClick?.()
      }}
    >
      {children}
    </button>
  )
}

export function MessageActions({
  role,
  isLastAssistant = false,
  disabled = false,
  versionNav,
  onCopy,
  onRetry,
  onEdit,
  onRewind,
  onSideChat,
}: MessageActionsProps) {
  return (
    <div className="msg-actions">
      {onCopy && (
        <ActionButton title="复制" disabled={disabled} onClick={onCopy}>
          <IconCopy size={12} />
        </ActionButton>
      )}
      {role === 'user' && (
        <>
          <ActionButton title="编辑" disabled={disabled || !onEdit} onClick={onEdit}>
            <IconEdit size={12} />
          </ActionButton>
          {onRewind && (
            <ActionButton title="回退到此处" disabled={disabled} onClick={onRewind}>
              <IconRewind size={12} />
            </ActionButton>
          )}
        </>
      )}
      {role === 'assistant' && (
        <>
          {isLastAssistant && (
            <ActionButton title="重试（原模型）" disabled={disabled || !onRetry} onClick={onRetry}>
              <IconRetry size={12} />
            </ActionButton>
          )}
          <ActionButton title="侧聊" disabled={disabled || !onSideChat} onClick={onSideChat}>
            <IconSideChat size={12} />
          </ActionButton>
          {versionNav && (
            <span className="msg-version-nav">
              <button
                type="button"
                title="上一版本"
                aria-label="上一版本"
                disabled={disabled || !versionNav.onPrev}
                onClick={() => {
                  if (disabled) return
                  void versionNav.onPrev?.()
                }}
              >
                ‹
              </button>
              <span>{versionNav.currentIndex + 1}/{versionNav.groupSize}</span>
              <button
                type="button"
                title="下一版本"
                aria-label="下一版本"
                disabled={disabled || !versionNav.onNext}
                onClick={() => {
                  if (disabled) return
                  void versionNav.onNext?.()
                }}
              >
                ›
              </button>
            </span>
          )}
        </>
      )}
    </div>
  )
}
