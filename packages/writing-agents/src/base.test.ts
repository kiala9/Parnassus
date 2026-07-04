import { describe, expect, it } from "vitest";
import {
  EventBus,
  MockAgentRuntime,
  type AgentContext,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
} from "@muses/writing-core";
import type { AgentName, ResolvedRoute } from "@muses/writing-contracts";
import { BaseAgent, tryRepairJson, extractFrontmatterAndBody } from "./base.js";

class MinimalAgent extends BaseAgent<{ readonly memo: string }, string> {
  override readonly name: AgentName = "planner";

  protected override buildUserMessage(input: { readonly memo: string }): string {
    return input.memo;
  }

  protected override parseResponse(raw: string): string {
    return raw;
  }
}

class RepairTestAgent extends BaseAgent<{ readonly memo: string }, string> {
  override readonly name: AgentName = "planner";
  parseCalls = 0;

  protected override buildUserMessage(input: { readonly memo: string }): string {
    return input.memo;
  }

  protected override parseResponse(raw: string): string {
    this.parseCalls += 1;
    if (raw.includes("BAD")) {
      throw new Error("bad");
    }
    return raw;
  }
}

class JsonRepairTestAgent extends BaseAgent<{ readonly memo: string }, { readonly a: number }> {
  override readonly name: AgentName = "planner";
  parseCalls = 0;

  protected override buildUserMessage(input: { readonly memo: string }): string {
    return input.memo;
  }

  protected override parseResponse(raw: string): { readonly a: number } {
    this.parseCalls += 1;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object"
      || parsed === null
      || !("a" in parsed)
      || typeof parsed.a !== "number"
    ) {
      throw new Error("bad json shape");
    }
    return { a: parsed.a };
  }
}

function okResult(content: string): AgentRuntimeResult {
  return {
    content,
    sessionId: "base-test-session",
    tokens: { prompt: 1, completion: 1 },
  };
}

type RuntimeSequenceItem = string | AgentRuntimeResult | Error;

function makeSequencedRuntime(sequence: readonly RuntimeSequenceItem[]): {
  readonly runtime: MockAgentRuntime;
  readonly calls: AgentRuntimeRequest[];
} {
  const calls: AgentRuntimeRequest[] = [];
  let index = 0;
  const runtime = new MockAgentRuntime().onAgent("planner", (req) => {
    calls.push(req);
    const item = sequence[Math.min(index, sequence.length - 1)];
    index += 1;
    if (item === undefined) {
      throw new Error("makeSequencedRuntime requires at least one result");
    }
    if (item instanceof Error) {
      throw item;
    }
    return typeof item === "string" ? okResult(item) : item;
  });
  return { runtime, calls };
}

