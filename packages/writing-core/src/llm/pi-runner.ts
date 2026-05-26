/**
 * pi-runner — wraps pi-ai with the project's instrumentation contract.
 *
 * `executeWithInstrumentation` is the single non-streaming dispatch function.
 * Emits llm.call + degradation events via the provided EventBus. Preserves
 * silent-failure detection + verbose hook fan-out behavior from the old
 * InstrumentedLLMClient.
 *
 * T1: empty skeleton. T3 lands the 12-step contract implementation.
 */

import type { EventBus } from '../events/event-bus.js'
import type {
  AgentRuntimeRequest,
  AgentRuntimeResult,
  VerboseCallHandler,
} from './agent-runtime.js'
import type { ProviderStoreReadable } from './model-handle.js'

export async function executeWithInstrumentation(
  _providerStore: ProviderStoreReadable,
  _bus: EventBus,
  _verboseHandler: VerboseCallHandler | undefined,
  _req: AgentRuntimeRequest,
): Promise<AgentRuntimeResult> {
  throw new Error('pi-runner: not implemented (T3 lands the 12-step contract)')
}
