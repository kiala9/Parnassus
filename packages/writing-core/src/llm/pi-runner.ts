import * as piAi from '@earendil-works/pi-ai'
import { calculateCost, complete } from '@earendil-works/pi-ai'
import type {
  AssistantMessage,
  AssistantMessageDiagnostic,
  Context,
  Message,
  Model,
  TextContent,
  ThinkingContent,
  ToolCall,
  Usage,
} from '@earendil-works/pi-ai'
import type {
  LlmCallEvent,
  LlmCallStatus,
  LlmFailureClass,
  LlmHealthState,
  PipelinePhase,
} from '@muses/writing-contracts'
import { agentOutputContract } from '@muses/writing-contracts'
import type { EventBus } from '../events/event-bus.js'
import { hashMessages } from '../util/hash.js'
import { genId, nowIso } from '../util/id.js'
import type {
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
  ApiCallLogHandler,
  VerboseCallHandler,
} from './agent-runtime.js'
import { getModelHandle, formatOauthRequestApiKey } from './model-handle.js'
import type { ModelHandle, OauthStore, ProviderStoreReadable } from './model-handle.js'
import { resolveEffectiveReasoning } from './reasoning-resolve.js'
import {
  DEFAULT_WATCH_CONFIG,
  WatchTimeoutError,
  classifyFailure,
  createRequestWatch,
  hardCapForAgent,
  isAbortError,
  type RequestWatch,
  type WatchConfig,
} from './request-watch.js'

type UsageWithOptionalCost = Partial<Omit<Usage, 'cost'>> & {
  readonly cost?: Partial<Usage['cost']>
}

interface CallArtifacts {
  readonly content: string
  readonly toolCalls?: ToolCall[]
  readonly usage: UsageWithOptionalCost | undefined
  readonly promptTokens: number
  readonly completionTokens: number
  readonly cost: number | undefined
}

// There is deliberately no generic pre-sentinel idle timeout. Buffered /
// slow-reasoning providers can stream nothing for minutes (no token until the
// end, or a long first-token gap), so a generic idle throw force-killed
// healthy streams across providers. The RequestWatch (llm hardening) bounds
// requests with wall-clock ceilings only: TTFB before the first stream event,
// a per-agent hard cap, and this post-sentinel settle cap — a WALL-CLOCK
// window anchored at the sentinel sighting (the old per-event 30s idle was
// reset by every trailing thinking delta, so reasoning models kept the call
// open long after CHAPTER END). 15s still lets delayed tail sections (e.g.
// reviser NOTES after REVISION_END) land.
export const STREAM_TERMINAL_SENTINEL_SETTLE_TIMEOUT_MS =
  DEFAULT_WATCH_CONFIG.settleMs
const STREAM_TERMINAL_SENTINEL_STOP_REASON =
  'stream_settled_after_terminal_sentinel'

/**
 * Ship 5 layer-1: total-attempt cap for thinking-only auto-retry (1 initial +
 * 2 rollback-retries). Conservative vs Codex's 5 stream retries — WS
 * transport / retry-budget parity is the separate layer-2 track.
 */
export const THINKING_ONLY_STREAM_MAX_ATTEMPTS = 3


// ---------------------------------------------------------------------------
// LLM hardening T4: RequestWatch wiring shared by both dispatch paths
// ---------------------------------------------------------------------------

function watchConfigForAgent(
  agent: AgentRuntimeRequest['agent'],
  opts?: { readonly enableOutputIdle?: boolean },
): WatchConfig {
  const contract = agentOutputContract(String(agent))
  return {
    ...DEFAULT_WATCH_CONFIG,
    hardCapMs: contract.hardCapMs,
    settleMs: contract.settleMs ?? DEFAULT_WATCH_CONFIG.settleMs,
    ...(opts?.enableOutputIdle && contract.outputIdleMs !== undefined
      ? { outputIdleMs: contract.outputIdleMs }
      : {}),
  }
}

/**
 * Attempt budget shown in llm.health `{attempt}/{maxAttempts}` — total
 * attempts allowed for the event's failure class (luga review nit 2: a
 * flat maxTransient read `1/5` for expensive-timeout retries). Lifecycle
 * events without a classification show the transient budget, the widest
 * a request could use.
 */
function maxAttemptsForClass(classification?: LlmFailureClass): number {
  switch (classification) {
    case 'expensive-timeout':
      return DEFAULT_WATCH_CONFIG.maxExpensive + 1 // 1 retry = 2 attempts
    case 'auth':
      return 2 // one refresh → one reissue
    case 'permanent':
      return 1
    default:
      return DEFAULT_WATCH_CONFIG.maxTransient
  }
}

/**
 * Emit one llm.health event per watch phase transition (NEW emission sites in
 * the watch wrapper — the five existing llm.call sites stay llm.call-only).
 * Never called on user abort: abort passes through with no health noise.
 */
function emitLlmHealth(
  bus: EventBus,
  req: AgentRuntimeRequest,
  watch: RequestWatch,
  state: LlmHealthState,
  extra?: {
    readonly classification?: LlmFailureClass
    readonly reason?: string
    readonly nextRetryMs?: number
  },
): void {
  const snap = watch.snapshot()
  bus.emit({
    type: 'llm.health',
    eventId: genId('llmh'),
    timestamp: nowIso(),
    bookId: req.bookId,
    ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
    agent: String(req.agent),
    stage: String(req.stage),
    provider: req.route.provider,
    model: req.route.model,
    state,
    attempt: snap.attempt,
    maxAttempts: maxAttemptsForClass(extra?.classification),
    ...(extra?.classification !== undefined
      ? { classification: extra.classification }
      : {}),
    ...(extra?.reason !== undefined ? { reason: extra.reason } : {}),
    ...(extra?.nextRetryMs !== undefined
      ? { nextRetryMs: extra.nextRetryMs }
      : {}),
  })
}

/** Sleep that rejects with AbortError the moment the user aborts. */
function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError())
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(makeAbortError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Race an in-flight attempt against the watch's active deadline and the user
 * signal. On deadline expiry the per-attempt controller is aborted (so the
 * provider call is torn down) and a typed WatchTimeoutError is thrown into
 * the retry classification instead.
 */
async function raceWatchDeadline<T>(
  attempt: Promise<T>,
  watch: RequestWatch,
  signal: AbortSignal | undefined,
  onTimeout: () => void,
): Promise<T> {
  const deadline = watch.nextDeadline()
  let timer: ReturnType<typeof setTimeout> | undefined
  let cleanupAbort: (() => void) | undefined
  const racers: Array<Promise<T | never>> = [attempt]
  if (deadline) {
    racers.push(
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          onTimeout()
          reject(new WatchTimeoutError(deadline.reason))
        }, Math.max(0, deadline.atMs - Date.now()))
      }),
    )
  }
  racers.push(
    new Promise<never>((_, reject) => {
      if (!signal) return
      const onAbort = (): void => reject(makeAbortError())
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
      cleanupAbort = () => signal.removeEventListener('abort', onAbort)
    }),
  )
  try {
    return await Promise.race(racers)
  } finally {
    if (timer) clearTimeout(timer)
    cleanupAbort?.()
  }
}

/**
 * Failure handling shared by both paths: classify, ask the watch for a
 * decision, emit health, refresh OAuth for auth-class retries (the watch
 * never touches the OAuth store — review minor 1), sleep the backoff.
 * Returns the apiKey for the next attempt; rethrows terminal failures.
 */
