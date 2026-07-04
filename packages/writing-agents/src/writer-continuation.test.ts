// Writer length-continuation stitching (spec 2026-07-04): providers with a
// hard 4096 output cap (or intermittent stream drops) stop mid-chapter with
// stopReason=length and no CHAPTER_END. The writer appends a continuation
// request (never a full re-emission — that re-hits the cap) and stitches,
// up to 3 rounds. Everything downstream (parse, word gate) sees the whole.
import { describe, expect, it } from "vitest";
import type {
  AgentContext,
  AgentRuntimeResult,
} from "@muses/writing-core";
import { EventBus, MockAgentRuntime } from "@muses/writing-core";
import type { AgentName, ResolvedRoute } from "@muses/writing-contracts";
import type { AgentRuntimeRequest } from "@muses/writing-core";
import { PlannerAgent } from "./planner.js";
import { WriterAgent, type WriterInput } from "./writer.js";
import type { ComposerOutput } from "./composer.js";
import type { PlannerOutput } from "./planner.js";

type RuntimeMetadata = {
  readonly status?: string;
  readonly stopReason?: string;
};

function runtimeResult(
  content: string,
  metadata: RuntimeMetadata = {},
): AgentRuntimeResult {
  return {
    content,
    sessionId: "writer-continuation",
    tokens: { prompt: 10, completion: 20 },
    ...metadata,
  } as AgentRuntimeResult;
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
    ruleStack: { hard: [], soft: [], diagnostic: [], styleSpec: [] },
    styleAnchors: [],
  };
}

function buildCtx(
  agent: AgentName,
  replies: Array<AgentRuntimeResult | (() => AgentRuntimeResult)>,
): { ctx: AgentContext; requests: AgentRuntimeRequest[] } {
  const requests: AgentRuntimeRequest[] = [];
  const runtime = new MockAgentRuntime().onAgent(agent, (req) => {
    requests.push(req);
    const reply = replies[Math.min(requests.length - 1, replies.length - 1)]!;
    return typeof reply === "function" ? reply() : reply;
  });
  const route: ResolvedRoute = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
    matched: true,
  };
  return {
    ctx: {
      runtime,
      bus: new EventBus(),
      bookId: "book-continuation",
      chapter: 1,
      stage: "writing",
      route,
    },
    requests,
  };
}

function writerInput(): WriterInput {
  return {
    context: buildComposerOutput(),
    memo: "按 memo 写正文",
    targetWords: 20, // hardMin 10
  };
}

const PART_1 = [
  "=== CHAPTER_TITLE ===",
  "续章",
  "",
  "=== CHAPTER_CONTENT ===",
  "第一段落还没有写完",
].join("\n");
const PART_2 = "，现在补全了结尾的十来个字。\n\n=== CHAPTER_END ===";

