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
import type { AgentRuntime } from "../llm/agent-runtime.js";

export interface AgentContext {
  /**
   * P5-1 T5: primary dispatch path. BaseAgent.invoke calls
   * `ctx.runtime.execute(...)`. Replaces the old SubagentClient/LLMClient
   * dispatch. Pipeline-host populates this via `buildAgentRuntime(bus)`.
   */
  readonly runtime: AgentRuntime;
  /**
   * @deprecated P5-1 T5. Retained during T5/T6/T7 transition so existing
   * mocks compile while the migration lands. T8 removes this field. New
   * agent code MUST use `ctx.runtime.execute(...)`, not `ctx.subagent.spawn`.
   */
  readonly subagent: SubagentClient;
  /**
   * @deprecated P5-1 T5. Retained alongside `subagent` for the same reason
   * (legacy non-prose subsystems and migration window). T8 removes.
   */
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