async function prepareWatchRetry(
  bus: EventBus,
  req: AgentRuntimeRequest,
  watch: RequestWatch,
  modelHandle: ModelHandle,
  oauthStore: OauthStore | undefined,
  err: unknown,
  currentApiKey: string,
): Promise<string> {
  // User abort passes through untouched: no retry, no health event
  // (review minor 4). Watch-deadline aborts surface as WatchTimeoutError
  // before the SDK's own abort rejection can win the race.
  if (isAbortError(err)) throw err
  const reason = err instanceof Error ? err.message : String(err)
  const canRefresh = Boolean(modelHandle.oauth && oauthStore)
  if (classifyFailure(err) === 'auth' && !canRefresh) {
    // No refresh path available — same terminal outcome as before the watch.
    emitLlmHealth(bus, req, watch, 'failed', { classification: 'auth', reason })
    throw err
  }
  const decision = watch.onFailure(err)
  if (decision.kind === 'fail') {
    emitLlmHealth(bus, req, watch, 'failed', {
      classification: decision.class,
      reason,
    })
    throw err
  }
  let apiKey = currentApiKey
  if (decision.class === 'auth') {
    // Late-401: prefer adapter formatRequestAuth; never re-derive provider
    // switches in core when the handle carries a desktop formatter.
    const fresh = await oauthStore!.refresh(modelHandle.oauth!.tokenRef, {
      failedApiKey: currentApiKey,
    })
    if (modelHandle.formatRequestAuth) {
      apiKey = modelHandle.formatRequestAuth(fresh).apiKey
    } else {
      apiKey = formatOauthRequestApiKey(modelHandle.oauth!.providerKey, fresh)
    }
  }
  emitLlmHealth(bus, req, watch, 'retrying', {
    classification: decision.class,
    reason,
    nextRetryMs: decision.delayMs,
  })
  await abortableSleep(decision.delayMs, req.signal)
  return apiKey
}

/**
 * P5-3 smoke fix predicate: provider/model does not support streaming — the
 * stream path falls back to non-streaming complete() for these, so the watch
 * must NOT classify/retry/emit-failed for them.
 */
function isStreamingUnsupportedError(err: unknown): boolean {
  const errMsg = err instanceof Error ? err.message : String(err)
  return (
    /not supported for format/i.test(errMsg) ||
    /streaming.*not supported/i.test(errMsg) ||
    /does not support stream/i.test(errMsg)
  )
}

interface PhysicalProviderFenceAttemptV0 {
  readonly request: AgentRuntimeRequest
  readonly rethrowFenceFailure: () => void
}

/**
 * Install the Muses fence at pi-ai's final transport boundary.  The patched
 * provider SDKs may normalize a synchronous fetch-hook exception into a
 * provider error (and may call the hook again for an SDK-owned retry), so keep
 * the first exact exception out-of-band and restore it before the runner can
 * classify or retry it.  A request counts only after the fence returns: stale
 * attempts therefore remain providerRequestCount=0 and never reach the wire.
 */
function buildPhysicalProviderFenceAttemptV0(
  req: AgentRuntimeRequest,
  onPhysicalStart: () => void,
): PhysicalProviderFenceAttemptV0 {
  let fenceFailed = false
  let fenceFailure: unknown
  const beforePhysicalProviderCall = (phase: 'CONNECT' | 'MODEL_REQUEST' = 'MODEL_REQUEST'): void => {
    try {
      req.beforePhysicalProviderCall?.(phase)
    } catch (cause) {
      if (!fenceFailed) {
        fenceFailed = true
        fenceFailure = cause
      }
      throw cause
    }
    if (phase === 'MODEL_REQUEST') onPhysicalStart()
  }
  return {
    request: { ...req, beforePhysicalProviderCall },
    rethrowFenceFailure: () => {
      if (fenceFailed) throw fenceFailure
    },
  }
}

/**
 * P5-5: build per-call options for pi-ai's complete() / stream().
 *
 * Codex Responses (openai-codex-responses transport) rejects sampling
 * parameters the standard OpenAI APIs accept — confirmed:
 * "Unsupported parameter: temperature". The Codex Responses surface
 * only honors reasoning effort (+ serviceTier / textVerbosity, which
 * we don't set). Anthropic Messages accepts maxTokens and pi-ai drops
 * temperature internally when thinking is on, so only the Codex
 * transport gets the safe subset.
 *
 * This is deliberately a hard fork by transport rather than a
 * try/strip/retry loop: the unsupported-param set is a fixed property
 * of the Codex API, not a per-request surprise, so omitting up front
 * avoids a guaranteed-failed first attempt on every Codex call.
 */
/**
 * Anthropic Messages accepts temperature in the closed range [0, 1]; a
 * persisted value above 1.0 (e.g. the Architect route's 1.2) returns HTTP 400.
 *
 * We CLAMP to the provider ceiling rather than reject or rescale: clamping is
 * the smallest correct normalization at this core dispatch boundary — it
 * preserves the caller's high-sampling intent, only touches out-of-range
 * values, and leaves every in-range temperature byte-identical (so OpenAI-range
 * callers are unaffected because this is applied on the Anthropic path only).
 * Rejecting would turn a recoverable config drift into a hard failure; a linear
 * rescale would silently move in-range values the user deliberately set.
 */
function clampAnthropicTemperature(temperature: number): number {
  if (!Number.isFinite(temperature)) return temperature
  return Math.min(1, Math.max(0, temperature))
}

/** Derive loggable wire temperature from buildLlmCallOptions output. */
export function wireTemperatureFromCallOptions(
  opts: Readonly<Record<string, unknown>>,
): number | null {
  const value = opts.temperature
  return typeof value === 'number' ? value : null
}

function emitApiCallLog(
  handler: ApiCallLogHandler | undefined,
  req: AgentRuntimeRequest,
  modelHandle: ModelHandle,
  effectiveReasoning: ReturnType<typeof resolveEffectiveReasoning>,
  apiKey: string,
): void {
  if (!handler) return
  try {
    const callOptions = buildLlmCallOptions(modelHandle, req, apiKey)
    handler({
      agent: String(req.agent),
      stage: String(req.stage),
      provider: req.route.provider,
      modelSlug: modelHandle.model.id,
      baseURL: modelHandle.model.baseUrl ?? '',
      api: modelHandle.model.api,
      reasoning: Boolean((modelHandle.model as { reasoning?: boolean }).reasoning),
      ...(effectiveReasoning !== undefined ? { reasoningEffort: effectiveReasoning } : {}),
      temperature: req.route.temperature,
      wireTemperature: wireTemperatureFromCallOptions(callOptions),
      ...(req.route.maxTokens !== undefined ? { maxTokens: req.route.maxTokens } : {}),
    })
  } catch {
    // allow-silent-fallback: API-call telemetry is observability-only and
    // must never break the LLM call itself.
  }
}

interface AnthropicThinkingModel {
  readonly id?: string
  readonly reasoning?: boolean
  readonly thinkingLevelMap?: Record<string, string | null>
  readonly reasoningEfforts?: readonly string[]
  readonly adaptiveThinking?: boolean
}

const looseSupportedThinkingLevels =
  piAi.getSupportedThinkingLevels as unknown as (model: unknown) => string[]

/**
 * Map our reasoning-effort vocab to Anthropic's native thinking effort, matching
 * pi-ai's own behavior so reasoning-capable models WITHOUT an explicit
 * thinkingLevelMap (e.g. claude-3-7-sonnet) still enable thinking rather than
 * silently running without it:
 *   - an explicit string map entry wins verbatim (e.g. opus-4-6 xhigh -> 'max');
 *   - an explicit `null` entry marks that level unsupported -> no thinking;
 *   - otherwise, only when pi-ai's getSupportedThinkingLevels reports the level
 *     supported for this model, fall back to the native default
 *     (minimal/low -> 'low', medium -> 'medium', high/xhigh -> 'high'). Adaptive
 *     models that need xhigh -> 'max' carry that in their explicit map, so the
 *     conservative non-adaptive fallback is 'high'.
 * Returns undefined whenever thinking must NOT be enabled (no model, explicit
 * null, or an unsupported level).
 */
function resolveAnthropicNativeEffort(
  model: AnthropicThinkingModel | undefined,
  effective: string,
): string | undefined {
  if (!model) return undefined
  if (model.reasoningEfforts?.includes(effective)) {
    return effective === 'minimal' ? 'low' : effective
  }
  const compatibleEffective = effective === 'max' ? 'xhigh' : effective
  const entry = model.thinkingLevelMap?.[compatibleEffective]
  if (entry === null) return undefined
  if (typeof entry === 'string' && entry.length > 0) return entry
  if (!looseSupportedThinkingLevels(model).includes(compatibleEffective)) return undefined
  switch (compatibleEffective) {
    case 'minimal':
    case 'low':
      return 'low'
    case 'medium':
      return 'medium'
    case 'high':
    case 'xhigh':
      return 'high'
    default:
      return undefined
  }
}

