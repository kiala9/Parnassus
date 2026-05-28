import { useState } from 'react'
import { IconSparkle, IconTool, IconUser } from '../icons'
import { modelSlugOf } from '../canvas/Message'
import { RsTabs, type RsTab } from './RsTabs'
import { useSession } from '../../hooks/use-session'
import type { ChatMessage, SessionEvent } from '../../../../shared/session'

type View = 'chat' | 'timeline'

export interface TranscriptDivisionProps {
  activeSessionId: string | null
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function TranscriptChat({ messages }: { messages: ChatMessage[] }) {
  if (messages.length === 0) {
    return <div className="rs-empty">暂无消息</div>
  }
  return (
    <div className="rs-chat">
      {messages.map((m) => {
        const slug =
          m.role === 'assistant' ? modelSlugOf(m.metadata?.respondedModel) : undefined
        return (
          <div key={m.id} className={`rs-chat-msg rs-chat-${m.role}`}>
            <div className="rs-chat-bubble">{m.content}</div>
            <span className="rs-chat-meta">
              <span className="rs-chat-time">{formatTime(m.createdAt)}</span>
              {slug && (
                <span className="rs-chat-model" title={slug}>
                  {slug}
                </span>
              )}
              {m.role === 'assistant' && m.cost !== undefined && (
                <span className="rs-chat-cost" title="本次响应费用">
                  ${m.cost.toFixed(4)}
                </span>
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function eventIcon(type: SessionEvent['type']) {
  switch (type) {
    case 'user-message': return <IconUser size={10} />
    case 'assistant-message': return <IconSparkle size={10} />
    case 'llm-call': return <IconSparkle size={10} />
    case 'error': return <IconTool size={10} />
  }
}

function eventLabel(type: SessionEvent['type']): string {
  switch (type) {
    case 'user-message': return '用户消息'
    case 'assistant-message': return '模型回复'
    case 'llm-call': return 'model.invoke'
    case 'error': return '错误'
  }
}

// Since all functions in production code must be fully type-safe and 0 any, we explicitly type the event parameter here.
function eventDetail(e: SessionEvent): string | undefined {
  if (e.type === 'llm-call' && e.detail) {
    const { model, latencyMs, tokens, cost } = e.detail
    const parts: string[] = []
    if (model) parts.push(model)
    if (latencyMs != null) parts.push(`${(latencyMs / 1000).toFixed(1)}s`)
    if (tokens) parts.push(`${tokens.prompt + tokens.completion} tok`)
    if (cost !== undefined) parts.push(`$${cost.toFixed(4)}`)
    return parts.join(' · ') || undefined
  }
  if (e.type === 'error' && e.detail?.errorMessage) return e.detail.errorMessage
  return undefined
}

function TranscriptTimeline({ events }: { events: SessionEvent[] }) {
  if (events.length === 0) {
    return <div className="rs-empty">暂无事件</div>
  }
  return (
    <div className="tx-events">
      {events.map((e) => (
        <div key={e.id} className={`tx-event tx-event-${e.type}`}>
          <div className="tx-icon-col">
            <span className="tx-icon-pill">{eventIcon(e.type)}</span>
          </div>
          <div className="tx-body">
            <div className="tx-row">
              <span className="tx-label">{eventLabel(e.type)}</span>
              <span className="tx-time">{formatTime(e.at)}</span>
            </div>
            {eventDetail(e) && <div className="tx-detail">{eventDetail(e)}</div>}
          </div>
        </div>
      ))}
    </div>
  )
}

export function TranscriptDivision({ activeSessionId }: TranscriptDivisionProps) {
  const { session } = useSession(activeSessionId)
  const [view, setView] = useState<View>('chat')
  const [agents, setAgents] = useState<RsTab[]>([
    { id: 'muses', title: 'Muses' },
    { id: 'style', title: '文风审校' },
  ])
  const [activeAgentId, setActiveAgentId] = useState('muses')

  if (!activeSessionId) {
    return <div className="rs-empty">无会话</div>
  }

  if (activeAgentId === 'style') {
    return (
      <>
        <RsTabs
          tabs={agents}
          activeId={activeAgentId}
          onSelect={setActiveAgentId}
          onClose={(id) => setAgents((prev) => prev.filter((t) => t.id !== id))}
          onAdd={() => {
            const id = `a${Date.now()}`
            setAgents((prev) => [...prev, { id, title: '新 Agent' }])
            setActiveAgentId(id)
          }}
        />
        <div className="rs-coming-soon">Coming soon — 文风审校 agent (P5+)</div>
      </>
    )
  }

  return (
    <>
      <RsTabs
        tabs={agents}
        activeId={activeAgentId}
        onSelect={setActiveAgentId}
        onClose={(id) => setAgents((prev) => prev.filter((t) => t.id !== id))}
        onAdd={() => {
          const id = `a${Date.now()}`
          setAgents((prev) => [...prev, { id, title: '新 Agent' }])
          setActiveAgentId(id)
        }}
      />
      <div className="rs-view-toggle">
        <button className={view === 'chat' ? 'rs-vt-active' : ''} onClick={() => setView('chat')}>
          对话
        </button>
        <button className={view === 'timeline' ? 'rs-vt-active' : ''} onClick={() => setView('timeline')}>
          时间线
        </button>
      </div>
      {view === 'chat'
        ? <TranscriptChat messages={session?.messages ?? []} />
        : <TranscriptTimeline events={session?.events ?? []} />}
    </>
  )
}
