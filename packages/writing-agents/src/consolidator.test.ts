/**
 * Consolidator-focused tests.
 *
 * Mirrors the discipline tests in reviser.test.ts: the agent must refuse
 * range mismatches, missing chapters, or schema-invalid output rather than
 * silently producing a degraded proposal.
 */

import { describe, expect, it } from "vitest";
import type { AgentContext } from "@muses/writing-core";
import {
  EventBus,
  InstrumentedLLMClient,
  MockProvider,
  StandaloneSubagentClient,
  MockAgentRuntime,
} from "@muses/writing-core";
import {
  emptyRuntimeState,
  type ChapterSummary,
  type RouteSpec,
  type RuntimeState,
} from "@muses/writing-contracts";
import { ConsolidatorAgent, type ConsolidatorInput } from "./consolidator.js";

function buildHarness(): { ctx: AgentContext; provider: MockProvider } {
  const bus = new EventBus();
  const provider = new MockProvider();
  const llm = new InstrumentedLLMClient(provider, bus);
  const subagent = new StandaloneSubagentClient(llm);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.3,
    matched: true,
  };
  const runtime = new MockAgentRuntime().setDefault(async (req) => {
    const messages = req.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const response = await llm.chat({
      agent: req.agent as any,
      stage: req.stage as any,
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      messages,
      route: req.route,
      ...(req.signal ? { signal: req.signal } : {}),
    });
    return {
      content: response.content,
      sessionId: req.sessionId ?? "session-mock",
      ...(response.usage
        ? { tokens: { prompt: response.usage.prompt, completion: response.usage.completion } }
        : {}),
    };
  });
  const ctx: AgentContext = {
    subagent,
    runtime,
    llm,
    bus,
    bookId: "book-test",
    chapter: 0,
    stage: "idle",
    route,
  };
  return { ctx, provider };
}

function summary(chapter: number, overrides: Partial<ChapterSummary> = {}): ChapterSummary {
  return {
    chapter,
    title: `第${chapter}章`,
    characters: ["林秋"],
    events: `第 ${chapter} 章发生的事。`,
    hookActivity: chapter === 1 ? "H001 planted → progressing" : "—",
    mood: "压抑",
    chapterType: "story",
    kind: "chapter",
    ...overrides,
  };
}

function cannedConsolidationResponse(opts: {
  rangeStart: number;
  rangeEnd: number;
  consolidated?: Partial<ChapterSummary>;
}): string {
  const removeChapters: number[] = [];
  for (let c = opts.rangeStart; c <= opts.rangeEnd; c++) removeChapters.push(c);
  const consolidated = {
    chapter: opts.rangeEnd,
    title: "卷一·杂役院",
    characters: ["林秋"],
    events: `第 ${opts.rangeStart}–${opts.rangeEnd} 章合并摘要。`,
    stateChanges: "持有残纸；知晓红点。",
    hookActivity: "H001 → near_payoff",
    mood: "压抑",
    chapterType: "consolidated",
    kind: "consolidated",
    coversRange: { start: opts.rangeStart, end: opts.rangeEnd },
    ...opts.consolidated,
  };
  return [
    "=== RANGE_CONFIRMED ===",
    `rangeStart=${opts.rangeStart}, rangeEnd=${opts.rangeEnd}`,
    "",
    "=== CONSOLIDATED_SUMMARY ===",
    JSON.stringify(consolidated, null, 2),
    "",
    "=== REMOVE_CHAPTERS ===",
    JSON.stringify(removeChapters),
    "",
    "=== RATIONALE ===",
    "本卷主线 H001。",
  ].join("\n");
}

function buildInput(range: { start: number; end: number }): ConsolidatorInput {
  const truth: RuntimeState = {
    ...emptyRuntimeState(),
    summaries: Array.from({ length: range.end - range.start + 1 }, (_, i) =>
      summary(range.start + i),
    ),
  };
  return {
    rangeStart: range.start,
    rangeEnd: range.end,
    summaries: truth.summaries,
    currentTruth: truth,
  };
}

