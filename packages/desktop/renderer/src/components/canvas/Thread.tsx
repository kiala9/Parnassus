import { useEffect, useRef } from 'react'
import { Message } from './Message'
import type { ChatMessage } from '../../../../shared/session'

export interface ThreadProps {
  messages: ChatMessage[]
}

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function Thread({ messages }: ThreadProps) {
  const endRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length])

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
        <div ref={endRef} aria-hidden />
      </div>
    </div>
  )
}
