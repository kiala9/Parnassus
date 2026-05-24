import { useEffect, useState, type ReactNode } from 'react'
import { InlineSideChat } from './InlineSideChat'
import { MessageActions } from './MessageActions'
import type { MessageRole, ThreadMessage } from '../../mock-data'

export interface MessageProps extends ThreadMessage {
  msgIdx: number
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

export function Message({ role, content, time, msgIdx }: MessageProps) {
  const [showSC, setShowSC] = useState(false)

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
          <MsgContent content={content} />
          {time && <span className="msg-time">{time}</span>}
          <MessageActions role="user" />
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
        <MessageActions role="assistant" onSideChat={() => setShowSC(true)} />
      </div>
    </div>
  )
}

export type { MessageRole, ThreadMessage }
