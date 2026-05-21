/**
 * InstrumentedLLMClient — wraps any raw LLMClient with EventBus emission.
 *
 * This is the layer where the NoSilentFallback guarantee gets teeth: every
 * call emits either a `success` / `degraded` / `failed` LlmCallEvent, plus
 * a DegradationEvent if the route had `matched: false`.
 *
 * Agents accept InstrumentedLLMClient (not the raw LLMClient) so they get
 * tracing for free without having to remember to emit themselves.
 */

import type {
  AgentName,
  LlmCallEvent,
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
import { hashMessages } from "../util/hash.js";
import { genId, nowIso } from "../util/id.js";

export interface InstrumentedChatRequest {
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly route: ResolvedRoute;
  readonly agent: AgentName;
  readonly stage: PipelinePhase;
  readonly bookId: string;
  readonly chapter?: number;
}

export class InstrumentedLLMClient {
  constructor(
    private readonly inner: LLMClient,
    private readonly bus: EventBus,
  ) {}

  async chat(req: InstrumentedChatRequest): Promise<LLMResponse> {
    const options: ChatOptions = req.route.maxTokens !== undefined
      ? {
          provider: req.route.provider,
          model: req.route.model,
          temperature: req.route.temperature,
          maxTokens: req.route.maxTokens,
        }
      : {
          provider: req.route.provider,
          model: req.route.model,
          temperature: req.route.temperature,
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
        status: req.route.matched ? "success" : "degraded",
        ...(response.usage ? { tokens: response.usage } : {}),
      };
      this.bus.emit(event);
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
      };
      this.bus.emit(event);
      throw e;
    }
  }
}
