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
import { getModelHandle } from './model-handle.js'
import {
  executeStreamWithInstrumentation,
  executeWithInstrumentation,
  withContentFilterReroute,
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

/** Incremental tool-call argument frame (pi-ai toolcall_start / toolcall_delta). */
export interface ToolCallDeltaEvent {
  /** Tool name. Providers usually set this before the first delta; unknown → undefined. */
  readonly toolName: string | undefined
  /** Best-effort partial-json parse of the args so far (may contain half values). */
  readonly partialArgs: Record<string, unknown> | undefined
  /** Raw JSON fragment for this delta (empty string on toolcall_start). */
  readonly rawDelta: string
}

/**
 * Ship 5 layer-1: rollback notice for a failed streaming attempt. Fired when
 * an attempt that delivered ONLY thinking deltas (zero text tokens, zero
 * completed tool calls) dies with a transient-classified error and is about
 * to be retried: the thinking it streamed live is being discarded.
 */
export interface AgentAttemptRollbackInfo {
  /** 1-based number of the attempt being rolled back. */
  readonly attempt: number
  /** The classified failure's message (e.g. 'PiAiProviderError: terminated'). */
  readonly reason: string
}

export interface AgentRuntimeStreamCallbacks {
  onTextDelta?: (delta: string) => void
  onThinkingDelta?: (delta: string) => void
  /** Fires once per completed tool call as it arrives in the stream. */
  onToolCall?: (call: ToolCall) => void
  /** Tool-argument increments. Only fires when the provider emits toolcall_start/delta. */
  onToolCallDelta?: (event: ToolCallDeltaEvent) => void
  /**
   * Ship 5 layer-1: a thinking-only attempt is being discarded for an
   * automatic retry — truncate its trailing thinking. Thinking-only automatic
   * retry is enabled only when this callback is provided; consumers that
   * cannot roll back fail closed.
   */
  onAttemptRollback?: (info: AgentAttemptRollbackInfo) => void
}

export interface AgentRuntime {
  execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult>
  /**
   * Formal-chain dispatch only. The runtime must thread the supplied synchronous
   * fence to every physical provider request (including transport-internal
   * retries) and fail closed if no provider request consumes it.
   */
  executeWithPhysicalProviderFence?(
    req: AgentRuntimeRequest,
    beforePhysicalProviderCall: () => void,
  ): Promise<AgentRuntimeResult>
  /** Streaming variant. Callbacks fire in event arrival order. Resolves with the
   * same shape as execute() when stream completes naturally; throws AbortError
   * when signal aborted; throws underlying error on LLM failure. */
  stream(req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks): Promise<AgentRuntimeResult>
  /**
   * Audit Token Economy v1 (spec §4.2): cache pricing for the model a route
   * resolves to, from the provider's price metadata. undefined → metadata
   * unavailable (mock/local providers, unknown model) — callers must NOT
   * stagger for cache warmth in that case. Optional so test runtimes don't
   * have to implement it.
   */
  cachePricing?(route: ResolvedRoute): AgentCachePricing | undefined
}

/** Per-token prices (USD/MTok) for the cache gate, plus the transport the
 * route resolves to. The 2026-06-12 regression run showed auto-cache
 * providers (DeepSeek) build cache entries asynchronously — too slowly to be
 * hittable within one audit — so staggering only pays on transports with
 * explicit, synchronously-available cache breakpoints (anthropic-messages). */
export interface AgentCachePricing {
  readonly input: number
  readonly cacheRead: number
  readonly api:
    | 'openai-completions'
    | 'openai-responses'
    | 'openai-codex-responses'
    | 'anthropic-messages'
    | 'google-gemini-cli'
}

/** pi-ai supported thinking levels. Mirror of pi-ai's `ThinkingLevel`.
 * Kept in writing-core (no pi-ai import) so callers don't have to peek at the
 * external lib. Map your domain reasoning level into this union before passing. */
export type AgentReasoningEffort =
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'

/** Provider-neutral tool selection policy. The runner maps `required` to the
 * provider-native spelling (`required` or `any`) and may enforce it through a
 * payload transform when pi-ai does not expose the option for that transport. */
export type AgentToolChoice = 'auto' | 'required' | 'none'

/** Exact physical transport boundary. CONNECT establishes transport only;
 * MODEL_REQUEST starts one billable/model-visible generation attempt. */
export type PhysicalProviderCallPhaseV0 = 'CONNECT' | 'MODEL_REQUEST'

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
  readonly toolChoice?: AgentToolChoice
  readonly signal?: AbortSignal
  readonly sessionId?: string
  readonly parentSessionId?: string
  /**
   * Ship4 B2 (E16①): reroute candidates for content-filter rejections,
   * computed at the route-resolution layer (Router.alternates — the runtime
   * has no Router). On a content-filter failure the runtime re-dispatches
   * ONCE to the first candidate that differs from `route`; anything else
   * surfaces unchanged.
   */
  readonly alternateRoutes?: ReadonlyArray<ResolvedRoute>
  /**
   * Audit Token Economy v1 (spec §4.2): index into this request's
   * NON-system messages whose last content block should carry an explicit
   * cache breakpoint. Anthropic-only (pi-ai auto-breakpoints cover the
   * system block and the LAST user message; the shared-bundle/tail
   * boundary in the middle needs its own). Ignored by other providers —
   * OpenAI/DeepSeek prefix caching is automatic.
   */
  readonly cacheBoundaryMessageIndex?: number
  /** Internal transport fence; formal callers must issue this through executeWithPhysicalProviderFence. */
  readonly beforePhysicalProviderCall?: (phase: PhysicalProviderCallPhaseV0) => void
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
  /** Route-configured temperature (requested), before provider normalize. */
  readonly temperature: number
  /**
   * Temperature placed on pi-ai call options after `buildLlmCallOptions`.
   * `null` means the field was omitted on the wire (Codex / Anthropic+thinking).
   */
  readonly wireTemperature: number | null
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
    return withContentFilterReroute(this.bus, req, (r) =>
      executeWithInstrumentation(
        this.providerStore,
        this.bus,
        this.options.verboseHandler,
        r,
        this.options.apiCallLogHandler,
        this.options.oauthStore,
      ),
    )
  }

  async executeWithPhysicalProviderFence(
    req: AgentRuntimeRequest,
    beforePhysicalProviderCall: () => void,
  ): Promise<AgentRuntimeResult> {
    let consumed = 0
    const result = await this.execute({
      ...req,
      beforePhysicalProviderCall: () => {
        beforePhysicalProviderCall()
        consumed += 1
      },
    })
    if (consumed === 0) {
      throw new Error('CONTRACT_EDGE_MISMATCH: formal provider runtime did not consume the physical-call fence')
    }
    return result
  }

  async stream(
    req: AgentRuntimeRequest,
    callbacks: AgentRuntimeStreamCallbacks,
  ): Promise<AgentRuntimeResult> {
    return withContentFilterReroute(this.bus, req, (r) =>
      executeStreamWithInstrumentation(
        this.providerStore,
        this.bus,
        this.options.verboseHandler,
        r,
        callbacks,
        this.options.apiCallLogHandler,
        this.options.oauthStore,
      ),
    )
  }

  cachePricing(route: ResolvedRoute): AgentCachePricing | undefined {
    try {
      const profile = this.providerStore.get(route.provider)
      if (!profile) return undefined
      const handle = getModelHandle(
        profile,
        route.model,
        (id) => this.providerStore.getPreset(id),
        this.options.oauthStore,
        this.providerStore.resolveRuntimeModel?.(profile.id, route.model)
          ?? this.providerStore.resolveModelDescriptor?.(profile.id, route.model),
      )
      const cost = (handle.model as {
        cost?: { input?: number; cacheRead?: number }
      }).cost
      if (
        typeof cost?.input !== 'number'
        || typeof cost.cacheRead !== 'number'
      ) {
        return undefined
      }
      return { input: cost.input, cacheRead: cost.cacheRead, api: handle.api }
    } catch {
      // allow-silent-fallback: pricing metadata is an optimization input —
      // "unknown" must degrade to "don't stagger", never break the audit.
      return undefined
    }
  }
}
