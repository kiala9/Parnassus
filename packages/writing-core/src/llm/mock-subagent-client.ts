/**
 * MockSubagentClient — test fixture for the SubagentClient interface.
 *
 * Two ways to set up responses:
 *   1. `onAgent(agentName, responder)` — match by SubagentSpawnRequest.agent.
 *      Useful when each agent in a chain needs its own canned output.
 *   2. `setDefault(responder)` — fallback for any agent not registered.
 *      Default-default is empty content + zero completion tokens, which
 *      exercises the empty-response handling path in agents.
 *
 * No EventBus emission happens here — the MockSubagentClient is a pure
 * test seam. If a test needs to assert on `llm.call` events, it should
 * use StandaloneSubagentClient + MockProvider instead.
 */

import type {
  SubagentClient,
  SubagentSpawnRequest,
  SubagentSpawnResult,
} from "@muses/writing-contracts";
import { genId } from "../util/id.js";

export interface MockSubagentResponder {
  (
    req: SubagentSpawnRequest,
  ): Promise<SubagentSpawnResult> | SubagentSpawnResult;
}

const DEFAULT_RESPONDER: MockSubagentResponder = () => ({
  content: "",
  sessionId: genId("mock"),
  tokens: { prompt: 10, completion: 0 },
});

export class MockSubagentClient implements SubagentClient {
  private readonly responders = new Map<string, MockSubagentResponder>();
  private defaultResponder: MockSubagentResponder = DEFAULT_RESPONDER;

  /**
   * Register a per-agent responder. The key matches
   * `SubagentSpawnRequest.agent`, so writer/extractor/auditor-prose-surface
   * etc. all work.
   */
  onAgent(agent: string, responder: MockSubagentResponder): this {
    this.responders.set(agent, responder);
    return this;
  }

  /** Set the fallback responder (used when no per-agent match). */
  setDefault(responder: MockSubagentResponder): this {
    this.defaultResponder = responder;
    return this;
  }

  async spawn(req: SubagentSpawnRequest): Promise<SubagentSpawnResult> {
    // P3-2-1.5: signal pre-check.
    if (req.signal?.aborted) {
      const err = new Error("Aborted");
      (err as Error & { name: string }).name = "AbortError";
      throw err;
    }

    const responder = this.responders.get(req.agent) ?? this.defaultResponder;
    return responder(req);
  }
}
