import { IconCopy, IconEdit, IconRetry, IconRewind, IconSideChat } from '../icons'

export interface MessageActionsProps {
  role: 'user' | 'assistant'
  onSideChat?: () => void
  onCopy?: () => void
  onRetry?: () => void
  onEdit?: () => void
  onRewind?: () => void
}

export function MessageActions({ role, onCopy, onRetry, onEdit, onRewind, onSideChat }: MessageActionsProps) {
  return (
    <div className="msg-actions">
      <button className="msg-action" title="复制" onClick={onCopy}>
        <IconCopy size={12} />
      </button>
      <button className="msg-action" title="重试" onClick={onRetry}>
        <IconRetry size={12} />
      </button>
      <button className="msg-action" title="编辑" onClick={onEdit}>
        <IconEdit size={12} />
      </button>
      {role === 'assistant' && (
        <>
          <button className="msg-action" title="回退到此处" onClick={onRewind}>
            <IconRewind size={12} />
          </button>
          <button className="msg-action" title="侧聊" onClick={onSideChat}>
            <IconSideChat size={12} />
          </button>
        </>
      )}
    </div>
  )
}
