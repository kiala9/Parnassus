import { useEffect, useRef } from 'react'
import { Message } from './Message'
import type { ChatMessage } from '../../../../shared/session'

export interface ThreadProps {
  messages: ChatMessage[]
  sending?: boolean
}

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function Thread({ messages, sending = false }: ThreadProps) {
  const endRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, sending])

  return (
    <div className="thread">
      <div className="thread-inner">
        {messages.map((msg, i) => (
          <Message
            key={msg.id}
            role={msg.role}
            content={msg.content}
            time={fmtTime(msg.createdAt)}
            msgIdx={i}
          />
        ))}
        {sending && (
          <div className="msg msg-assistant msg-thinking" aria-live="polite">
            <div className="msg-avatar" aria-hidden="true">
              M
            </div>
            <div className="msg-body">
              <div className="msg-thinking-label">
                <span className="msg-thinking-dot" aria-hidden />
                <span>思考中...</span>
              </div>
            </div>
          </div>
        )}
        <div ref={endRef} aria-hidden />
      </div>
    </div>
  )
}
