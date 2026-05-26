/**
 * Reviser-focused tests.
 *
 * Each test wires only the agent + a MockProvider (no full Pipeline) so we
 * can verify boundary behavior surgically. The full pipeline integration
 * test lives in smoke.test.ts.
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
import type { AuditIssue, RouteSpec } from "@muses/writing-contracts";
import { ReviserAgent, REVISE_MODES, type ReviserInput } from "./reviser.js";

function buildHarness(): { ctx: AgentContext; provider: MockProvider } {
  const bus = new EventBus();
  const provider = new MockProvider();
  const llm = new InstrumentedLLMClient(provider, bus);
  const subagent = new StandaloneSubagentClient(llm);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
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
  it("refuses when issues list is empty (audit-driven modes)", async () => {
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

describe("ReviserAgent — instruct mode (Subproject D)", () => {
  it("is listed in REVISE_MODES", () => {
    expect(REVISE_MODES).toContain("instruct");
  });

  it("accepts instruct mode without issues and dispatches to the LLM", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
        mode: "instruct",
        fixedIds: [],
        revisedText: "改写后的（按指令冷了一点的）正文。",
        notes: ["指令含糊但已照办"],
      }),
    );
    const agent = new ReviserAgent();
    const input: ReviserInput = {
      mode: "instruct",
      instruction: "把这句话改冷一点",
      chapterText: "原文。",
      chapterNumber: 1,
      chapterTitle: "测试章",
    };
    const out = await agent.invoke(input, ctx);
    expect(out.mode).toBe("instruct");
    expect(out.fixedIssueIds).toEqual([]);
    expect(out.revisedText).toContain("冷了");
    expect(out.notes).toHaveLength(1);
  });

  it("accepts instruct mode WITHOUT requiring any issueIds (issues field optional)", async () => {
    // Critical contract: instruct mode skips the empty-issues guard that
    // the other 6 modes enforce.
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
        mode: "instruct",
        fixedIds: [],
        revisedText: "instruct 输出（无 issue 列表）。",
      }),
    );
    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          instruction: "删去多余的形容词",
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
          // Intentionally NO `issues` field — exercises the optional path.
        },
        ctx,
      ),
    ).resolves.toBeDefined();
  });

  it("refuses when instruction is missing or empty", async () => {
    const { ctx } = buildHarness();
    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          // @ts-expect-error deliberately missing required field
          instruction: undefined,
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/non-empty `instruction`/i);
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          instruction: "   \n  ",
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/non-empty `instruction`/i);
  });

  it("renders the scope range into the user message and the agent confirms instruct", async () => {
    const { ctx, provider } = buildHarness();
    let capturedUserMessage = "";
    provider.when(
      (req) => {
        const sys = req.messages.find((m) => m.role === "system");
        if (!sys?.content?.includes("你是一位严谨的中文网文改稿编辑")) {
          return false;
        }
        capturedUserMessage =
          req.messages.find((m) => m.role === "user")?.content ?? "";
        return true;
      },
      cannedResponse({
        mode: "instruct",
        fixedIds: [],
        revisedText: "改写后的正文 — 仅范围内修改。",
      }),
    );
    const agent = new ReviserAgent();
    await agent.invoke(
      {
        mode: "instruct",
        instruction: "把这一段写得更冷",
        scope: { startIndex: 0, endIndex: 3 },
        chapterText: "原文测试一二三",
        chapterNumber: 1,
        chapterTitle: "测试章",
      },
      ctx,
    );
    expect(capturedUserMessage).toContain("mode: instruct");
    expect(capturedUserMessage).toContain("startIndex: 0");
    expect(capturedUserMessage).toContain("endIndex: 3");
    expect(capturedUserMessage).toContain("把这一段写得更冷");
    // The scoped excerpt is the first 3 chars of "原文测试一二三".
    expect(capturedUserMessage).toContain("原文测");
  });

  it("rejects invalid scope ranges", async () => {
    const { ctx } = buildHarness();
    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          instruction: "改",
          scope: { startIndex: 5, endIndex: 3 }, // end <= start
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/invalid instruct scope/i);
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          instruction: "改",
          scope: { startIndex: 0, endIndex: 999 }, // end > text length
          chapterText: "短",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/invalid instruct scope/i);
  });

  it("ignores a non-empty FIXED_ISSUES block in instruct mode (no subset check)", async () => {
    // For audit-driven modes the parser throws if FIXED_ISSUES contains an
    // id not in the input set. For instruct there is no input set — so the
    // parser must NOT throw. We assert by sending a "rogue" issue id back
    // through the canned response and confirming the call resolves.
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
        mode: "instruct",
        fixedIds: ["pretend-id-from-llm"],
        revisedText: "改稿。",
      }),
    );
    const agent = new ReviserAgent();
    const out = await agent.invoke(
      {
        mode: "instruct",
        instruction: "改一下",
        chapterText: "原文。",
        chapterNumber: 1,
        chapterTitle: "测试章",
      },
      ctx,
    );
    // Surfaced as-is, not validated against an allow-list.
    expect(out.fixedIssueIds).toEqual(["pretend-id-from-llm"]);
  });
});
