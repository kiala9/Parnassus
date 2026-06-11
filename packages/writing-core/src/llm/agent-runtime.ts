/**
 * agent-runtime — unified entry point for both pipeline agents and composer chat.
 *
 * Everything that talks to a model goes through `AgentRuntime.execute`.
 */

import type {
  AgentName,
  LlmCallStatus,
  PipelinePhase,
  ResolvedRoute,
} from '@muses/writing-contracts'
import type { Tool, ToolCall } from '@earendil-works/pi-ai'
import type { EventBus } from '../events/event-bus.js'
import type { VerbosePromptRecord } from '../audit-trail/verbose-prompt-logger.js'
import type { OauthStore, ProviderStoreReadable } from './model-handle.js'
import {
  executeStreamWithInstrumentation,
  executeWithInstrumentation,
} from './pi-runner.js'

declare module '../pipeline/agent-registry.js' {
  interface AgentContext {
    /**
     * P6-3c Ship 4 — one-shot continuation context for resumed prose stages.
     * BaseAgent.invoke() appends the prior assistant output and a continue
     * instruction to the request messages. Provider session IDs remain
     * bookkeeping-only here; no runtime forwards native session continuity yet.
     */
    readonly continuationFrom?: string
  }
}

export interface AgentRuntimeStreamCallbacks {
  onTextDelta?: (delta: string) => void
  onThinkingDelta?: (delta: string) => void
  /** Fires once per completed tool call as it arrives in the stream. */
  onToolCall?: (call: ToolCall) => void
}

export interface AgentRuntime {
  execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult>
  /** Streaming variant. Callbacks fire in event arrival order. Resolves with the
   * same shape as execute() when stream completes naturally; throws AbortError
   * when signal aborted; throws underlying error on LLM failure. */
  stream(req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks): Promise<AgentRuntimeResult>
}

/** pi-ai supported thinking levels. Mirror of pi-ai's `ThinkingLevel`.
 * Kept in writing-core (no pi-ai import) so callers don't have to peek at the
 * external lib. Map your domain reasoning level into this union before passing. */
export type AgentReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'

export interface AgentRuntimeRequest {
  readonly agent: AgentName | 'chat'
  readonly stage: PipelinePhase | 'chat'
  readonly bookId: string
  readonly chapter?: number
  readonly messages: ReadonlyArray<AgentMessage>
  readonly route: ResolvedRoute
  /** When set, forwarded to pi-ai as `options.reasoning`. Omit for default. */
  readonly reasoningEffort?: AgentReasoningEffort
  /** Optional tool definitions forwarded to pi-ai as Context.tools. Omit for
   *  the text-only path (existing agents). */
  readonly tools?: Tool[]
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
  /** Tool calls the model emitted (pi-ai ToolCall blocks). Present only when
   *  the model chose to call a tool; absent on plain text responses. */
  readonly toolCalls?: ToolCall[]
  readonly sessionId: string
  readonly status?: LlmCallStatus
  readonly stopReason?: string
  readonly tokens?: {
    readonly prompt: number
    readonly completion: number
    /** Four-class accounting: present only when the provider reported
     *  cache traffic (absent ≠ measured zero). */
    readonly cacheRead?: number
    readonly cacheWrite?: number
  }
  readonly cost?: number
}

export type VerboseCallHandler = (record: VerbosePromptRecord) => void

/** Snapshot of the actual model + request shape sent to the upstream API.
 * Emitted from pi-runner immediately before `complete()` is invoked, so the
 * caller can verify what model slug + reasoning config actually hit the wire
 * (rather than whatever the user thought they'd configured). */
export interface ApiCallLogInfo {
  readonly agent: string
  readonly stage: string
  readonly provider: string
  readonly modelSlug: string
  readonly baseURL: string
  readonly api: string
  /** Whether the model declares reasoning support (static flag). */
  readonly reasoning: boolean
  /** Effective reasoning effort sent upstream (or undefined when not set). */
  readonly reasoningEffort?: AgentReasoningEffort
  readonly temperature: number
  readonly maxTokens?: number
}

export type ApiCallLogHandler = (info: ApiCallLogInfo) => void

export interface PiAiAgentRuntimeOptions {
  readonly verboseHandler?: VerboseCallHandler
  readonly apiCallLogHandler?: ApiCallLogHandler
  /**
   * P5-5: optional OAuth credentials store. When set, profiles with
   * useOauth: true && oauthTokenRef set && preset.oauthProviderKey
   * dispatch through pi-ai's openai-codex-responses transport using
   * the stored access token. On 401, pi-runner calls
   * oauthStore.refresh() and retries once.
   */
  readonly oauthStore?: OauthStore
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
      this.options.apiCallLogHandler,
      this.options.oauthStore,
    )
  }

  async stream(
    req: AgentRuntimeRequest,
    callbacks: AgentRuntimeStreamCallbacks,
  ): Promise<AgentRuntimeResult> {
    return executeStreamWithInstrumentation(
      this.providerStore,
      this.bus,
      this.options.verboseHandler,
      req,
      callbacks,
      this.options.apiCallLogHandler,
      this.options.oauthStore,
    )
  }
}