describe("writer length-continuation stitching", () => {
  it("length stop without sentinel → one append-mode continuation, stitched parse", async () => {
    const { ctx, requests } = buildCtx("writer", [
      runtimeResult(PART_1, { stopReason: "length" }),
      runtimeResult(PART_2, { stopReason: "stop" }),
    ]);

    const out = await new WriterAgent().invoke(writerInput(), ctx);

    expect(requests).toHaveLength(2);
    expect(out.chapterText).toBe("第一段落还没有写完，现在补全了结尾的十来个字。");
    const contMessages = requests[1]!.messages;
    expect(contMessages.at(-2)).toMatchObject({ role: "assistant", content: PART_1 });
    expect(contMessages.at(-1)?.content).toContain("不要重复任何已写内容");
    expect(contMessages.at(-1)?.content).toContain("CHAPTER_END");
  });

  it("trims the overlap when the continuation re-emits a tail", async () => {
    const { ctx, requests } = buildCtx("writer", [
      runtimeResult(PART_1, { stopReason: "length" }),
      runtimeResult(`还没有写完${PART_2}`, { stopReason: "stop" }),
    ]);

    const out = await new WriterAgent().invoke(writerInput(), ctx);

    expect(requests).toHaveLength(2);
    expect(out.chapterText).toBe("第一段落还没有写完，现在补全了结尾的十来个字。");
    expect(out.chapterText.match(/还没有写完/g)).toHaveLength(1);
  });

  it("full-duplicate continuation trims to empty, consumes a round, loop continues", async () => {
    const { ctx, requests } = buildCtx("writer", [
      runtimeResult(PART_1, { stopReason: "length" }),
      runtimeResult(PART_1, { stopReason: "length" }), // model restated everything
      runtimeResult(PART_2, { stopReason: "stop" }),
    ]);

    const out = await new WriterAgent().invoke(writerInput(), ctx);

    expect(requests).toHaveLength(3);
    expect(out.chapterText).toBe("第一段落还没有写完，现在补全了结尾的十来个字。");
  });

  it("stream-drop stop (stream_closed_without_done) continues the same way", async () => {
    const { ctx, requests } = buildCtx("writer", [
      runtimeResult(PART_1, { status: "degraded", stopReason: "stream_closed_without_done" }),
      runtimeResult(PART_2, { stopReason: "stop" }),
    ]);

    const out = await new WriterAgent().invoke(writerInput(), ctx);
    expect(requests).toHaveLength(2);
    expect(out.chapterText).toContain("补全了结尾");
  });

  it("length stop WITH sentinel → salvage path, zero continuations", async () => {
    const complete = `${PART_1}，一句话写完了整章。\n\n=== CHAPTER_END ===`;
    const { ctx, requests } = buildCtx("writer", [
      runtimeResult(complete, { stopReason: "length" }),
    ]);

    const out = await new WriterAgent().invoke(writerInput(), ctx);
    expect(requests).toHaveLength(1);
    expect(out.chapterText).toContain("一句话写完了整章");
  });

  it("budget exhausted (3 rounds) still sentinel-less → today's rejected-result error, 4 calls", async () => {
    const { ctx, requests } = buildCtx("writer", [
      runtimeResult(PART_1, { stopReason: "length" }),
      runtimeResult("继续写但仍然没有哨兵一", { stopReason: "length" }),
      runtimeResult("继续写但仍然没有哨兵二", { stopReason: "length" }),
      runtimeResult("继续写但仍然没有哨兵三", { stopReason: "length" }),
    ]);

    await expect(new WriterAgent().invoke(writerInput(), ctx)).rejects.toThrow(
      /writer: runtime result rejected \(stopReason=length\)/,
    );
    expect(requests).toHaveLength(4);
  });

  it("abort during a continuation round propagates AbortError", async () => {
    const abortError = Object.assign(new Error("aborted"), { name: "AbortError" });
    const { ctx, requests } = buildCtx("writer", [
      runtimeResult(PART_1, { stopReason: "length" }),
      () => {
        throw abortError;
      },
    ]);

    await expect(new WriterAgent().invoke(writerInput(), ctx)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(requests).toHaveLength(2);
  });

  it("planner keeps the knob at 0 — length stop rejects after a single call", async () => {
    const { ctx, requests } = buildCtx("planner", [
      runtimeResult("---\nchapter: 1\ngoal: g\n---\n\nbody", { stopReason: "length" }),
    ]);

    await expect(
      new PlannerAgent().invoke({ chapterNumber: 1 }, ctx),
    ).rejects.toThrow(/planner: runtime result rejected/);
    expect(requests).toHaveLength(1);
  });
});

describe("writer length-continuation — zero-output bail (run 29430a74)", () => {
  it("an empty continuation round (all-thinking route) bails immediately", async () => {
    const { ctx, requests } = buildCtx("writer", [
      runtimeResult("", { stopReason: "length" }),  // pure-reasoning round, no prose
      runtimeResult("", { stopReason: "length" }),
      runtimeResult("", { stopReason: "length" }),
      runtimeResult("", { stopReason: "length" }),
    ]);

    await expect(new WriterAgent().invoke(writerInput(), ctx)).rejects.toThrow(
      /writer: runtime result rejected/,
    );
    // first call + ONE continuation that came back empty — not 4 rounds of cap-burn
    expect(requests).toHaveLength(2);
  });
});
