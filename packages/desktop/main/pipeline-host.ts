import {
  EventBus,
  InstrumentedLLMClient,
  MockSubagentClient,
  StandaloneSubagentClient,
} from '@muses/writing-core'
import type {
  MusesEvent,
  SubagentSpawnRequest,
  SubagentSpawnResult,
  SubagentClient,
} from '@muses/writing-contracts'
import { providerStore } from './providers/provider-store'
import { createClientFromProfile } from './providers/openai-like-provider-factory'

let _instance: PipelineHost | null = null

// Mock fallback retained ONLY for the legacy chat:send path until it's removed
// in P2-2 Task 5. After Task 5, the subagent field and FRIENDLY_RESPONSES go
// away — buildSubagentClient is the only producer of SubagentClient instances.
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

  /**
   * Build a fresh SubagentClient bound to the currently active provider.
   * Throws if no active provider is configured. Each call instantiates new
   * OpenAILikeClient → InstrumentedLLMClient → StandaloneSubagentClient
   * wrappers — no caching, so a provider change takes effect on the very
   * next spawn().
   *
   * Mirrors the construction pattern in book-manager.ts:126-130 used for
   * per-book pipeline subagents. P2-1 had a wrapper in main/index.ts that
   * fell back to the mock subagent; this method replaces that with a real
   * provider-bound client.
   */
  buildSubagentClient(): SubagentClient {
    const active = providerStore.getActive()
    if (!active) throw new Error('No active provider configured')
    const raw = createClientFromProfile(active)
    const instrumented = new InstrumentedLLMClient(raw, this.bus)
    return new StandaloneSubagentClient(instrumented)
  }

  /**
   * Build a fresh InstrumentedLLMClient bound to the currently active provider.
   * Used by session-handlers.appendMessage to send multi-turn chat conversations
   * (which need to pass a full `messages: ChatMessage[]` array, not the
   * single userMessage shape that SubagentClient.spawn() exposes).
   *
   * Throws if no active provider is configured.
   */
  buildLLMClient(): InstrumentedLLMClient {
    const active = providerStore.getActive()
    if (!active) throw new Error('No active provider configured')
    const raw = createClientFromProfile(active)
    return new InstrumentedLLMClient(raw, this.bus)
  }

  emitMockEvent(event: MusesEvent): void {
    this.bus.emit(event)
  }
}