/**
 * pi-ai 0.74.2 only recognizes Anthropic 4.6/4.7 aliases as adaptive. Prefer
 * live Models API metadata, then use a forward-compatible family/version
 * threshold so newly released public aliases do not fall back to removed
 * `budget_tokens` thinking.
 */
export function supportsAnthropicAdaptiveThinking(
  model: AnthropicThinkingModel | undefined,
): boolean {
  if (!model) return false
  if (model.adaptiveThinking !== undefined) return model.adaptiveThinking
  if (typeof model.id !== 'string') return false
  const match =
    /(?:^|\/)claude-(opus|sonnet|fable|mythos)[-.](\d+)(?:[-.](\d+))?/i.exec(
      model.id,
    )
  if (!match) return false
  const family = match[1]?.toLowerCase()
  const major = Number(match[2])
  const minor = Number(match[3] ?? 0)
  if (family === 'fable' || family === 'mythos') return major >= 5
  return major > 4 || (major === 4 && minor >= 6)
}

/** Replace pi-ai's legacy budget payload with Anthropic's adaptive wire shape. */
export function normalizeAnthropicAdaptivePayload(
  payload: unknown,
  effort: string,
): unknown | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const params = payload as Record<string, unknown>
  const previousThinking =
    typeof params.thinking === 'object' && params.thinking !== null
      ? (params.thinking as Record<string, unknown>)
      : undefined
  const display =
    typeof previousThinking?.display === 'string'
      ? { display: previousThinking.display }
      : {}
  const previousOutputConfig =
    typeof params.output_config === 'object' && params.output_config !== null
      ? (params.output_config as Record<string, unknown>)
      : {}
  params.thinking = { type: 'adaptive', ...display }
  params.output_config = { ...previousOutputConfig, effort }
  delete params.temperature
  delete params.top_p
  delete params.top_k
  return params
}

function directToolChoice(
  api: string,
  choice: AgentRuntimeRequest['toolChoice'],
): string | undefined {
  if (choice === undefined) return undefined
  if (api === 'openai-responses' || api === 'openai-codex-responses') return undefined
  if (choice !== 'required') return choice
  if (
    api === 'anthropic-messages'
    || api === 'amazon-bedrock'
    || api === 'google'
    || api === 'google-vertex'
    || api === 'google-gemini-cli'
  ) {
    return 'any'
  }
  return 'required'
}

/** pi-ai currently hard-codes Codex Responses to `auto` and does not expose
 * toolChoice on either Responses transport. Both transports support onPayload,
 * so enforce the provider-neutral policy at the final wire boundary. */
export function injectResponsesToolChoice(
  payload: unknown,
  choice: AgentRuntimeRequest['toolChoice'],
): unknown | undefined {
  if (choice === undefined) return undefined
  if (typeof payload !== 'object' || payload === null) return undefined
  const params = payload as Record<string, unknown>
  params.tool_choice = choice
  return params
}

function payloadTransform(
  modelHandle: ModelHandle,
  req: AgentRuntimeRequest,
  toolChoice: AgentRuntimeRequest['toolChoice'],
  anthropicNativeEffort: string | undefined,
  anthropicAdaptiveThinking: boolean,
): ((payload: unknown) => unknown) | undefined {
  const isAnthropic = modelHandle.api === 'anthropic-messages'
  const isResponses =
    modelHandle.api === 'openai-responses'
    || modelHandle.api === 'openai-codex-responses'
  const needsTransform =
    anthropicAdaptiveThinking
    || (req.cacheBoundaryMessageIndex !== undefined && isAnthropic)
    || (toolChoice !== undefined && isResponses)
  if (!needsTransform) return undefined

  return (payload: unknown) => {
    let next = payload
    if (anthropicAdaptiveThinking && anthropicNativeEffort !== undefined) {
      next = normalizeAnthropicAdaptivePayload(next, anthropicNativeEffort) ?? next
    }
    if (req.cacheBoundaryMessageIndex !== undefined && isAnthropic) {
      next =
        injectAnthropicCacheBoundary(next, req.cacheBoundaryMessageIndex)
        ?? next
    }
    if (isResponses) {
      next = injectResponsesToolChoice(next, toolChoice) ?? next
    }
    return next
  }
}

export function buildLlmCallOptions(
  modelHandle: ModelHandle,
  req: AgentRuntimeRequest,
  apiKey: string,
): Record<string, unknown> {
  const isCodexResponses = modelHandle.api === 'openai-codex-responses'
  const isAnthropic = modelHandle.api === 'anthropic-messages'
  const reasoningEffort = resolveEffectiveReasoning(
    req.reasoningEffort,
    req.route.reasoningEffort,
    (modelHandle as { model?: Model<string> }).model,
  )
  const anthropicNativeEffort =
    isAnthropic && reasoningEffort !== undefined
      ? resolveAnthropicNativeEffort(
          modelHandle.model as AnthropicThinkingModel | undefined,
          reasoningEffort,
        )
      : undefined
  const anthropicThinking =
    typeof anthropicNativeEffort === 'string' && anthropicNativeEffort.length > 0
  const anthropicAdaptiveThinking =
    anthropicThinking
    && supportsAnthropicAdaptiveThinking(
      modelHandle.model as AnthropicThinkingModel | undefined,
    )
  const requestedToolChoice = req.tools && req.tools.length > 0
    ? req.toolChoice
    : undefined
  const toolChoice = directToolChoice(modelHandle.api, requestedToolChoice)
  const onPayload = payloadTransform(
    modelHandle,
    req,
    requestedToolChoice,
    anthropicNativeEffort,
    anthropicAdaptiveThinking,
  )

  // P9: preset+partial sets omitUnknownOptions (API-key or OAuth). Legacy
  // partial+oauth remains as compat. Custom/proxy must leave the flag unset
  // so temperature + maxTokens stay (historical Volcano Ark 4096 trap).
  if (
    modelHandle.omitUnknownOptions
    || (modelHandle.metadataStatus === 'partial' && modelHandle.oauth)
  ) {
    return {
      apiKey,
      ...(req.signal ? { signal: req.signal } : {}),
      ...(modelHandle.headers ? { headers: modelHandle.headers } : {}),
      ...(toolChoice ? { toolChoice } : {}),
      ...(onPayload ? { onPayload } : {}),
      ...(req.beforePhysicalProviderCall
        ? { beforePhysicalProviderCall: req.beforePhysicalProviderCall }
        : {}),
    }
  }
  // Codex Responses (openai-codex-responses) rejects temperature + maxTokens.
  // Anthropic (anthropic-messages) accepts maxTokens; its temperature + thinking
  // are handled natively below (pi-ai's streamAnthropic reads native options,
  // NOT the OpenAI-style reasoningEffort).
  // pi-ai's low-level complete()/stream() (which we call) read the OpenAI-style
  // effort from `options.reasoningEffort`. The `reasoning` key is only honoured
  // by the *Simple variants; passing it to the low-level API silently dropped
  // the effort (buildBaseOptions strips it), so deepseek-format models received
  // thinking:{type:"disabled"} and never thought. Send reasoningEffort.
  // Anthropic-messages needs PROVIDER-NATIVE reasoning: pi-ai's streamAnthropic
  // only enables adaptive thinking (and suppresses temperature) when it sees
  // `thinkingEnabled` + `effort` — it ignores `reasoningEffort`. Map our vocab
  // effort to the native wire level the same way pi-ai does (see
  // resolveAnthropicNativeEffort), so reasoning-capable models WITHOUT an
  // explicit thinkingLevelMap (e.g. claude-3-7-sonnet) still think.
  return {
    apiKey,
    // temperature:
    //  - Codex: omit (rejects it).
    //  - Anthropic + thinking on: omit — Anthropic requires temperature unset
    //    under extended thinking, and pi-ai suppresses it once thinkingEnabled.
    //  - Anthropic no-thinking: clamp to the provider range [0,1]. Anthropic's
    //    max is 1.0, so a persisted 1.2 (the Architect route) returns HTTP 400.
    //  - all other transports: pass the route temperature through unchanged.
    ...(isCodexResponses || (isAnthropic && anthropicThinking)
      ? {}
      : {
          temperature: isAnthropic
            ? clampAnthropicTemperature(req.route.temperature)
            : req.route.temperature,
        }),
    // ALWAYS send an explicit max_tokens (route override first, then the
    // model's metadata ceiling): pi-ai only puts max_tokens on the wire when
    // options.maxTokens is set — model.maxTokens alone is metadata. Omitting
    // it hands the provider its server-side default (Volcano Ark: 4096),
    // which a reasoning model burns entirely on thinking before writing a
    // word (runs fb2803ef / 29430a74). opencode works against the same
    // sites precisely because it sends the registry output limit explicitly.
    ...(!isCodexResponses
      && (req.route.maxTokens ?? modelHandle.model?.maxTokens) !== undefined
      ? { maxTokens: req.route.maxTokens ?? modelHandle.model?.maxTokens }
      : {}),
    // reasoning: Anthropic uses native thinkingEnabled + mapped effort; every
    // other transport keeps the OpenAI-style reasoningEffort (unchanged). A
    // reasoning Anthropic model whose level is unsupported (native undefined)
    // sends neither — it simply runs without thinking.
    ...(anthropicThinking
      ? { thinkingEnabled: true, effort: anthropicNativeEffort }
      : !isAnthropic && reasoningEffort !== undefined
        ? { reasoningEffort }
        : {}),
    ...(anthropicAdaptiveThinking ? { interleavedThinking: false } : {}),
    ...(req.signal ? { signal: req.signal } : {}),
    ...(modelHandle.headers ? { headers: modelHandle.headers } : {}),
    ...(toolChoice ? { toolChoice } : {}),
    // Audit Token Economy v1 (spec §4.2): pi-ai's Anthropic auto-breakpoints
    // cover the system block and the LAST user message; the shared-bundle /
    // module-tail boundary in the middle needs its own explicit breakpoint
    // so sibling audit calls read the bundle prefix at cache price. Other
    // providers ignore the field (their prefix caching is automatic).
    ...(onPayload ? { onPayload } : {}),
    ...(req.beforePhysicalProviderCall
      ? { beforePhysicalProviderCall: req.beforePhysicalProviderCall }
      : {}),
  }
}

