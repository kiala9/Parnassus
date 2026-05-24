import { Message } from './Message'
import type { ThreadMessage } from '../../mock-data'

export interface ThreadProps {
  messages: ThreadMessage[]
}

export function Thread({ messages }: ThreadProps) {
  return (
    <div className="thread">
      <div className="thread-inner">
        {messages.map((msg, i) => (
          <Message key={i} {...msg} msgIdx={i} />
        ))}
      </div>
    </div>
  )
}