describe("ConsolidatorAgent — happy path", () => {
  it("produces a StatePatchProposal with one summaryConsolidations op", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是这本小说的卷宗整理人",
      cannedConsolidationResponse({ rangeStart: 1, rangeEnd: 3 }),
    );
    const agent = new ConsolidatorAgent();
    const proposal = await agent.invoke(buildInput({ start: 1, end: 3 }), ctx);
    expect(proposal.proposalId).toMatch(/^cons-/);
    expect(proposal.chapter).toBe(3);
    expect(proposal.jsonDelta.summaryConsolidations).toHaveLength(1);
    const consol = proposal.jsonDelta.summaryConsolidations[0]!;
    expect(consol.removeChapters.sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(consol.appendSummary.kind).toBe("consolidated");
    expect(consol.appendSummary.coversRange).toEqual({ start: 1, end: 3 });
    expect(proposal.generatedBy.agent).toBe("consolidator");
  });
});

describe("ConsolidatorAgent — contract enforcement", () => {
  it("throws on empty / inverted range before any LLM call", async () => {
    const { ctx } = buildHarness();
    const agent = new ConsolidatorAgent();
    const truth = emptyRuntimeState();
    await expect(
      agent.invoke(
        {
          rangeStart: 5,
          rangeEnd: 3,
          summaries: [],
          currentTruth: truth,
        },
        ctx,
      ),
    ).rejects.toThrow(/invalid range/i);
  });

  it("throws when source summaries don't cover the range", async () => {
    const { ctx } = buildHarness();
    const agent = new ConsolidatorAgent();
    const truth: RuntimeState = {
      ...emptyRuntimeState(),
      summaries: [summary(1), summary(3)], // missing chapter 2
    };
    await expect(
      agent.invoke(
        {
          rangeStart: 1,
          rangeEnd: 3,
          summaries: truth.summaries,
          currentTruth: truth,
        },
        ctx,
      ),
    ).rejects.toThrow(/missing chapters 2/i);
  });

  it("throws when the agent returns a different range than requested", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是这本小说的卷宗整理人",
      cannedConsolidationResponse({ rangeStart: 1, rangeEnd: 5 }), // wrong end
    );
    const agent = new ConsolidatorAgent();
    await expect(
      agent.invoke(buildInput({ start: 1, end: 3 }), ctx),
    ).rejects.toThrow(/range mismatch/i);
  });

  it("throws when consolidated.kind is not 'consolidated'", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是这本小说的卷宗整理人",
      cannedConsolidationResponse({
        rangeStart: 1,
        rangeEnd: 2,
        consolidated: { kind: "chapter" },
      }),
    );
    const agent = new ConsolidatorAgent();
    await expect(
      agent.invoke(buildInput({ start: 1, end: 2 }), ctx),
    ).rejects.toThrow(/kind must be "consolidated"/i);
  });

  it("throws when REMOVE_CHAPTERS doesn't exactly cover the closed range", async () => {
    const { ctx, provider } = buildHarness();
    // Build a response with the right range_confirmed and consolidated
    // summary but a doctored REMOVE_CHAPTERS missing chapter 2.
    const partial = cannedConsolidationResponse({ rangeStart: 1, rangeEnd: 3 });
    const tampered = partial.replace(
      "[1,2,3]",
      "[1,3]",
    );
    provider.whenAgent("你是这本小说的卷宗整理人", tampered);
    const agent = new ConsolidatorAgent();
    await expect(
      agent.invoke(buildInput({ start: 1, end: 3 }), ctx),
    ).rejects.toThrow(/REMOVE_CHAPTERS must be exactly/i);
  });

  it("propagates agent REFUSED replies as an error", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是这本小说的卷宗整理人",
      "=== RANGE_CONFIRMED ===\nREFUSED: range mismatch\n",
    );
    const agent = new ConsolidatorAgent();
    await expect(
      agent.invoke(buildInput({ start: 1, end: 2 }), ctx),
    ).rejects.toThrow(/refused/i);
  });
});
