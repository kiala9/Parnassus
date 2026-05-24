import { EventBus, MockSubagentClient } from '@muses/writing-core'
import type {
  SubagentSpawnRequest,
  SubagentSpawnResult,
  MusesEvent,
} from '@muses/writing-contracts'

let _instance: PipelineHost | null = null

const FRIENDLY_RESPONSES = [
  '让我读一下你刚才的稿子，给你两个改写方向。',
  '这段落的节奏可以试着压一压——以物写心比明说更耐读。',
  '动作和心理交替着写，读者跟得上人物的内心节奏。',
  '把"知道"改成具体动作——"目光收回来"比"他知道"更克制。',
]

export class PipelineHost {
  readonly bus = new EventBus()
  readonly subagent: MockSubagentClient

  private constructor() {
    this.subagent = new MockSubagentClient()
    this.subagent.setDefault((req: SubagentSpawnRequest): SubagentSpawnResult => {
      const idx = Math.floor(Math.random() * FRIENDLY_RESPONSES.length)
      const echo = req.userMessage.length > 40 ? `${req.userMessage.slice(0, 40)}…` : req.userMessage
      const content = `${FRIENDLY_RESPONSES[idx]}\n\n（mock 回复 · 收到你说："${echo}"）`
      return {
        content,
        sessionId: `mock-${Date.now().toString(36)}`,
        tokens: { prompt: Math.max(8, Math.floor(req.userMessage.length / 4)), completion: 32 },
      }
    })
  }

  static get(): PipelineHost {
    if (!_instance) _instance = new PipelineHost()
    return _instance
  }

  emitMockEvent(event: MusesEvent): void {
    this.bus.emit(event)
  }
}
