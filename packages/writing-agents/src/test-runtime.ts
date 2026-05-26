import {
  MockAgentRuntime,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
  type EventBus,
} from "@muses/writing-core";
import type { PipelinePhase } from "@muses/writing-contracts";

type RuntimeMatcher = (req: AgentRuntimeRequest) => boolean;
type RuntimeResponder =
  | string
  | ((req: AgentRuntimeRequest) => string | Promise<string>);

interface RuntimeHandler {
  readonly matcher: RuntimeMatcher;
  readonly responder: RuntimeResponder;
}

export class ScriptedRuntime {
  readonly runtime: MockAgentRuntime;
  private readonly handlers: RuntimeHandler[] = [];

  constructor(private readonly bus: EventBus) {
    this.runtime = new MockAgentRuntime().setDefault((req) =>
      this.respond(req),
    );
  }

  when(
    matcher: RuntimeMatcher,
    responder: RuntimeResponder,
    _label = "custom",
  ): this {
    this.handlers.push({ matcher, responder });
    return this;
  }

  whenAgent(agentLabel: string, responder: RuntimeResponder): this {
    return this.when((req) => {
      const system = req.messages.find((message) => message.role === "system");
      return Boolean(system?.content.includes(agentLabel));
    }, responder);
  }

  private async respond(req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
    if (req.signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    }

    for (const handler of this.handlers) {
      if (!handler.matcher(req)) continue;
      const content = await Promise.resolve(
        typeof handler.responder === "function"
          ? handler.responder(req)
          : handler.responder,
      );
      this.emitCall(req);
      return {
        content,
        sessionId: req.sessionId ?? "session-mock",
        tokens: { prompt: 100, completion: 200 },
      };
    }

    throw new Error(
      `ScriptedRuntime: no matching handler for system prompt '${
        req.messages
          .find((message) => message.role === "system")
          ?.content.slice(0, 80) ?? "<none>"
      }'`,
    );
  }

  private emitCall(req: AgentRuntimeRequest): void {
    if (!req.route.matched) {
      this.bus.emit({
        type: "degradation",
        eventId: `deg-${this.bus.historyOf("degradation").length + 1}`,
        timestamp: new Date(2026, 4, 21, 12, 0, 0).toISOString(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        source: "test-runtime",
        reason: "no route matched",
        attemptedAction: `route for agent=${req.agent}`,
        fallbackAction: `using defaults model=${req.route.model}`,
      });
    }

    this.bus.emit({
      type: "llm.call",
      eventId: `llm-${this.bus.historyOf("llm.call").length + 1}`,
      timestamp: new Date(2026, 4, 21, 12, 0, 0).toISOString(),
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      agent: req.agent,
      stage: req.stage as PipelinePhase,
      route: req.route,
      promptHash: `prompt-${this.bus.historyOf("llm.call").length + 1}`,
      tokens: { prompt: 100, completion: 200 },
      durationMs: 1,
      status: req.route.matched ? "success" : "degraded",
      childSessionId: req.sessionId ?? "session-mock",
    });
  }
}
