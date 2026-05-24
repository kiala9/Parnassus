import type { ReactNode } from 'react'
import { IconCopy, IconEdit, IconRetry, IconRewind, IconSideChat } from '../icons'

export interface MessageActionsProps {
  role: 'user' | 'assistant'
  isLastAssistant?: boolean
  disabled?: boolean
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
          <ActionButton title="回退到此处" disabled={disabled || !onRewind} onClick={onRewind}>
            <IconRewind size={12} />
          </ActionButton>
        </>
      )}
      {role === 'assistant' && (
        <>
          {isLastAssistant && (
            <>
              <ActionButton title="重试" disabled={disabled || !onRetry} onClick={onRetry}>
                <IconRetry size={12} />
              </ActionButton>
              <ActionButton title="回退到此处" disabled={disabled || !onRewind} onClick={onRewind}>
                <IconRewind size={12} />
              </ActionButton>
            </>
          )}
          <ActionButton title="侧聊" disabled={disabled || !onSideChat} onClick={onSideChat}>
            <IconSideChat size={12} />
          </ActionButton>
        </>
      )}
    </div>
  )
}
