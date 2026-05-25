/**
 * InstrumentedLLMClient — wraps any raw LLMClient with EventBus emission.
 *
 * This is the layer where the NoSilentFallback guarantee gets teeth: every
 * call emits either a `success` / `degraded` / `failed` LlmCallEvent, plus
 * a DegradationEvent if the route had `matched: false`.
 *
 * Agents accept InstrumentedLLMClient (not the raw LLMClient) so they get
 * tracing for free without having to remember to emit themselves.
 *
 * Subproject H additions:
 *   - `verboseCallHandler` option — receives the FULL prompt + response
 *     after each call. VerbosePromptLogger uses this to write per-call
 *     JSON files alongside the chapter directory.
 *   - Silent-failure detection — if a provider returns empty content AND
 *     zero tokens (quota exhausted, network hiccup that the provider
 *     swallowed, etc.), we treat it as a degradation rather than
 *     pretending the call succeeded.
 */

import type {
  AgentName,
  LlmCallEvent,
  LlmCallStatus,
  PipelinePhase,
  ResolvedRoute,
} from "@muses/writing-contracts";
import type { EventBus } from "../events/event-bus.js";
import type {
  ChatMessage,
  ChatOptions,
  LLMClient,
  LLMResponse,
} from "./client.js";
import type { VerbosePromptRecord } from "../audit-trail/verbose-prompt-logger.js";
import { hashMessages } from "../util/hash.js";
import { genId, nowIso } from "../util/id.js";

export interface InstrumentedChatRequest {
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly route: ResolvedRoute;
  readonly agent: AgentName;
  readonly stage: PipelinePhase;
  readonly bookId: string;
  readonly chapter?: number;
  /**
   * Subproject J: optional subagent session id. When provided, the
   * emitted `llm.call` event includes `childSessionId` so consumers can
   * group every retry/sub-call of one logical session together. Set by
   * SubagentClient implementations (StandaloneSubagentClient generates a
   * synthetic id; future OmoSubagentClient passes the real OpenCode
   * session id). Callers using `chat()` directly may omit it — the
   * field is then absent from the event.
   */
  readonly sessionId?: string;
  /**
   * P3-2-1.5: optional abort signal. Forwarded into ChatOptions.signal
   * before calling the wrapped inner LLMClient.chat. When aborted mid-call,
   * the underlying fetch rejects with AbortError, which propagates here as
   * a regular thrown error (the llm.call event still emits with status:'failed').
   */
  readonly signal?: AbortSignal;
}

export type VerboseCallHandler = (record: VerbosePromptRecord) => void;

export interface InstrumentedLLMClientOptions {
  /**
   * Receives the full prompt+response after each successful call, AFTER
   * the `llm.call` event is emitted. Errors thrown by the handler are
   * caught and converted into a `degradation` event so a logging-disk
   * failure can't kill the chapter chain.
   */
  readonly verboseCallHandler?: VerboseCallHandler;
}

export class InstrumentedLLMClient {
  private readonly verboseCallHandler: VerboseCallHandler | undefined;

  constructor(
    private readonly inner: LLMClient,
    private readonly bus: EventBus,
    options: InstrumentedLLMClientOptions = {},
  ) {
    this.verboseCallHandler = options.verboseCallHandler;
  }