/**
 * Set an ephemeral cache_control breakpoint on the last content block of
 * `payload.messages[messageIndex]` (the Anthropic payload's messages array
 * excludes the system block, so index 0 = the first user message). Returns
 * the mutated payload, or undefined (= keep payload unchanged) when the
 * shape doesn't match — NoSilentFallback does not apply: a missed
 * breakpoint degrades to full price, never to wrong behavior.
 */
export function injectAnthropicCacheBoundary(
  payload: unknown,
  messageIndex: number,
): unknown | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const params = payload as { messages?: Array<{ content?: unknown }> }
  const message = params.messages?.[messageIndex]
  if (!message) return undefined
  const content = message.content
  if (typeof content === 'string') {
    message.content = [
      { type: 'text', text: content, cache_control: { type: 'ephemeral' } },
    ]
    return payload
  }
  if (Array.isArray(content) && content.length > 0) {
    const last = content[content.length - 1] as Record<string, unknown>
    last['cache_control'] = { type: 'ephemeral' }
    return payload
  }
  return undefined
}

/**
 * Ship4 B2 (E16①): one-shot provider reroute on content-filter rejection.
 * Wraps both runtime dispatch paths (execute + stream). Rules:
 * - only fires when the failure classifies as 'content-filter';
 * - takes the FIRST alternate that differs from the primary route — never a
 *   retry loop (防烧钱: same prompt costs money on every provider it visits);
 * - the reroute is announced via a degradation event (NoSilentFallback) and
 *   the rerouted result is marked degraded with a dedicated stopReason;
 * - a second content-filter verdict surfaces with the 已换线 prefix; any
 *   other failure from the alternate surfaces unchanged.
 * Each inner dispatch still emits its own llm.call event (failed + then
 * whatever the alternate does), so the ledger shows both calls.
 */
export async function withContentFilterReroute(
  bus: EventBus,
  req: AgentRuntimeRequest,
  run: (req: AgentRuntimeRequest) => Promise<AgentRuntimeResult>,
): Promise<AgentRuntimeResult> {
  try {
    return await run(req)
  } catch (err) {
    if (classifyFailure(err) !== 'content-filter') throw err
    const alternate = (req.alternateRoutes ?? []).find(
      (r) => r.provider !== req.route.provider || r.model !== req.route.model,
    )
    if (!alternate) throw err
    const originalMessage = err instanceof Error ? err.message : String(err)
    bus.emit({
      type: 'degradation',
      eventId: genId('deg'),
      timestamp: nowIso(),
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      source: 'content-filter-reroute',
      reason: originalMessage,
      attemptedAction:
        `${req.agent} ${req.stage} via ${req.route.provider}/${req.route.model}`,
      fallbackAction:
        `content-filter rejection — re-dispatching once via ${alternate.provider}/${alternate.model}`,
    })
    let result: AgentRuntimeResult
    try {
      // Alternates are consumed: the rerouted dispatch carries none, so a
      // second content-filter verdict cannot cascade into a provider tour.
      result = await run({ ...req, route: alternate, alternateRoutes: [] })
    } catch (err2) {
      if (classifyFailure(err2) === 'content-filter') {
        throw new Error(`内容审查拒绝，已自动换线仍失败 — ${originalMessage}`)
      }
      throw err2
    }
    return {
      ...result,
      status: 'degraded',
      stopReason: 'content-filter-rerouted',
    }
  }
}

