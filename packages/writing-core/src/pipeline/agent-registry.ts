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
} from "@muses/writing-contracts";
import type { EventBus } from "../events/event-bus.js";
import type { AgentRuntime } from "../llm/agent-runtime.js";

/** P6-3a: a single streamed delta from an agent's LLM call. */
export interface AgentDelta {
  readonly agent: string;
  readonly stage: string;
  readonly kind: "text" | "thinking";
  readonly delta: string;
}

export interface AgentContext {
  /**
   * Primary dispatch path. BaseAgent.invoke calls `ctx.runtime.execute(...)`.
   * Pipeline-host populates this via `buildAgentRuntime(bus)`.
   */
  readonly runtime: AgentRuntime;
  readonly bus: EventBus;
  readonly bookId: string;
  readonly chapter: number;
  readonly stage: PipelinePhase;
  readonly route: ResolvedRoute;
  /**
   * P6-3a: optional streaming sink. When present, stream-capable agents
   * forward token deltas here. Absent means agents use the buffered execute()
   * path.
   */
  readonly onAgentDelta?: (d: AgentDelta) => void;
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