  async chat(req: InstrumentedChatRequest): Promise<LLMResponse> {
    const options: ChatOptions = req.route.maxTokens !== undefined
      ? {
          provider: req.route.provider,
          model: req.route.model,
          temperature: req.route.temperature,
          maxTokens: req.route.maxTokens,
          ...(req.signal ? { signal: req.signal } : {}),
        }
      : {
          provider: req.route.provider,
          model: req.route.model,
          temperature: req.route.temperature,
          ...(req.signal ? { signal: req.signal } : {}),
        };

    // If the route was a fallback, emit a degradation event BEFORE we even
    // try the call. The user sees "I asked for X but got fallback" rather
    // than wondering why their config didn't apply.
    if (!req.route.matched) {
      this.bus.emit({
        type: "degradation",
        eventId: genId("deg"),
        timestamp: nowIso(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        source: "router",
        reason: "no route matched the query; fell back to defaults",
        attemptedAction: `route for agent=${req.agent}`,
        fallbackAction: `using defaults model=${req.route.model}`,
      });
    }

    const start = Date.now();
    const promptHash = hashMessages(req.messages);
    try {
      const response = await this.inner.chat(req.messages, options);

      // ---- Silent-failure detection (Subproject H §3) ----
      // Some providers return empty content + zero tokens when their quota
      // is exhausted or upstream rate-limits silently — without throwing.
      // We refuse to pretend that's a successful call.
      const promptTokens = response.usage?.prompt ?? 0;
      const completionTokens = response.usage?.completion ?? 0;
      const responseText = response.content ?? "";
      const isSilentFailure =
        promptTokens === 0
        && completionTokens === 0
        && responseText.trim().length === 0;

      if (isSilentFailure) {
        this.bus.emit({
          type: "degradation",
          eventId: genId("deg"),
          timestamp: nowIso(),
          bookId: req.bookId,
          ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
          source: "InstrumentedClient.silentFailureDetection",
          reason:
            "LLM call returned zero tokens AND empty content — likely provider quota "
            + "exhausted, upstream rate limit, or a stub provider that forgot to "
            + "report failures explicitly",
          attemptedAction:
            `${req.agent} ${req.stage} via ${req.route.provider}/${req.route.model}`,
          fallbackAction:
            "LlmCallEvent marked status:degraded; caller receives empty response",
        });
      }

      const status: LlmCallStatus = isSilentFailure
        ? "degraded"
        : req.route.matched
          ? "success"
          : "degraded";

      const event: LlmCallEvent = {
        type: "llm.call",
        eventId: genId("llm"),
        timestamp: nowIso(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        agent: req.agent,
        stage: req.stage,
        route: req.route,
        promptHash,
        durationMs: Date.now() - start,
        status,
        ...(response.usage ? { tokens: response.usage } : {}),
        ...(req.sessionId !== undefined ? { childSessionId: req.sessionId } : {}),
      };
      this.bus.emit(event);

      // ---- Verbose hook fan-out (Subproject H §1) ----
      // Fires AFTER the redacted llm.call event so subscribers see the same
      // eventId and can correlate the verbose record with the trace entry.
      if (this.verboseCallHandler) {
        try {
          this.verboseCallHandler({
            event,
            messages: req.messages.map((m) => ({
              role: m.role,
              content: m.content,
            })),
            response: response.content,
          });
        } catch (verboseErr) {
          this.bus.emit({
            type: "degradation",
            eventId: genId("deg"),
            timestamp: nowIso(),
            bookId: req.bookId,
            ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
            source: "InstrumentedClient.verbosePromptLogger",
            reason:
              verboseErr instanceof Error
                ? verboseErr.message
                : String(verboseErr),
            attemptedAction: "write verbose prompt log to disk",
            fallbackAction:
              "logged via degradation event; LLM call result still returned",
          });
          // allow-silent-fallback: the degradation event satisfies
          // NoSilentFallback contract. Verbose logging is best-effort —
          // a disk failure must not bubble into the caller's chain
          // because the LLM call itself succeeded.
        }
      }

      return response;
    } catch (e) {
      const event: LlmCallEvent = {
        type: "llm.call",
        eventId: genId("llm"),
        timestamp: nowIso(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        agent: req.agent,
        stage: req.stage,
        route: req.route,
        promptHash,
        durationMs: Date.now() - start,
        status: "failed",
        errorMessage: e instanceof Error ? e.message : String(e),
        ...(req.sessionId !== undefined ? { childSessionId: req.sessionId } : {}),
      };
      this.bus.emit(event);
      throw e;
    }
  }
}
