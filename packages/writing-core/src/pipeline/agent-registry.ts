/**
 * AgentRegistry — typed lookup table of agent handlers.
 *
 * Agents implement `AgentHandler` and self-register. The Pipeline calls
 * `registry.get(name)` and invokes. We keep the input/output types
 * opaque at the registry level because each agent has its own shapes
 * — narrowing happens at the call site in Pipeline.
 */

import type {
  AgentName,
  PipelinePhase,
  ResolvedRoute,
  SubagentClient,
} from "@muses/writing-contracts";
import type { EventBus } from "../events/event-bus.js";
import type { InstrumentedLLMClient } from "../llm/instrumented-client.js";

export interface AgentContext {
  /**
   * Subproject J: higher-level subagent dispatch. Agents should prefer
   * `ctx.subagent.spawn(...)` over `ctx.llm.chat(...)` because it carries
   * a sessionId visible in events for cost attribution + tracing. The
   * `llm` field is retained so non-prose subsystems (token cumulator
   * tests, etc.) can still observe the raw InstrumentedLLMClient if they
   * need to; new agent code should not call it directly.
   */
  readonly subagent: SubagentClient;
  readonly llm: InstrumentedLLMClient;
  readonly bus: EventBus;
  readonly bookId: string;
  readonly chapter: number;
  readonly stage: PipelinePhase;
  readonly route: ResolvedRoute;
}

export interface AgentHandler<TInput = unknown, TOutput = unknown> {
  readonly name: AgentName;
  invoke(input: TInput, ctx: AgentContext): Promise<TOutput>;
}

export class AgentRegistry {
  private readonly handlers = new Map<AgentName, AgentHandler>();

  register(handler: AgentHandler): void {
    if (this.handlers.has(handler.name)) {
      throw new Error(`AgentRegistry: ${handler.name} is already registered`);
    }
    this.handlers.set(handler.name, handler);
  }

  get(name: AgentName): AgentHandler | undefined {
    return this.handlers.get(name);
  }

  /** Throws if not registered. Use when the caller requires the agent. */
  require(name: AgentName): AgentHandler {
    const h = this.handlers.get(name);
    if (!h) throw new Error(`AgentRegistry: ${name} is not registered`);
    return h;
  }

  has(name: AgentName): boolean {
    return this.handlers.has(name);
  }

  listNames(): readonly AgentName[] {
    return [...this.handlers.keys()];
  }
}
