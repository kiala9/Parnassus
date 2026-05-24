import {
  EventBus,
  InstrumentedLLMClient,
  StandaloneSubagentClient,
} from '@muses/writing-core'
import type { MusesEvent, SubagentClient } from '@muses/writing-contracts'
import { providerStore } from './providers/provider-store'
import { createClientFromProfile } from './providers/openai-like-provider-factory'

let _instance: PipelineHost | null = null

export class PipelineHost {
  readonly bus = new EventBus()

  private constructor() {}

  static get(): PipelineHost {
    if (!_instance) _instance = new PipelineHost()
    return _instance
  }

  /**
   * Build a fresh SubagentClient bound to the currently active provider.
   * No caching; each call instantiates fresh wrappers.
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
   * Used by session:append-message for multi-turn chat (which passes a full
   * messages[] array, not the single userMessage shape spawn() exposes).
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
