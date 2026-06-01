import { describe, expect, it } from "vitest";
import {
  EventBus,
  MockAgentRuntime,
  type AgentContext,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
} from "@muses/writing-core";
import type { AgentName, ResolvedRoute } from "@muses/writing-contracts";
import { BaseAgent } from "./base.js";

class MinimalAgent extends BaseAgent<{ readonly memo: string }, string> {
  override readonly name: AgentName = "planner";

  protected override buildUserMessage(input: { readonly memo: string }): string {
    return input.memo;
  }

  protected override parseResponse(raw: string): string {
    return raw;
  }
}

function okResult(content: string): AgentRuntimeResult {
  return {
    content,
    sessionId: "base-test-session",
    tokens: { prompt: 1, completion: 1 },
  };
}

function buildCtx(runtime: MockAgentRuntime): AgentContext {
  const route: ResolvedRoute = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
    matched: true,
  };
  return {
    runtime,
    bus: new EventBus(),
    bookId: "book-base-test",
    chapter: 1,
    stage: "planning",
    route,
  };
}

describe("BaseAgent", () => {
  it("appends continuation messages when ctx.continuationFrom is set", async () => {
    let captured: AgentRuntimeRequest["messages"] = [];
    const runtime = new MockAgentRuntime().onAgent("planner", (req) => {
      captured = req.messages;
      return okResult("ANY");
    });
    const agent = new MinimalAgent();
    const ctx = {
      ...buildCtx(runtime),
      continuationFrom: "前半段被截断的正文",
    } as AgentContext & { readonly continuationFrom: string };

    await agent.invoke({ memo: "继续这一章" }, ctx);

    expect(captured.slice(-2).map((m) => m.role)).toEqual(["assistant", "user"]);
    expect(captured.at(-2)?.content).toContain("前半段被截断的正文");
    expect(captured.at(-1)?.content).toContain("继续");
    expect(captured.at(-1)?.content).toContain("完整】的最终结果");
    expect(captured.at(-1)?.content).toContain("可以重述已经写好的部分");
  });
});
