/**
 * Reviser-focused tests.
 *
 * Each test wires only the agent + a MockProvider (no full Pipeline) so we
 * can verify boundary behavior surgically. The full pipeline integration
 * test lives in smoke.test.ts.
 */

import { describe, expect, it } from "vitest";
import type { AgentContext } from "@muses/writing-core";
import { EventBus, InstrumentedLLMClient, MockProvider } from "@muses/writing-core";
import type { AuditIssue, RouteSpec } from "@muses/writing-contracts";
import { ReviserAgent, type ReviserInput } from "./reviser.js";

function buildHarness(): { ctx: AgentContext; provider: MockProvider } {
  const bus = new EventBus();
  const provider = new MockProvider();
  const llm = new InstrumentedLLMClient(provider, bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
    matched: true,
  };
  const ctx: AgentContext = {
    llm,
    bus,
    bookId: "book-test",
    chapter: 1,
    stage: "revising",
    route,
  };
  return { ctx, provider };
}

function buildIssue(id: string, severity: AuditIssue["severity"] = "warn"): AuditIssue {
  return {
    id,
    severity,
    dimension: "Pacing",
    description: `测试问题 ${id}`,
    suggestion: "改一下节奏",
  };
}

function cannedResponse(opts: {
  mode: string;
  fixedIds: string[];
  revisedText: string;
  notes?: string[];
}): string {
  const notes = (opts.notes ?? []).map((n) => `- ${n}`).join("\n");
  return [
    "=== MODE_CONFIRMED ===",
    opts.mode,
    "",
    "=== FIXED_ISSUES ===",
    ...opts.fixedIds.map((id) => `- ${id}: 已改`),
    "",
    "=== REVISED_CONTENT ===",
    opts.revisedText,
    "",
    "=== NOTES ===",
    notes,
  ].join("\n");
}

describe("ReviserAgent — happy path", () => {
  it("returns revised text and the fixed issue ids for a valid spot-fix call", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
        mode: "spot-fix",
        fixedIds: ["i1"],
        revisedText: "改写后的正文。",
        notes: ["发现一处可选优化但未改"],
      }),
    );

    const agent = new ReviserAgent();
    const input: ReviserInput = {
      mode: "spot-fix",
      issues: [buildIssue("i1")],
      chapterText: "原文。",
      chapterNumber: 1,
      chapterTitle: "测试章",
    };
    const out = await agent.invoke(input, ctx);
    expect(out.mode).toBe("spot-fix");
    expect(out.fixedIssueIds).toEqual(["i1"]);
    expect(out.revisedText).toContain("改写");
    expect(out.notes).toHaveLength(1);
  });

  it("supports all 6 modes when caller specifies them explicitly", async () => {
    const modes = ["polish", "rewrite", "rework", "anti-detect", "spot-fix", "auto"] as const;
    for (const mode of modes) {
      const { ctx, provider } = buildHarness();
      provider.whenAgent(
        "你是一位严谨的中文网文改稿编辑",
        cannedResponse({ mode, fixedIds: ["i1"], revisedText: `${mode} 输出。` }),
      );
      const agent = new ReviserAgent();
      const out = await agent.invoke(
        {
          mode,
          issues: [buildIssue("i1")],
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      );
      expect(out.mode).toBe(mode);
      expect(out.revisedText).toContain(mode);
    }
  });
});

describe("ReviserAgent — contract enforcement", () => {
  it("refuses when issues list is empty", async () => {
    const { ctx } = buildHarness();
    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "polish",
          issues: [],
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/empty issues/i);
  });

  it("refuses when mode is invalid", async () => {
    const { ctx } = buildHarness();
    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "magical-mode" as never,
          issues: [buildIssue("i1")],
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/invalid or missing mode/i);
  });

  it("throws when agent silently changes mode (no silent fallback)", async () => {
    const { ctx, provider } = buildHarness();
    // Caller asked spot-fix; model returns polish.
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({ mode: "polish", fixedIds: ["i1"], revisedText: "改写。" }),
    );
    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "spot-fix",
          issues: [buildIssue("i1")],
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/mode mismatch/i);
  });

  it("throws when agent claims to have fixed an issue not in the requested set", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
        mode: "polish",
        fixedIds: ["i1", "i-rogue"],
        revisedText: "改写。",
      }),
    );
    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "polish",
          issues: [buildIssue("i1")],
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/i-rogue/);
  });

  it("propagates the agent's REFUSED reply as an error", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      "=== MODE_CONFIRMED ===\nREFUSED: missing or invalid mode\n",
    );
    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "polish",
          issues: [buildIssue("i1")],
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/refused/i);
  });
});
