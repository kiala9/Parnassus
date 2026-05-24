import { useState } from 'react'
import { IconSparkle, IconTool, IconUser } from '../icons'
import { RsTabs, type RsTab } from './RsTabs'
import { CHAT_PREVIEW, TRANSCRIPT_EVENTS, type TranscriptEvent } from '../../mock-data'

type View = 'chat' | 'timeline'

function TranscriptChat() {
  return (
    <div className="rs-chat">
      {CHAT_PREVIEW.map((m, i) => (
        <div key={i} className={`rs-chat-msg rs-chat-${m.role}`}>
          <div className="rs-chat-bubble">{m.text}</div>
          <span className="rs-chat-time">{m.time}</span>
        </div>
      ))}
    </div>
  )
}

function TranscriptEventRow({ type, label, time, detail }: TranscriptEvent) {
  return (
    <div className={`tx-event tx-event-${type}`}>
      <div className="tx-icon-col">
        <span className="tx-icon-pill">
          {type === 'user' && <IconUser size={10} />}
          {type === 'model' && <IconSparkle size={10} />}
          {type === 'tool' && <IconTool size={10} />}
          {type === 'active' && <span className="tx-dot-active" />}
        </span>
      </div>
      <div className="tx-body">
        <div className="tx-row">
          <span className="tx-label">{label}</span>
          {time && <span className="tx-time">{time}</span>}
        </div>
        {detail && <div className="tx-detail">{detail}</div>}
      </div>
    </div>
  )
}

function TranscriptTimeline() {
  return (
    <div className="tx-events">
      {TRANSCRIPT_EVENTS.map((e, i) => (
        <TranscriptEventRow key={i} {...e} />
      ))}
    </div>
  )
}

export function TranscriptDivision() {
  const [view, setView] = useState<View>('chat')
  const [agents, setAgents] = useState<RsTab[]>([
    { id: 'muses', title: 'Muses' },
    { id: 'style', title: '文风审校' },
  ])
  const [activeId, setActiveId] = useState('muses')

  return (
    <>
      <RsTabs
        tabs={agents}
        activeId={activeId}
        onSelect={setActiveId}
        onClose={(id) => setAgents((prev) => prev.filter((t) => t.id !== id))}
        onAdd={() => {
          const id = `a${Date.now()}`
          setAgents((prev) => [...prev, { id, title: '新 Agent' }])
          setActiveId(id)
        }}
      />
      <div className="rs-view-toggle">
        <button
          className={view === 'chat' ? 'rs-vt-active' : ''}
          onClick={() => setView('chat')}
        >
          对话
        </button>
        <button
          className={view === 'timeline' ? 'rs-vt-active' : ''}
          onClick={() => setView('timeline')}
        >
          时间线
        </button>
        <span className="rs-vt-status">
          <span className="tx-running-dot" />
          进行中
        </span>
      </div>
      {view === 'chat' ? <TranscriptChat /> : <TranscriptTimeline />}
    </>
  )
}
