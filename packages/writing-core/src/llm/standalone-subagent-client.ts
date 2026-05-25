/**
 * StandaloneSubagentClient — the default SubagentClient implementation.
 *
 * Wraps an InstrumentedLLMClient and synthesizes a per-call sessionId.
 * No real host involvement — sufficient for the current state of Muses,
 * where there is no platform-side subagent boundary yet.
 *
 * Lifecycle of one spawn():
 *   1. Generate a synthetic sessionId via `genId("session")`.
 *   2. Call instrumentedClient.chat() with system + user normalized into
 *      the messages[] shape and the sessionId attached. The
 *      InstrumentedLLMClient emits the usual `llm.call` event but the
 *      event now carries `childSessionId` so a future cost UI can group
 *      every retry/sub-call of one logical session together.
 *   3. Return content + sessionId + tokens from the underlying response.
 *      The SubagentClient contract is the same shape an OmoSubagentClient
 *      would later return — so swapping impls only requires changing
 *      the construction site.
 *
 * Note: this client does NOT depend on `@opencode-ai/sdk`. Real host
 * session creation (`session.create + session.prompt`) is a separate
 * adapter that lives outside writing-core.
 */

import type {
  AgentName,
  PipelinePhase,
  SubagentClient,
  SubagentSpawnRequest,
  SubagentSpawnResult,
} from "@muses/writing-contracts";
import type { ChatMessage } from "./client.js";
import type { InstrumentedLLMClient } from "./instrumented-client.js";
import { genId } from "../util/id.js";

export class StandaloneSubagentClient implements SubagentClient {
  constructor(private readonly client: InstrumentedLLMClient) {}

  async spawn(req: SubagentSpawnRequest): Promise<SubagentSpawnResult> {
    const sessionId = genId("session");
    const messages: ChatMessage[] = [
      { role: "system", content: req.systemMessage },
      { role: "user", content: req.userMessage },
    ];
    const response = await this.client.chat({
      agent: req.agent as AgentName,
      stage: req.stage as PipelinePhase,
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      messages,
      route: req.route,
      sessionId,
      ...(req.signal ? { signal: req.signal } : {}),
    });
    return {
      content: response.content,
      sessionId,
      ...(response.usage ? { tokens: response.usage } : {}),
    };
  }
}