function makeAbortError(): Error {
  const error = new Error("aborted");
  error.name = "AbortError";
  return error;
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
  it("tryRepairJson fixes trailing commas without an LLM call", () => {
    expect(tryRepairJson('{"a":1,}')).toBe('{"a":1}');
    expect(tryRepairJson('{"note":"x ,}","ok":true}')).toBeNull();
    expect(tryRepairJson('{"a":[1,2,]}')).toBe('{"a":[1,2]}');
    expect(tryRepairJson("not json")).toBeNull();
  });

  it("extractFrontmatterAndBody parses raw (un-fenced) frontmatter", () => {
    const raw = "---\nchapter: 15\ngoal: 推动冲突\n---\n\n## 正文\nbody";
    const { frontmatter, body } = extractFrontmatterAndBody(raw);
    expect(frontmatter["goal"]).toBe("推动冲突");
    expect(frontmatter["chapter"]).toBe(15);
    expect(body).toBe("## 正文\nbody");
  });

  it("extractFrontmatterAndBody strips a surrounding ``` code fence before parsing", () => {
    // Observed in the wild: dsv4 wraps the whole memo in a markdown fence, so
    // the first line is ``` and `---` no longer sits at offset 0. Without
    // unwrapping, the frontmatter regex misses and `goal` comes back empty
    // (-> "PlannerAgent: memo frontmatter missing required 'goal' field").
    const raw = "```\n---\nchapter: 15\ngoal: 推动冲突\n---\n\n## 正文\nbody\n```";
    const { frontmatter, body } = extractFrontmatterAndBody(raw);
    expect(frontmatter["goal"]).toBe("推动冲突");
    expect(frontmatter["chapter"]).toBe(15);
    expect(body).toBe("## 正文\nbody");
  });

  it("extractFrontmatterAndBody strips a language-tagged fence (```yaml / ```markdown)", () => {
    const raw = "```markdown\n---\ngoal: 写一段\n---\n正文\n```";
    const { frontmatter, body } = extractFrontmatterAndBody(raw);
    expect(frontmatter["goal"]).toBe("写一段");
    expect(body).toBe("正文");
  });

  it("extractFrontmatterAndBody tolerates an unterminated opening fence", () => {
    const raw = "```\n---\ngoal: 写一段\n---\n正文";
    const { frontmatter, body } = extractFrontmatterAndBody(raw);
    expect(frontmatter["goal"]).toBe("写一段");
    expect(body).toBe("正文");
  });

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
    expect(captured.at(-1)?.content).toContain("逐字原样保留");
    expect(captured.at(-1)?.content).not.toContain("可以重述");
  });

  it("retries parseResponse via corrective reply up to 2 times then succeeds", async () => {
    const sequenced = makeSequencedRuntime(["BAD", "BAD", "OK"]);
    const agent = new RepairTestAgent();

    const out = await agent.invoke({ memo: "repair" }, buildCtx(sequenced.runtime));

    expect(out).toBe("OK");
    expect(sequenced.calls).toHaveLength(3);
    expect(sequenced.calls[1]?.messages.slice(-2).map((m) => m.role)).toEqual([
      "assistant",
      "user",
    ]);
    expect(sequenced.calls[1]?.messages.at(-2)?.content).toBe("BAD");
    expect(sequenced.calls[1]?.messages.at(-1)?.content).toContain("未通过");
  });

  it("gives up after maxSelfRepairs and rethrows the parse error", async () => {
    const sequenced = makeSequencedRuntime(["BAD", "BAD", "BAD"]);
    const agent = new RepairTestAgent();

    await expect(agent.invoke({ memo: "repair" }, buildCtx(sequenced.runtime)))
      .rejects.toThrow("bad");
    expect(sequenced.calls).toHaveLength(3);
  });

  it("does not retry assertRuntimeResultUsable failures (stopReason=length)", async () => {
    const sequenced = makeSequencedRuntime([
      { ...okResult("x"), stopReason: "length" } as AgentRuntimeResult,
    ]);
    const agent = new RepairTestAgent();

    await expect(agent.invoke({ memo: "repair" }, buildCtx(sequenced.runtime)))
      .rejects.toThrow(/stopReason=length/);
    expect(sequenced.calls).toHaveLength(1);
    expect(agent.parseCalls).toBe(0);
  });

  it("propagates runtime abort during corrective reply", async () => {
    const sequenced = makeSequencedRuntime(["BAD", makeAbortError()]);
    const agent = new RepairTestAgent();

    await expect(agent.invoke({ memo: "repair" }, buildCtx(sequenced.runtime)))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(sequenced.calls).toHaveLength(2);
    expect(agent.parseCalls).toBe(1);
  });

  it("parses first-time-valid output exactly once without corrective calls", async () => {
    const sequenced = makeSequencedRuntime(["OK"]);
    const agent = new RepairTestAgent();

    const out = await agent.invoke({ memo: "repair" }, buildCtx(sequenced.runtime));

    expect(out).toBe("OK");
    expect(sequenced.calls).toHaveLength(1);
    expect(agent.parseCalls).toBe(1);
  });

  it("repairs trailing-comma JSON before making a corrective LLM call", async () => {
    const sequenced = makeSequencedRuntime(['{"a":1,}']);
    const agent = new JsonRepairTestAgent();

    const out = await agent.invoke({ memo: "json" }, buildCtx(sequenced.runtime));

    expect(out).toEqual({ a: 1 });
    expect(sequenced.calls).toHaveLength(1);
    expect(agent.parseCalls).toBe(2);
  });

  it("repairs trailing-comma JSON for free on the final self-repair attempt", async () => {
    const sequenced = makeSequencedRuntime(["BAD", "BAD", '{"a":1,}']);
    const agent = new JsonRepairTestAgent();

    const out = await agent.invoke({ memo: "json" }, buildCtx(sequenced.runtime));

    expect(out).toEqual({ a: 1 });
    expect(sequenced.calls).toHaveLength(3);
    expect(agent.parseCalls).toBe(4);
  });
});
