import { useEffect, useRef } from 'react'
import { Message } from './Message'
import type { ChatMessage, ChatMessageMetadata } from '../../../../shared/session'

export interface ThreadProps {
  messages: ChatMessage[]
  messageGroups: Map<string, ChatMessage[]>
  sending?: boolean
  onRetry?: (() => void | Promise<void>) | undefined
  onRewind?: ((messageId: string) => void | Promise<void>) | undefined
  onEdit?: ((messageId: string, newContent: string, metadata?: ChatMessageMetadata) => Promise<void>) | undefined
  onSetActiveVersion?: ((groupId: string, versionIndex: number) => void | Promise<void>) | undefined
  onResolveToolCall?:
    | ((toolCallId: string, decision: 'approve' | 'decline', editedArgs?: unknown) => void | Promise<void>)
    | undefined
  actionsDisabled?: boolean
}

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function findLastAssistantIndex(messages: readonly ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'assistant') return i
  }
  return -1
}

export function Thread({
  messages,
  messageGroups,
  sending = false,
  onRetry,
  onRewind,
  onEdit,
  onSetActiveVersion,
  onResolveToolCall,
  actionsDisabled = false,
}: ThreadProps) {
  const endRef = useRef<HTMLDivElement | null>(null)
  const lastAssistantIndex = findLastAssistantIndex(messages)
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, sending])

  return (
    <div className="thread">
      <div className="thread-inner">
        {messages.map((msg, i) => (
          <Message
            key={msg.id}
            msg={msg}
            time={fmtTime(msg.createdAt)}
            messageGroups={messageGroups}
            isLastAssistant={i === lastAssistantIndex}
            disabled={actionsDisabled}
            onRetry={i === lastAssistantIndex ? onRetry : undefined}
            onRewind={msg.role === 'user' && onRewind ? () => onRewind(msg.id) : undefined}
            onEdit={msg.role === 'user' && onEdit ? (newContent, metadata) => onEdit(msg.id, newContent, metadata) : undefined}
            onSetActiveVersion={onSetActiveVersion}
            onResolveToolCall={onResolveToolCall}
          />
        ))}
        <div ref={endRef} aria-hidden />
      </div>
    </div>
  )
}