export async function executeWithInstrumentation(
  providerStore: ProviderStoreReadable,
  bus: EventBus,
  verboseHandler: VerboseCallHandler | undefined,
  req: AgentRuntimeRequest,
  apiCallLogHandler?: ApiCallLogHandler,
  oauthStore?: OauthStore,
  priorProviderRequestCount = 0,
): Promise<AgentRuntimeResult> {
  const profile = providerStore.get(req.route.provider)
  if (!profile) {
    throw new Error(`ProviderNotFound: ${req.route.provider}`)
  }

  const modelHandle = getModelHandle(
    profile,
    req.route.model,
    (id) => providerStore.getPreset(id),
    oauthStore,
    providerStore.resolveRuntimeModel?.(profile.id, req.route.model)
      ?? providerStore.resolveModelDescriptor?.(profile.id, req.route.model),
  )
  const effectiveReasoning = resolveEffectiveReasoning(
    req.reasoningEffort,
    req.route.reasoningEffort,
    (modelHandle.model as Model<string> | undefined),
  )

  const start = Date.now()
  const promptHash = hashMessages(
    req.messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  )

  if (!req.route.matched) {
    bus.emit({
      type: 'degradation',
      eventId: genId('deg'),
      timestamp: nowIso(),
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      source: 'router',
      reason: 'no route matched the query; fell back to defaults',
      attemptedAction: `route for agent=${req.agent}`,
      fallbackAction: `using defaults model=${req.route.model}`,
    })
  }

  const sessionId = req.sessionId ?? genId('session')
  let providerRequestCount = priorProviderRequestCount

  emitApiCallLog(
    apiCallLogHandler,
    req,
    modelHandle,
    effectiveReasoning,
    modelHandle.apiKey,
  )

  try {
    // LLM hardening T4: watch loop with classified auto-retry. The former
    // one-off 401-refresh block (P5-5 T7) is folded into the auth class
    // inside prepareWatchRetry.
    const watch = createRequestWatch(watchConfigForAgent(req.agent), () =>
      Date.now(),
    )
    let apiKey = modelHandle.apiKey
    let response: AssistantMessage
    for (;;) {
      watch.start()
      emitLlmHealth(bus, req, watch, 'connecting')
      // complete() exposes no first-byte signal, so the whole call runs
      // under the wall-clock hard cap (streaming phase). TTFB never applies
      // here — killing a slow non-streaming generation at 90s would violate
      // the no-idle-detection iron rule.
      watch.firstByte()
      emitLlmHealth(bus, req, watch, 'streaming')
      const attemptController = new AbortController()
      const attemptSignal = req.signal
        ? AbortSignal.any([req.signal, attemptController.signal])
        : attemptController.signal
      const physicalAttempt = buildPhysicalProviderFenceAttemptV0(
        { ...req, signal: attemptSignal },
        () => { providerRequestCount += 1 },
      )
      const attemptReq = physicalAttempt.request
      try {
        const attempt = complete(
          modelHandle.model,
          toPiAiContext(attemptReq, modelHandle),
          buildLlmCallOptions(modelHandle, attemptReq, apiKey),
        )
        attempt.catch(() => {}) // a raced-out attempt may reject after we settle
        response = await raceWatchDeadline(attempt, watch, req.signal, () =>
          attemptController.abort(),
        )
        physicalAttempt.rethrowFenceFailure()
        watch.succeed()
        emitLlmHealth(bus, req, watch, 'ok')
        break
      } catch (err) {
        physicalAttempt.rethrowFenceFailure()
        apiKey = await prepareWatchRetry(
          bus,
          req,
          watch,
          modelHandle,
          oauthStore,
          err,
          apiKey,
        )
      }
    }
    const recoveredMissingFinishReason =
      isRecoverableMissingFinishReason(response)
    if (recoveredMissingFinishReason) {
      emitMissingFinishReasonRecovery(bus, req)
    } else {
      assertProviderResponseOk(response)
    }
    const artifacts = collectArtifacts(response, modelHandle)
    const providerDegradedStopReason = degradedProviderStopReason(response)
    const isSilentFailure =
      artifacts.promptTokens === 0
      && artifacts.completionTokens === 0
      && artifacts.content.trim().length === 0
      && !(artifacts.toolCalls && artifacts.toolCalls.length > 0)

    if (isSilentFailure) {
      bus.emit({
        type: 'degradation',
        eventId: genId('deg'),
        timestamp: nowIso(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        source: 'pi-runner.silentFailureDetection',
        reason:
          'LLM call returned zero tokens AND empty content — likely provider quota '
          + 'exhausted, upstream rate limit, or a stub provider that forgot to '
          + 'report failures explicitly',
        attemptedAction:
          `${req.agent} ${req.stage} via ${req.route.provider}/${req.route.model}`,
        fallbackAction:
          'LlmCallEvent marked status:degraded; caller receives empty response',
      })
    }

    const status: LlmCallStatus = isSilentFailure
      ? 'degraded'
      : recoveredMissingFinishReason
        ? 'degraded'
      : providerDegradedStopReason !== undefined
        ? 'degraded'
      : req.route.matched
        ? 'success'
        : 'degraded'
    const resultStopReason =
      providerDegradedStopReason
      ?? (recoveredMissingFinishReason ? 'missing_finish_reason' : undefined)
      ?? (isSilentFailure ? 'silent_failure' : undefined)

    const event = makeLlmCallEvent({
      req,
      promptHash,
      start,
      status,
      stopReason: resultStopReason,
      usage: artifacts.usage,
      promptTokens: artifacts.promptTokens,
      completionTokens: artifacts.completionTokens,
      cost: artifacts.cost,
      providerRequestCount,
    })
    bus.emit(event)

    if (verboseHandler) {
      try {
        verboseHandler({
          event,
          messages: req.messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
          response: artifacts.content,
        })
      } catch (verboseErr) {
        bus.emit({
          type: 'degradation',
          eventId: genId('deg'),
          timestamp: nowIso(),
          bookId: req.bookId,
          ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
          source: 'pi-runner.verbosePromptLogger',
          reason:
            verboseErr instanceof Error
              ? verboseErr.message
              : String(verboseErr),
          attemptedAction: 'write verbose prompt log to disk',
          fallbackAction:
            'logged via degradation event; LLM call result still returned',
        })
      }
    }

    return {
      content: artifacts.content,
      sessionId,
      ...degradedResultFields(status, resultStopReason),
      ...(artifacts.usage
        ? {
            tokens: {
              prompt: artifacts.promptTokens,
              completion: artifacts.completionTokens,
              ...cacheTokenFields(artifacts.usage),
            },
          }
        : {}),
      ...(artifacts.cost !== undefined ? { cost: artifacts.cost } : {}),
      ...(artifacts.toolCalls ? { toolCalls: artifacts.toolCalls } : {}),
    }
  } catch (err) {
    const event = makeLlmCallEvent({
      req,
      promptHash,
      start,
      status: 'failed',
      providerRequestCount,
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    bus.emit(event)
    throw err
  }
}

export async function executeStreamWithInstrumentation(
  providerStore: ProviderStoreReadable,
  bus: EventBus,
  verboseHandler: VerboseCallHandler | undefined,
  req: AgentRuntimeRequest,
  callbacks: AgentRuntimeStreamCallbacks,
  apiCallLogHandler?: ApiCallLogHandler,
  oauthStore?: OauthStore,
): Promise<AgentRuntimeResult> {
  const profile = providerStore.get(req.route.provider)
  if (!profile) {
    throw new Error(`ProviderNotFound: ${req.route.provider}`)
  }

  const modelHandle = getModelHandle(
    profile,
    req.route.model,
    (id) => providerStore.getPreset(id),
    oauthStore,
    providerStore.resolveRuntimeModel?.(profile.id, req.route.model)
      ?? providerStore.resolveModelDescriptor?.(profile.id, req.route.model),
  )
  const effectiveReasoning = resolveEffectiveReasoning(
    req.reasoningEffort,
    req.route.reasoningEffort,
    (modelHandle.model as Model<string> | undefined),
  )

  const start = Date.now()
  const promptHash = hashMessages(
    req.messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  )

  if (!req.route.matched) {
    bus.emit({
      type: 'degradation',
      eventId: genId('deg'),
      timestamp: nowIso(),
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      source: 'router',
      reason: 'no route matched the query; fell back to defaults',
      attemptedAction: `route for agent=${req.agent}`,
      fallbackAction: `using defaults model=${req.route.model}`,
    })
  }

  const sessionId = req.sessionId ?? genId('session')
  let providerRequestCount = 0

  emitApiCallLog(
    apiCallLogHandler,
    req,
    modelHandle,
    effectiveReasoning,
    modelHandle.apiKey,
  )

  let text = ''
  let thinking = ''
  let recoveredMissingFinishReason = false
  let settledAfterTerminalSentinel = false
  let terminalSentinelSeen = false
  const terminalSentinel = terminalSentinelForAgent(req.agent)

  try {
    throwIfAborted(req.signal)
    // LLM hardening T4: watch loop with classified auto-retry. Deadlines are
    // wall-clock ceilings (TTFB, per-agent hard cap, optional Architect
    // output-idle refreshed by non-empty text/thinking, sentinel settle) —
    // Writer still has no generic pre-sentinel idle kill.
    const watch = createRequestWatch(
      watchConfigForAgent(req.agent, { enableOutputIdle: true }),
      () => Date.now(),
    )
    let apiKey = modelHandle.apiKey
    let finalMessage: AssistantMessage | undefined

    attempts: for (;;) {
      // Ship 5 layer-1: PER-ATTEMPT delivery boundary (fresh per attempt). A
      // retry re-streams from scratch, so any TEXT token or PARTIAL/COMPLETED
      // tool call that already reached live consumers keeps the attempt
      // fail-closed (double-delivery / side-effect guard). Thinking deltas
      // are delivered live too (P5-3 shipped UX — deliberately no
      // buffer-then-flush), but a thinking-only attempt dying on a
      // transient-classified error is rolled back via the onAttemptRollback
      // signal and retried (THINKING_ONLY_STREAM_MAX_ATTEMPTS cap).
      let attemptTextDelivered = false
      let attemptThinkingDelivered = false
      let attemptToolCallPartialDelivered = false
      let attemptToolCallCompleted = false
      watch.start()
      emitLlmHealth(bus, req, watch, 'connecting')
      const streamController = new AbortController()
      const streamSignal = req.signal
        ? AbortSignal.any([req.signal, streamController.signal])
        : streamController.signal
      const physicalAttempt = buildPhysicalProviderFenceAttemptV0(
        { ...req, signal: streamSignal },
        () => { providerRequestCount += 1 },
      )
      const streamReq = physicalAttempt.request
      try {
        const stream = piAi.stream(
          modelHandle.model,
          toPiAiContext(streamReq, modelHandle),
          buildLlmCallOptions(modelHandle, streamReq, apiKey),
        )
        const iterator = stream[Symbol.asyncIterator]()

        for (;;) {
          // Remaining time to the watch's active deadline: TTFB while
          // connecting, min(hard cap, output-idle) while streaming, settle
          // cap while settling. Recomputed per event so Architect
          // output-idle can refresh on real text/thinking; settle-cap and
          // hard-cap still never extend from trailing frames.
          const deadline = watch.nextDeadline()
          const idleMs = deadline
            ? Math.max(0, deadline.atMs - Date.now())
            : undefined
          const next = iterator.next()
          next.catch(() => {}) // a raced-out provider may reject after we settle
          const nextResult = await nextStreamEvent(next, req.signal, idleMs)
          if (nextResult === 'timeout') {
            streamController.abort()
            const returned = iterator.return?.()
            returned?.catch(() => {})
            if (deadline?.reason === 'settle-cap') {
              // Settle the prose call even if upstream never sends 'done'
              // (the original e054f42a fix, now a wall-clock cap anchored at
              // the sentinel instead of a per-event idle).
              settledAfterTerminalSentinel = true
              break attempts
            }
            // TTFB / hard cap / output-idle expiry → typed failure into classification.
            throw new WatchTimeoutError(deadline!.reason)
          }
          if (nextResult.done) break attempts

          const event = nextResult.value
          throwIfAborted(req.signal)
          if (watch.snapshot().phase === 'connecting') {
            // Any first stream event ends the TTFB window: pi-ai pushes
            // 'start' as soon as the provider's response headers arrive,
            // BEFORE any (possibly minutes-long) buffered thinking.
            watch.firstByte()
            emitLlmHealth(bus, req, watch, 'streaming')
          }
          watch.event()

          switch (event.type) {
            case 'text_delta': {
              if (event.delta.length > 0) {
                watch.outputActivity()
              }
              text += event.delta
              attemptTextDelivered = true
              callbacks.onTextDelta?.(event.delta)
              if (
                !terminalSentinelSeen
                && terminalSentinel !== undefined
                && hasStandaloneTerminalSentinel(text, terminalSentinel)
              ) {
                terminalSentinelSeen = true
                watch.sentinelSeen()
                emitLlmHealth(bus, req, watch, 'settling')
              }
              throwIfAborted(req.signal)
              break
            }
            case 'thinking_delta': {
              if (event.delta.length > 0) {
                watch.outputActivity()
              }
              thinking += event.delta
              attemptThinkingDelivered = true
              callbacks.onThinkingDelta?.(event.delta)
              throwIfAborted(req.signal)
              break
            }
            case 'toolcall_start':
            case 'toolcall_delta': {
              // Forward start/delta so upper layers can stream tool args.
              // All partial/block access is optional — malformed events must
              // never throw (shared stream loop for every agent).
              if (callbacks.onToolCallDelta) {
                const partial = event.partial as
                  | { content?: readonly unknown[] }
                  | null
                  | undefined
                const content = partial?.content
                const block =
                  Array.isArray(content) ? content[event.contentIndex] : undefined
                const record =
                  block !== null && typeof block === 'object'
                    ? (block as Record<string, unknown>)
                    : undefined
                const toolName =
                  record && typeof record.name === 'string'
                    ? record.name
                    : undefined
                const rawArgs = record?.arguments
                const partialArgs =
                  rawArgs !== null
                  && typeof rawArgs === 'object'
                  && !Array.isArray(rawArgs)
                    ? (rawArgs as Record<string, unknown>)
                    : undefined
                // Mark delivery before invoking the callback. A consumer may
                // persist/broadcast successfully and then throw; that attempt
                // is still externally visible and must never be replayed.
                attemptToolCallPartialDelivered = true
                callbacks.onToolCallDelta({
                  toolName,
                  partialArgs,
                  rawDelta:
                    event.type === 'toolcall_delta' ? (event.delta ?? '') : '',
                })
              }
              // Pure tool-call streams never emit text_delta; refresh
              // output-idle so the watchdog does not kill long arg generation.
              if (
                event.type === 'toolcall_delta'
                && typeof event.delta === 'string'
                && event.delta.length > 0
              ) {
                watch.outputActivity()
              }
              break
            }
            case 'toolcall_end': {
              attemptToolCallCompleted = true
              callbacks.onToolCall?.(event.toolCall)
              break
            }
            case 'done': {
              finalMessage = event.message
              break
            }
            case 'error': {
              physicalAttempt.rethrowFenceFailure()
              finalMessage = event.error
              // P5-3 fix: pi-ai delivers stop-induced cancellation as an error event
              // with stopReason='aborted'. Promote to AbortError so session-handlers
              // classifies the finalize as outcome.aborted (preserves ⏸ chip),
              // not a generic error (red ✗ chip).
              if (event.error.stopReason === 'aborted') {
                throw makeAbortError()
              }
              if (
                isRecoverableMissingFinishReason(event.error, {
                  text,
                  thinking,
                })
              ) {
                recoveredMissingFinishReason = true
                emitMissingFinishReasonRecovery(bus, req)
              } else {
                assertProviderResponseOk(event.error)
              }
              break
            }
            default:
              break
          }
        }
      } catch (err) {
        physicalAttempt.rethrowFenceFailure()
        // User abort and the streaming-unsupported fallback keep their
        // existing outer-catch semantics (no health noise for either).
        if (isAbortError(err)) throw err
        if (isStreamingUnsupportedError(err)) throw err
        const failTyped = (): never => {
          // Partial output already reached live consumers — retrying would
          // double-deliver. Fail typed; manual retry via existing affordances.
          emitLlmHealth(bus, req, watch, 'failed', {
            classification: classifyFailure(err),
            reason: err instanceof Error ? err.message : String(err),
          })
          throw err
        }
        if (
          attemptTextDelivered
          || attemptToolCallPartialDelivered
          || attemptToolCallCompleted
        ) {
          failTyped()
        }
        if (attemptThinkingDelivered) {
          // Ship 5 layer-1: thinking-only failure. Retry only on a
          // transient-classified error within the attempt cap — anything else
          // keeps the pre-Ship-5 typed-failure behavior (fail-closed). The
          // attempt's thinking was streamed live, so the retry is preceded by
          // an explicit rollback signal. Consumers that cannot roll back must
          // fail closed instead of persisting duplicate thinking.
          const rollbackAttempt = callbacks.onAttemptRollback ?? failTyped()
          if (
            classifyFailure(err) !== 'transient'
            || watch.snapshot().attempt >= THINKING_ONLY_STREAM_MAX_ATTEMPTS
          ) {
            failTyped()
          }
          rollbackAttempt({
            attempt: watch.snapshot().attempt,
            reason: err instanceof Error ? err.message : String(err),
          })
        }
        apiKey = await prepareWatchRetry(
          bus,
          req,
          watch,
          modelHandle,
          oauthStore,
          err,
          apiKey,
        )
        // Discard attempt-local accumulation before re-streaming (a rolled
        // back attempt's live consumers were already signaled above).
        text = ''
        thinking = ''
        finalMessage = undefined
        recoveredMissingFinishReason = false
        continue attempts
      }
    }
    watch.succeed()
    emitLlmHealth(bus, req, watch, 'ok')

    const artifacts = finalMessage
      ? collectArtifacts(finalMessage, modelHandle)
      : {
          content: text,
          usage: undefined,
          promptTokens: 0,
          completionTokens: 0,
          cost: undefined,
        }
    const content = text.length > 0 ? text : artifacts.content
    const degradedStopReason = finalMessage
      ? degradedProviderStopReason(finalMessage)
      : settledAfterTerminalSentinel
        ? STREAM_TERMINAL_SENTINEL_STOP_REASON
        : 'stream_closed_without_done'
    const observedThinking =
      thinking.length > 0 || !finalMessage
        ? thinking
        : collectThinking(finalMessage)
    const isSilentFailure =
      content.trim().length === 0 && observedThinking.trim().length === 0
      && !(artifacts.toolCalls && artifacts.toolCalls.length > 0)

    if (isSilentFailure) {
      bus.emit({
        type: 'degradation',
        eventId: genId('deg'),
        timestamp: nowIso(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        source: 'pi-runner.silentFailureDetection',
        reason:
          'LLM stream returned empty content and empty thinking — likely provider quota '
          + 'exhausted, upstream rate limit, or a stub provider that forgot to '
          + 'report failures explicitly',
        attemptedAction:
          `${req.agent} ${req.stage} via ${req.route.provider}/${req.route.model}`,
        fallbackAction:
          'LlmCallEvent marked status:degraded; caller receives empty response',
      })
    }

    const status: LlmCallStatus = isSilentFailure
      ? 'degraded'
      : recoveredMissingFinishReason
        ? 'degraded'
      : degradedStopReason !== undefined
        ? 'degraded'
      : req.route.matched
        ? 'success'
        : 'degraded'
    const resultStopReason =
      degradedStopReason
      ?? (recoveredMissingFinishReason ? 'missing_finish_reason' : undefined)
      ?? (isSilentFailure ? 'silent_failure' : undefined)

    const event = makeLlmCallEvent({
      req,
      promptHash,
      start,
      status,
      stopReason: resultStopReason,
      usage: artifacts.usage,
      promptTokens: artifacts.promptTokens,
      completionTokens: artifacts.completionTokens,
      cost: artifacts.cost,
      providerRequestCount,
    })
    bus.emit(event)

    if (verboseHandler) {
      try {
        verboseHandler({
          event,
          messages: req.messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
          response: content,
        })
      } catch (verboseErr) {
        bus.emit({
          type: 'degradation',
          eventId: genId('deg'),
          timestamp: nowIso(),
          bookId: req.bookId,
          ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
          source: 'pi-runner.verbosePromptLogger',
          reason:
            verboseErr instanceof Error
              ? verboseErr.message
              : String(verboseErr),
          attemptedAction: 'write verbose prompt log to disk',
          fallbackAction:
            'logged via degradation event; LLM call result still returned',
        })
      }
    }

    return {
      content,
      sessionId,
      ...degradedResultFields(status, resultStopReason),
      ...(artifacts.usage
        ? {
            tokens: {
              prompt: artifacts.promptTokens,
              completion: artifacts.completionTokens,
              ...cacheTokenFields(artifacts.usage),
            },
          }
        : {}),
      ...(artifacts.cost !== undefined ? { cost: artifacts.cost } : {}),
      ...(artifacts.toolCalls ? { toolCalls: artifacts.toolCalls } : {}),
    }
  } catch (err) {
    // Abort wins outright — never fall back, never swallow.
    if (err instanceof Error && err.name === 'AbortError') {
      const event = makeLlmCallEvent({
        req,
        promptHash,
        start,
        status: 'failed',
        providerRequestCount,
        errorMessage: err.message,
      })
      bus.emit(event)
      throw err
    }

    // P5-3 smoke fix: detect provider/model that does not support streaming
    // (e.g. qwen3.7-max via OpenAI-compat returns 401 "Model X is not
    // supported for format oa-compat") and fall back to the non-streaming
    // path so the user doesn't see a hard error. Forward the final content
    // as a single text_delta so the streaming consumer (renderer reducer)
    // still sees the content arrive via the callback it registered.
    const errMsg = err instanceof Error ? err.message : String(err)
    if (isStreamingUnsupportedError(err)) {
      bus.emit({
        type: 'degradation',
        eventId: genId('deg'),
        timestamp: nowIso(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        source: 'pi-runner.stream',
        reason: `provider/model does not support streaming: ${errMsg}`,
        attemptedAction: 'pi.stream() chat call',
        fallbackAction: 'retry via non-streaming pi.complete() and emit content as one text_delta',
      })
      const result = await executeWithInstrumentation(
        providerStore,
        bus,
        verboseHandler,
        req,
        apiCallLogHandler,
        oauthStore,
        providerRequestCount,
      )
      if (result.content) callbacks.onTextDelta?.(result.content)
      return result
    }

    const event = makeLlmCallEvent({
      req,
      promptHash,
      start,
      status: 'failed',
      providerRequestCount,
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    bus.emit(event)
    throw err
  }
}

async function nextStreamEvent<T>(
  next: Promise<IteratorResult<T>>,
  signal: AbortSignal | undefined,
  idleMs: number | undefined,
): Promise<IteratorResult<T> | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cleanupAbort: (() => void) | undefined
  // No idle timeout when idleMs is undefined — race only next vs abort.
  const timeout =
    idleMs === undefined
      ? undefined
      : new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), idleMs)
        })
  const aborted = new Promise<never>((_, reject) => {
    if (!signal) return
    const onAbort = (): void => reject(makeAbortError())
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
    cleanupAbort = () => signal.removeEventListener('abort', onAbort)
  })
  try {
    const racers: Array<Promise<IteratorResult<T> | 'timeout' | never>> = [next, aborted]
    if (timeout) racers.push(timeout)
    return await Promise.race(racers)
  } finally {
    if (timer) clearTimeout(timer)
    cleanupAbort?.()
  }
}

function makeAbortError(): Error {
  const err = new Error('aborted')
  err.name = 'AbortError'
  return err
}

/**
 * Ship 5 layer-1: typed provider stream failure. pi-ai flattens the
 * underlying transport error into `AssistantMessage.errorMessage` — the
 * original Error (with its Undici `cause`) never leaves pi-ai — but pi-ai
 * >=0.74 records structured `diagnostics` on some paths (e.g. a Codex
 * transport failure carries the original error name/message/code). Whatever
 * survived is chained onto `cause` so logs show the real underlying reason
 * instead of a bare "terminated". The message keeps the historic
 * `PiAiProviderError: ...` prefix — pipeline.ts cause-categorization and
 * existing consumers match on it.
 */
export class PiAiProviderError extends Error {
  override readonly name = 'PiAiProviderError'
  constructor(
    reason: string,
    options?: {
      readonly providerDiagnostics?: readonly AssistantMessageDiagnostic[]
    },
  ) {
    super(`PiAiProviderError: ${reason}`)
    const cause = diagnosticCauseChain(options?.providerDiagnostics)
    if (cause !== undefined) this.cause = cause
  }
}

/**
 * Chain whatever pi-ai preserved about the underlying failure: the MOST
 * RECENT diagnostic becomes the immediate cause, older entries chain below
 * it. Undefined when pi-ai recorded nothing — today the SSE body-read path
 * records none (the Undici cause is dropped inside pi-ai before Muses code
 * runs; recovering it needs a pi-ai patch, a layer-2 item).
 */
function diagnosticCauseChain(
  diagnostics: readonly AssistantMessageDiagnostic[] | undefined,
): Error | undefined {
  if (!diagnostics) return undefined
  let cause: Error | undefined
  for (const diagnostic of diagnostics) {
    const info = diagnostic.error
    if (!info) continue
    const err = new Error(info.message)
    err.name = info.name ?? 'ProviderDiagnosticError'
    if (info.code !== undefined) {
      ;(err as { code?: string | number }).code = info.code
    }
    if (typeof info.stack === 'string') err.stack = info.stack
    if (cause !== undefined) err.cause = cause
    cause = err
  }
  return cause
}

function assertProviderResponseOk(response: AssistantMessage): void {
  if (response.stopReason !== 'error' && response.stopReason !== 'aborted') {
    return
  }
  const reason = response.errorMessage?.trim() || response.stopReason
  throw new PiAiProviderError(reason, {
    ...(response.diagnostics !== undefined
      ? { providerDiagnostics: response.diagnostics }
      : {}),
  })
}

function degradedProviderStopReason(
  response: AssistantMessage,
): string | undefined {
  return response.stopReason === 'length' ? response.stopReason : undefined
}

function terminalSentinelForAgent(
  agent: AgentRuntimeRequest['agent'],
): string | undefined {
  return agentOutputContract(String(agent)).sentinel
}

function hasStandaloneTerminalSentinel(raw: string, tag: string): boolean {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^===\\s*${escaped}\\s*===\\s*$`, 'im').test(raw)
}

function degradedResultFields(
  status: LlmCallStatus,
  stopReason: string | undefined,
): Pick<AgentRuntimeResult, 'status' | 'stopReason'> {
  if (status !== 'degraded' || stopReason === undefined) return {}
  return {
    status,
    stopReason,
  }
}

function isRecoverableMissingFinishReason(
  response: AssistantMessage,
  accumulated?: { readonly text: string; readonly thinking: string },
): boolean {
  const reason = response.errorMessage?.trim() ?? ''
  if (
    response.stopReason !== 'error'
    || !/stream ended without finish_reason/i.test(reason)
  ) {
    return false
  }

  const content = response.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('')
  const thinking = collectThinking(response)
  return (
    content.trim().length > 0
    || thinking.trim().length > 0
    || (accumulated?.text.trim().length ?? 0) > 0
    || (accumulated?.thinking.trim().length ?? 0) > 0
  )
}

function emitMissingFinishReasonRecovery(
  bus: EventBus,
  req: AgentRuntimeRequest,
): void {
  bus.emit({
    type: 'degradation',
    eventId: genId('deg'),
    timestamp: nowIso(),
    bookId: req.bookId,
    ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
    source: 'pi-runner.missingFinishReasonRecovery',
    reason:
      'OpenAI-compatible stream ended without finish_reason after emitting content',
    attemptedAction:
      `${req.agent} ${req.stage} via ${req.route.provider}/${req.route.model}`,
    fallbackAction:
      'treat accumulated content as usable and mark LlmCallEvent status:degraded',
  })
}

/**
 * Prompt-level thinking suppression (live-run-triage E20/E21): GLM/Qwen
 * deployments default reasoning ON server-side; omitting reasoningEffort
 * does NOT turn it off, and a 4096-capped route can burn its entire output
 * budget on hidden thinking (run 29430a74: 4×4096 tokens, zero prose).
 * Those families honour a chat-template directive in the last user message.
 * Applied only when the resolved effort is "off" (route 'none', or the
 * registry reports no usable levels) — an explicit effort keeps thinking.
 */
function thinkingSuppressionDirective(
  req: AgentRuntimeRequest,
  modelHandle: ModelHandle,
): string | undefined {
  const effort = resolveEffectiveReasoning(
    req.reasoningEffort,
    req.route.reasoningEffort,
    (modelHandle as { model?: Model<string> }).model,
  )
  if (effort !== undefined) return undefined
  const id = modelHandle.model.id
  if (/glm/i.test(id)) return '/nothink'
  if (/qwen/i.test(id)) return '/no_think'
  return undefined
}

function toPiAiContext(
  req: AgentRuntimeRequest,
  modelHandle: ModelHandle,
): Context {
  const systemPrompt = req.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')
  const suppression = thinkingSuppressionDirective(req, modelHandle)
  const lastUserIndex = req.messages.reduce(
    (last, message, index) => (message.role === 'user' ? index : last),
    -1,
  )
  const messages = req.messages
    .filter((message) => message.role !== 'system')
    .map((message, _mapped, _arr): Message => {
      if (message.role === 'user') {
        const isSuppressionTarget =
          suppression !== undefined && req.messages[lastUserIndex] === message
        return {
          role: 'user',
          content: isSuppressionTarget
            ? `${message.content}\n${suppression}`
            : message.content,
          timestamp: Date.now(),
        }
      }
      return {
        role: 'assistant',
        content: [{ type: 'text', text: message.content }],
        api: modelHandle.model.api,
        provider: modelHandle.model.provider,
        model: modelHandle.model.id,
        usage: zeroUsage(),
        stopReason: 'stop',
        timestamp: Date.now(),
      }
    })

  return {
    ...(systemPrompt.length > 0 ? { systemPrompt } : {}),
    messages,
    ...(req.tools && req.tools.length > 0 ? { tools: req.tools } : {}),
  }
}

/**
 * Four-class accounting (Audit Token Economy v1): surface cache token
 * counts only when the provider actually reported cache traffic. Absent
 * fields stay distinguishable from a measured zero (NoSilentFallback).
 */
function cacheTokenFields(
  usage: UsageWithOptionalCost | undefined,
): { cacheRead?: number; cacheWrite?: number } {
  if (!usage) return {}
  return {
    ...(typeof usage.cacheRead === 'number' && usage.cacheRead > 0
      ? { cacheRead: usage.cacheRead }
      : {}),
    ...(typeof usage.cacheWrite === 'number' && usage.cacheWrite > 0
      ? { cacheWrite: usage.cacheWrite }
      : {}),
  }
}

function collectArtifacts(
  response: AssistantMessage,
  modelHandle: ModelHandle,
): CallArtifacts {
  const usage = response.usage as UsageWithOptionalCost | undefined
  const promptTokens = usage?.input ?? 0
  const completionTokens = usage?.output ?? 0

  const toolCalls = response.content.filter(
    (block): block is ToolCall => block.type === 'toolCall',
  )

  return {
    content: response.content
      .filter((block): block is TextContent => block.type === 'text')
      .map((block) => block.text)
      .join(''),
    usage,
    promptTokens,
    completionTokens,
    cost: resolveCost(modelHandle, usage),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
  }
}

function collectThinking(response: AssistantMessage): string {
  return response.content
    .filter((block): block is ThinkingContent => block.type === 'thinking')
    .map((block) => block.thinking)
    .join('')
}

function resolveCost(
  modelHandle: ModelHandle,
  usage: UsageWithOptionalCost | undefined,
): number | undefined {
  if (!usage?.cost) return undefined
  if (typeof usage.cost.total === 'number') return usage.cost.total
  if (!isCompleteUsage(usage)) return undefined

  const calculated = calculateCost(modelHandle.model, {
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    totalTokens: usage.totalTokens,
    cost: {
      input: usage.cost.input ?? 0,
      output: usage.cost.output ?? 0,
      cacheRead: usage.cost.cacheRead ?? 0,
      cacheWrite: usage.cost.cacheWrite ?? 0,
      total: 0,
    },
  })
  return calculated.total
}

function isCompleteUsage(
  usage: UsageWithOptionalCost,
): usage is Omit<Usage, 'cost'> & { readonly cost: Partial<Usage['cost']> } {
  return (
    typeof usage.input === 'number'
    && typeof usage.output === 'number'
    && typeof usage.cacheRead === 'number'
    && typeof usage.cacheWrite === 'number'
    && typeof usage.totalTokens === 'number'
    && usage.cost !== undefined
  )
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return
  const err = new Error('aborted')
  err.name = 'AbortError'
  throw err
}

function zeroUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
    },
  }
}

function makeLlmCallEvent(opts: {
  readonly req: AgentRuntimeRequest
  readonly promptHash: string
  readonly start: number
  readonly status: LlmCallStatus
  readonly usage?: UsageWithOptionalCost | undefined
  readonly promptTokens?: number | undefined
  readonly completionTokens?: number | undefined
  readonly cost?: number | undefined
  readonly providerRequestCount: number
  readonly stopReason?: string | undefined
  readonly errorMessage?: string | undefined
}): LlmCallEvent {
  return {
    type: 'llm.call',
    eventId: genId('llm'),
    timestamp: nowIso(),
    bookId: opts.req.bookId,
    ...(opts.req.chapter !== undefined ? { chapter: opts.req.chapter } : {}),
    agent: opts.req.agent,
    stage: opts.req.stage as PipelinePhase,
    route: opts.req.route,
    promptHash: opts.promptHash,
    durationMs: Date.now() - opts.start,
    status: opts.status,
    providerRequestCount: opts.providerRequestCount,
    ...(opts.stopReason !== undefined ? { stopReason: opts.stopReason } : {}),
    ...(opts.usage
      ? {
          tokens: {
            prompt: opts.promptTokens ?? 0,
            completion: opts.completionTokens ?? 0,
            ...cacheTokenFields(opts.usage),
          },
        }
      : {}),
    ...(opts.cost !== undefined ? { cost: opts.cost } : {}),
    ...(opts.errorMessage !== undefined
      ? { errorMessage: opts.errorMessage }
      : {}),
    ...(opts.req.sessionId !== undefined
      ? { childSessionId: opts.req.sessionId }
      : {}),
  }
}
