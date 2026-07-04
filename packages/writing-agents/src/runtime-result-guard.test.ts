import { describe, expect, it } from "vitest";
import type {
  AgentContext,
  AgentRuntimeResult,
} from "@muses/writing-core";
import {
  EventBus,
  MockAgentRuntime,
} from "@muses/writing-core";
import type { AgentName, ResolvedRoute } from "@muses/writing-contracts";
import { BaseAgent } from "./base.js";
import type { ComposerOutput } from "./composer.js";
import type { PlannerOutput } from "./planner.js";
import { PlannerAgent } from "./planner.js";
import { ReviserAgent, type ReviserInput } from "./reviser.js";
import { WriterAgent, type WriterInput } from "./writer.js";

type RuntimeMetadata = {
  readonly status?: string;
  readonly stopReason?: string;
};

class MinimalPipelineAgent extends BaseAgent<{ readonly memo: string }, string> {
  override readonly name: AgentName = "planner";
  parseCalls = 0;

  protected override buildUserMessage(input: { readonly memo: string }): string {
    return input.memo;
  }

  protected override parseResponse(raw: string): string {
    this.parseCalls += 1;
    return `parsed:${raw}`;
  }
}

function runtimeResult(
  content: string,
  metadata: RuntimeMetadata,
): AgentRuntimeResult {
  return {
    content,
    sessionId: "runtime-result-guard",
    tokens: { prompt: 10, completion: 20 },
    ...metadata,
  } as AgentRuntimeResult;
}

function buildCtx(
  agent: AgentName,
  result: AgentRuntimeResult,
  stage: AgentContext["stage"] = "writing",
): AgentContext {
  const runtime = new MockAgentRuntime().onAgent(agent, () => result);
  const route: ResolvedRoute = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
    matched: true,
  };
  return {
    runtime,
    bus: new EventBus(),
    bookId: "book-runtime-guard",
    chapter: 1,
    stage,
    route,
  };
}

function buildPlannerOutput(): PlannerOutput {
  return {
    frontmatter: {
      chapter: 1,
      goal: "测试目标",
      isGoldenOpening: false,
      threadRefs: [],
      wordBudget: 3000,
    },
    body: "测试 memo",
    rawResponse: "raw planner",
  };
}

function buildComposerOutput(): ComposerOutput {
  return {
    contextPackage: {
      plan: buildPlannerOutput(),
      recentSummaries: [],
      relevantHooks: [],
      relevantCharacters: [],
    },
    ruleStack: {
      hard: [],
      soft: [],
      diagnostic: [],
      styleSpec: [],
    },
    styleAnchors: [],
  };
}

const INCOMPLETE_WRITER_RESPONSE = [
  "=== CHAPTER_TITLE ===",
  "半截章",
  "",
  "=== CHAPTER_CONTENT ===",
  "这是一段被 runtime 标记为不完整的正文。",
].join("\n");

const COMPLETE_WRITER_RESPONSE = [
  "=== CHAPTER_TITLE ===",
  "完整章",
  "",
  "=== CHAPTER_CONTENT ===",
  "这是一段有结束哨兵的完整正文。",
  "",
  "=== CHAPTER_END ===",
].join("\n");

const INCOMPLETE_REVISER_RESPONSE = [
  "=== REVISED_CONTENT ===",
  "这是一段被 runtime 标记为不完整的修订正文。",
].join("\n");

const COMPLETE_REVISER_RESPONSE = [
  "=== REVISED_CONTENT ===",
  "这是一段有结束哨兵的完整修订正文。",
  "",
  "=== REVISION_END ===",
].join("\n");

describe("BaseAgent runtime result guards", () => {
  it("rejects length-truncated runtime results before parsing", async () => {
    const agent = new MinimalPipelineAgent();
    const ctx = buildCtx(
      "planner",
      runtimeResult("partial but parseable", { stopReason: "length" }),
      "planning",
    );

    await expect(agent.invoke({ memo: "请规划一章" }, ctx)).rejects.toThrow(
      /planner.*stopReason.*length/i,
    );
    expect(agent.parseCalls).toBe(0);
  });

  it("rejects degraded WriterAgent runtime results before parsing", async () => {
    const agent = new WriterAgent();
    const input: WriterInput = {
      context: buildComposerOutput(),
      memo: "按 memo 写正文",
      targetWords: 1000,
    };
    const ctx = buildCtx(
      "writer",
      runtimeResult(INCOMPLETE_WRITER_RESPONSE, { status: "degraded" }),
      "writing",
    );

    await expect(agent.invoke(input, ctx)).rejects.toThrow(
      /writer.*status.*degraded/i,
    );
  });

  it("rejects degraded ReviserAgent runtime results before parsing", async () => {
    const agent = new ReviserAgent();
    const input: ReviserInput = {
      mode: "instruct",
      instruction: "压缩一点",
      chapterText: "原文。",
      chapterNumber: 1,
      chapterTitle: "测试章",
    };
    const ctx = buildCtx(
      "reviser",
      runtimeResult(INCOMPLETE_REVISER_RESPONSE, { status: "degraded" }),
      "revising",
    );

    await expect(agent.invoke(input, ctx)).rejects.toThrow(
      /reviser.*status.*degraded/i,
    );
  });

  it("accepts complete WriterAgent content when runtime reports stopReason=length", async () => {
    const agent = new WriterAgent();
    const input: WriterInput = {
      context: buildComposerOutput(),
      memo: "按 memo 写正文",
      // hardMin = floor(20 × 0.50) = 10 — the 14-word canned draft passes.
      targetWords: 20,
    };
    const ctx = buildCtx(
      "writer",
      runtimeResult(COMPLETE_WRITER_RESPONSE, { stopReason: "length" }),
      "writing",
    );

    const out = await agent.invoke(input, ctx);

    expect(out.chapterTitle).toBe("完整章");
    expect(out.chapterText).toBe("这是一段有结束哨兵的完整正文。");
  });

  it("accepts complete ReviserAgent content settled after terminal sentinel", async () => {
    const agent = new ReviserAgent();
    const input: ReviserInput = {
      mode: "instruct",
      instruction: "压缩一点",
      chapterText: "原文。",
      chapterNumber: 1,
      chapterTitle: "测试章",
    };
    const ctx = buildCtx(
      "reviser",
      runtimeResult(COMPLETE_REVISER_RESPONSE, {
        status: "degraded",
        stopReason: "stream_settled_after_terminal_sentinel",
      }),
      "revising",
    );

    const out = await agent.invoke(input, ctx);

    expect(out.revisedText).toBe("这是一段有结束哨兵的完整修订正文。");
    expect(out.notes).toEqual([]);
  });

  it("recovers planner stopReason=length when content carries the PLAN_END sentinel", async () => {
    // New behavior from the agent output contract table: planner now has a
    // prose end tag, so a length-flagged result whose text still reached the
    // sentinel is salvaged instead of thrown (luga plan-review nit 1).
    const agent = new PlannerAgent();
    const raw = [
      "---",
      "chapter: 1",
      "goal: 测试目标",
      "isGoldenOpening: false",
      "---",
      "",
      "## 当前任务",
      "推进。",
      "",
      "=== PLAN_END ===",
    ].join("\n");
    const ctx = buildCtx(
      "planner",
      runtimeResult(raw, { stopReason: "length" }),
      "planning",
    );

    const out = await agent.invoke({ chapterNumber: 1 }, ctx);

    expect(out.frontmatter.goal).toBe("测试目标");
    expect(out.body).not.toContain("PLAN_END");
  });
});
