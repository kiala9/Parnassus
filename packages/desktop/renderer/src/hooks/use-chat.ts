import { useCallback, useState } from 'react'
import { THREAD, type ThreadMessage } from '../mock-data'

export function useChat(sessionId: string) {
  const [messages, setMessages] = useState<ThreadMessage[]>(THREAD)
  const [sending, setSending] = useState(false)

  const send = useCallback(
    async (text: string) => {
      if (!text.trim()) return
      const time = new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
      })
      setMessages((prev) => [...prev, { role: 'user', content: text, time }])
      setSending(true)
      try {
        const reply = await window.muses?.chat.send(sessionId, text)
        if (reply) {
          setMessages((prev) => [
            ...prev,
            { role: 'assistant', content: reply.content, time: reply.time },
          ])
        }
      } catch (err) {
        console.error('[chat send failed]', err)
      } finally {
        setSending(false)
      }
    },
    [sessionId],
  )

  return { messages, send, sending }
}
