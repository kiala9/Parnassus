/**
 * SubagentClient — the abstraction layer ABOVE LLMClient.
 *
 * Each call to `spawn()` represents one logical "subagent session" — a
 * single task call routed through a provider/model with isolation:
 *
 *   - sessionId visible in events for cost attribution + tracing.
 *   - route info travels with the request (full ResolvedRoute so the
 *     downstream client can still detect route-fallback degradations).
 *   - response content + usage flow back, plus the sessionId so the
 *     caller can correlate retries / nested calls.
 *
 * Why this layer exists (Subproject J):
 *   - Per-call isolation — one logical session per LLM call lets us tag
 *     events with `childSessionId` so a future cost UI can group spend
 *     by session rather than by raw LLM invocation.
 *   - Future-proofing — when OpenCode's host-side subagent spawning lands
 *     (OmoSubagentClient adapter, deferred), the interface stays identical:
 *     only the implementation swaps. `session.create + session.prompt`
 *     becomes one `spawn()` call returning a real sessionId.
 *   - Cross-platform routing prep — a future capability-tag impl can
 *     route the same `spawn()` shape across different platforms without
 *     touching agent code.
 *
 * v1 ships two impls in writing-core:
 *   - StandaloneSubagentClient — wraps InstrumentedLLMClient. Synthesizes
 *     a sessionId via genId("session"). Sufficient for everything we run
 *     today since there's no real host session boundary yet.
 *   - MockSubagentClient — test fixture with per-agent + default responder.
 *
 * No `@opencode-ai/sdk` dependency lands in writing-core through this
 * subproject — that adapter is its own task.
 */

import type { ResolvedRoute } from "./routing.js";

/**
 * One spawn request: everything an LLM-driven subagent needs to do
 * exactly one task call. Mirrors the InstrumentedLLMClient.chat() shape
 * but at a higher abstraction (no `messages[]` exposed — system + user
 * are normalized).
 */
export interface SubagentSpawnRequest {
  readonly agent: string;
  /** PipelinePhase value — kept as `string` to avoid a contracts cycle. */
  readonly stage: string;
  readonly bookId: string;
  readonly chapter?: number;
  readonly systemMessage: string;
  readonly userMessage: string;
  /**
   * Full ResolvedRoute — preserved as-is so the downstream client can
   * still detect route-fallback degradations and emit them through the
   * existing NoSilentFallback path. The SubagentClient layer is a
   * higher-level dispatch wrapper; it does NOT swallow routing info.
   */
  readonly route: ResolvedRoute;
  /**
   * Optional parent session id. Unused in v1; reserved so a future
   * impl can build a session tree for nested spawns.
   */
  readonly parentSessionId?: string;
  /**
   * P3-2-1.5: optional abort signal. Forwarded into the underlying
   * LLMClient layer (via InstrumentedChatRequest.signal). When aborted
   * mid-spawn, the underlying fetch rejects with AbortError.
   */
  readonly signal?: AbortSignal;
}

/**
 * Result of one spawn. `sessionId` is always populated (synthetic for
 * StandaloneSubagentClient, real for the future Omo impl). `tokens` and
 * `costUsd` propagate the underlying provider's accounting when available.
 */
export interface SubagentSpawnResult {
  readonly content: string;
  readonly sessionId: string;
  readonly tokens?: { readonly prompt: number; readonly completion: number };
  readonly costUsd?: number;
}

/**
 * The narrow interface every subagent client implements.
 */
export interface SubagentClient {
  spawn(req: SubagentSpawnRequest): Promise<SubagentSpawnResult>;
}
