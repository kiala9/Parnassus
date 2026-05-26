/**
 * agent-runtime — unified entry point for both pipeline agents and composer chat.
 *
 * Replaces the old SubagentClient interface + StandaloneSubagentClient impl
 * + the parallel buildLLMClient path used by session-handlers. After P5-1,
 * everything that talks to an LLM goes through `AgentRuntime.execute`.
 *
 * T1: types + class skeleton. T4 lands real implementation.
 */

import type {
  AgentName,
  PipelinePhase,
  ResolvedRoute,
} from '@muses/writing-contracts'
import type { EventBus } from '../events/event-bus.js'
import type { VerbosePromptRecord } from '../audit-trail/verbose-prompt-logger.js'
import type { ProviderStoreReadable } from './model-handle.js'
import { executeWithInstrumentation } from './pi-runner.js'

export interface AgentRuntime {
  execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult>
  // P5-3 will add: stream(req, onDelta): Promise<AgentRuntimeResult>
}

export interface AgentRuntimeRequest {
  readonly agent: AgentName | 'chat'
  readonly stage: PipelinePhase | 'chat'
  readonly bookId: string
  readonly chapter?: number
  readonly messages: ReadonlyArray<AgentMessage>
  readonly route: ResolvedRoute
  readonly signal?: AbortSignal
  readonly sessionId?: string
  readonly parentSessionId?: string
}

export interface AgentMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

export interface AgentRuntimeResult {
  readonly content: string
  readonly sessionId: string
  readonly tokens?: { readonly prompt: number; readonly completion: number }
  readonly cost?: number
}

export type VerboseCallHandler = (record: VerbosePromptRecord) => void

export interface PiAiAgentRuntimeOptions {
  readonly verboseHandler?: VerboseCallHandler
}

export class PiAiAgentRuntime implements AgentRuntime {
  constructor(
    private readonly providerStore: ProviderStoreReadable,
    private readonly bus: EventBus,
    private readonly options: PiAiAgentRuntimeOptions = {},
  ) {}

  async execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
    return executeWithInstrumentation(
      this.providerStore,
      this.bus,
      this.options.verboseHandler,
      req,
    )
  }
}
