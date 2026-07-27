/**
 * Reviser-focused tests.
 *
 * Each test wires only the agent + a scripted runtime (no full Pipeline) so we
 * can verify boundary behavior surgically. The full pipeline integration
 * test lives in smoke.test.ts.
 */

import { describe, expect, it } from "vitest";
import type { ToolCall } from "@muses/writing-core";
import type {
  AgentContext,
  AgentRuntimeRequest,
  AgentRuntimeResult,
} from "@muses/writing-core";
import {
  DRAFT_EDIT_TOOLS,
  EventBus,
  createDraftEditScratch,
  draftRevision,
  executeDraftToolCall,
} from "@muses/writing-core";
import type { AuditIssue, RouteSpec } from "@muses/writing-contracts";
import { ReviserAgent, REVISE_MODES, type ReviserInput } from "./reviser.js";
import { ScriptedRuntime } from "./test-runtime.js";

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
    matched: true,
  };
  const ctx: AgentContext = {
    runtime: provider.runtime,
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

function continuityPatchIssue(): AuditIssue {
  return {
    id: "ca-revise:cr-1:ci-1",
    severity: "warn",
    dimension: "连续性",
    description: "缺过渡\n林秋从桥头到灶膛后的移动缺过渡。",
    suggestion: "补写桥头到灶膛后的行动桥段。",
    evidence: "chapter 第 22 章: 她已蹲在灶膛后，屏住气。",
    module: "continuity",
    majorCategory: "continuity",
    repairLevel: "continuity_patch",
    userAdded: true,
    continuityPatchContext: {
      reviewId: "cr-1",
      sourceIssueId: "ci-1",
      bridgeIssueId: "ca-revise:cr-1:ci-1",
      kind: "missing_transition",
      title: "缺过渡",
      description: "林秋从桥头到灶膛后的移动缺过渡。",
      suggestedAction: "补写桥头到灶膛后的行动桥段。",
      evidence: [{ chapter: 22, source: "chapter", quote: "她已蹲在灶膛后，屏住气。" }],
      relatedFactIds: ["fact-bridge"],
      relatedHookIds: [],
      recalledFactExcerpts: [{ id: "fact-bridge", chapter: 21, text: "林秋仍在桥头" }],
      tokenHints: ["林秋", "桥头", "灶膛"],
    },
  } as AuditIssue;
}

function productionContinuityPatchIssue(): AuditIssue {
  return {
    id: "ca-revise:cr-prod:issue-world-rule-violation-tiger-tally",
    severity: "warn",
    dimension: "连续性",
    description: "虎符来源冲突\n青铜虎符在本章出现，但账本和书规未给出取得过程。",
    suggestion: "补写青铜虎符如何进入林秋手中的过渡。",
    evidence: [
      "summary 第 20 章: 林秋尚未取得虎符",
      "truth 第 21 章: 青铜虎符仍在库房",
      "book_rules 第 1 章: 虎符不得凭空出现",
    ].join("\n"),
    module: "continuity",
    majorCategory: "continuity",
    repairLevel: "continuity_patch",
    userAdded: true,
    continuityPatchContext: {
      reviewId: "cr-prod",
      sourceIssueId: "issue-world-rule-violation-tiger-tally",
      bridgeIssueId: "ca-revise:cr-prod:issue-world-rule-violation-tiger-tally",
      kind: "world_rule_violation",
      title: "虎符来源冲突",
      description: "青铜虎符在本章出现，但账本和书规未给出取得过程。",
      suggestedAction: "补写青铜虎符如何进入林秋手中的过渡。",
      evidence: [
        { chapter: 20, source: "summary", quote: "林秋尚未取得虎符" },
        { chapter: 21, source: "truth", quote: "青铜虎符仍在库房" },
        { chapter: 1, source: "book_rules", quote: "虎符不得凭空出现" },
      ],
      relatedFactIds: ["fact-tiger-tally"],
      relatedHookIds: [],
      recalledFactExcerpts: [{ id: "fact-tiger-tally", chapter: 21, text: "青铜虎符仍在库房" }],
      tokenHints: ["章至", "至第", "青铜虎符"],
    },
  } as AuditIssue;
}

function cannedResponse(opts: {
  revisedText: string;
  includeEnd?: boolean;
  mode?: string;
  fixedIds?: string[];
  notes?: string[];
}): string {
  return [
    "=== REVISED_CONTENT ===",
    opts.revisedText,
    ...(opts.includeEnd === false ? [] : ["", "=== REVISION_END ==="]),
  ].join("\n");
}

function legacyCannedResponse(opts: {
  mode: string;
  fixedIds: string[];
  revisedText: string;
  notes?: string[];
  includeEnd?: boolean;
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
    ...(opts.includeEnd === false ? [] : ["", "=== REVISION_END ==="]),
    "",
    "=== NOTES ===",
    notes,
  ].join("\n");
}

describe("ReviserAgent — happy path", () => {
  it("returns revised text and infers fixed issue ids from the caller-selected issues", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
        revisedText: "改写后的正文。",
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
    expect(out.notes).toEqual([]);
  });

  it("parses continuity-patch issue ids that contain colons (ca-revise:reviewId:issueId)", async () => {
    const { ctx, provider } = buildHarness();
    const id = "ca-revise:ca-1:ci-1";
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({ revisedText: "补了过渡桥段。" }),
    );
    const agent = new ReviserAgent();
    const out = await agent.invoke(
      {
        mode: "auto",
        issues: [buildIssue(id)],
        chapterText: "原文。",
        chapterNumber: 1,
        chapterTitle: "测试章",
      },
      ctx,
    );
    // The full colon-bearing id must round-trip — not truncate to "ca-revise"
    // and trip the "not in the requested set" guard (staged the run live).
    expect(out.fixedIssueIds).toEqual([id]);
  });

  it("supports all 6 modes when caller specifies them explicitly", async () => {
    const modes = ["polish", "rewrite", "rework", "anti-detect", "spot-fix", "auto"] as const;
    for (const mode of modes) {
      const { ctx, provider } = buildHarness();
      provider.whenAgent(
        "你是一位严谨的中文网文改稿编辑",
        cannedResponse({ revisedText: `${mode} 输出。` }),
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

  it("treats caller-selected info issues as editable work rather than notes-only", async () => {
    const { ctx, provider } = buildHarness();
    let capturedSystemMessage = "";
    let capturedUserMessage = "";
    provider.when(
      (req) => {
        capturedSystemMessage =
          req.messages.find((message) => message.role === "system")?.content ?? "";
        capturedUserMessage =
          req.messages.find((message) => message.role === "user")?.content ?? "";
        return capturedSystemMessage.includes("你是一位严谨的中文网文改稿编辑");
      },
      cannedResponse({
        revisedText: "按 info issue 做了最小改稿后的正文。",
      }),
    );

    const agent = new ReviserAgent();
    const out = await agent.invoke(
      {
        mode: "auto",
        issues: [buildIssue("info-1", "info")],
        chapterText: "原文。",
        chapterNumber: 1,
        chapterTitle: "测试章",
      },
      ctx,
    );

    expect(out.fixedIssueIds).toEqual(["info-1"]);
    expect(capturedUserMessage).toContain("[info]");
    expect(capturedSystemMessage).not.toContain("info → 仅追加 NOTES 不改稿");
    expect(capturedSystemMessage).toContain("不能因为 severity=info 拒绝改正文");
  });

  it("renders tasteSpec into the legacy user message without changing the system prompt", async () => {
    const { ctx, provider } = buildHarness();
    const tasteSpec = "[taste·必须] 禁用廉价赛博比喻（禁用：霓虹、像潮水）";
    let capturedSystemMessage = "";
    let capturedUserMessage = "";
    provider.when(
      (req) => {
        capturedSystemMessage =
          req.messages.find((message) => message.role === "system")?.content ?? "";
        capturedUserMessage =
          req.messages.find((message) => message.role === "user")?.content ?? "";
        return capturedSystemMessage.includes("你是一位严谨的中文网文改稿编辑");
      },
      cannedResponse({
        revisedText: "按口味规则改写后的正文。",
      }),
    );

    await new ReviserAgent().invoke(
      {
        mode: "polish",
        issues: [buildIssue("taste-1")],
        chapterText: "霓虹像潮水一样涌来。",
        chapterNumber: 1,
        chapterTitle: "测试章",
        tasteSpec,
      },
      ctx,
    );

    expect(capturedUserMessage).toContain("## 用户口味规则（去AI味，改稿时必须遵守）");
    expect(capturedUserMessage).toContain(tasteSpec);
    expect(capturedSystemMessage).not.toContain(tasteSpec);
  });

  it("keeps the legacy user message unchanged when tasteSpec is omitted", async () => {
    const { ctx, provider } = buildHarness();
    let capturedUserMessage = "";
    provider.when(
      (req) => {
        capturedUserMessage =
          req.messages.find((message) => message.role === "user")?.content ?? "";
        return req.messages.some((message) =>
          message.role === "system"
          && message.content.includes("你是一位严谨的中文网文改稿编辑")
        );
      },
      cannedResponse({
        revisedText: "没有 tasteSpec 的改稿正文。",
      }),
    );

    await new ReviserAgent().invoke(
      {
        mode: "rewrite",
        issues: [buildIssue("plain-1")],
        chapterText: "原文。",
        chapterNumber: 1,
        chapterTitle: "测试章",
      },
      ctx,
    );

    expect(capturedUserMessage).not.toContain("用户口味规则");
    expect(capturedUserMessage).not.toContain("taste·必须");
  });
});

describe("ReviserAgent — continuity patch micro-loop", () => {
  it("runs ordinary issues first and continuity_patch micro-loop last", async () => {
    const { ctx, provider } = buildHarness();
    const prompts: string[] = [];
    const responses = [
      cannedResponse({ revisedText: "普通改写后。\n\n她已蹲在灶膛后，屏住气。" }),
      cannedResponse({
        revisedText: "普通改写后。\n\n林秋从桥头绕到灶膛后，确认她已蹲在灶膛后，屏住气。",
      }),
    ];
    provider.whenAgent("你是一位严谨的中文网文改稿编辑", (req) => {
      prompts.push(req.messages.at(-1)?.content ?? "");
      return responses[prompts.length - 1] ?? responses.at(-1)!;
    });

    const output = await new ReviserAgent().invoke({
      mode: "auto",
      chapterText: "原文。\n\n她已蹲在灶膛后，屏住气。",
      chapterNumber: 22,
      chapterTitle: "灰口藏符",
      issues: [
        {
          id: "surface-1",
          severity: "warn",
          dimension: "节奏",
          description: "开头略慢",
          majorCategory: "prose_surface",
          repairLevel: "textual_patch",
        },
        continuityPatchIssue(),
      ],
    }, ctx);

    expect(output.revisedText).toContain("林秋从桥头绕到灶膛后");
    expect(output.fixedIssueIds).toEqual(["surface-1", "ca-revise:cr-1:ci-1"]);
    expect(prompts[0]).toContain("surface-1");
    expect(prompts[0]).not.toContain("ca-revise:cr-1:ci-1");
    expect(prompts[1]).toContain("ca-revise:cr-1:ci-1");
    expect(prompts[1]).toContain("普通改写后");
    expect(prompts[1]).not.toContain("不要润色无关段落");
  });

  it("returns the ordinary baseline and marks continuity unresolved when continuity retry cannot repair it", async () => {
    const { ctx, provider } = buildHarness();
    let calls = 0;
    provider.whenAgent("你是一位严谨的中文网文改稿编辑", () => {
      calls += 1;
      return cannedResponse({ revisedText: "普通改写后，但原锚点消失。" });
    });

    const output = await new ReviserAgent().invoke({
      mode: "auto",
      chapterText: "原文。\n\n她已蹲在灶膛后，屏住气。",
      chapterNumber: 22,
      chapterTitle: "灰口藏符",
      issues: [
        {
          id: "surface-1",
          severity: "warn",
          dimension: "节奏",
          description: "开头略慢",
          majorCategory: "prose_surface",
          repairLevel: "textual_patch",
        },
        continuityPatchIssue(),
      ],
    }, ctx);

    expect(calls).toBe(3);
    expect(output.revisedText).toBe("普通改写后，但原锚点消失。");
    expect(output.fixedIssueIds).toEqual(["surface-1"]);
    expect(output.continuityPatchGuard?.status).toBe("unresolved");
    expect(output.continuityPatchGuard?.attempts).toBe(2);
    expect(output.continuityPatchGuard?.unresolved[0]?.reason).toBe(
      "target_not_touched",
    );
  });

  it("retries once with a narrower continuity prompt after guard failure", async () => {
    const { ctx, provider } = buildHarness();
    const prompts: string[] = [];
    const responses = [
      cannedResponse({ revisedText: "原文被乱改。\n\n林秋从桥头绕到灶膛后，屏住气。" }),
      cannedResponse({ revisedText: "原文。\n\n林秋从桥头绕到灶膛后，屏住气。" }),
    ];
    provider.whenAgent("你是一位严谨的中文网文改稿编辑", (req) => {
      prompts.push(req.messages.at(-1)?.content ?? "");
      return responses[prompts.length - 1] ?? responses.at(-1)!;
    });

    const output = await new ReviserAgent().invoke({
      mode: "auto",
      chapterText: "原文。\n\n她已蹲在灶膛后，屏住气。",
      chapterNumber: 22,
      chapterTitle: "灰口藏符",
      issues: [continuityPatchIssue()],
    }, ctx);

    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("上一次 continuity_patch 未通过确定性 guard");
    expect(prompts[1]).toContain("只针对上面列出的具体失败原因缩窄修复，不要换路线或重写整章");
    expect(prompts[1]).toContain("允许在同一定位窗口内替换锚点段");
    expect(output.continuityPatchGuard?.attempts).toBe(2);
    expect(output.fixedIssueIds).toEqual(["ca-revise:cr-1:ci-1"]);
  });

  it("renders tasteSpec into continuity first and retry prompts without changing the system prompt", async () => {
    const { ctx, provider } = buildHarness();
    const tasteSpec = "[taste·必须] 禁用廉价沉默句（禁用：沉默了片刻、没说话）";
    const systemPrompts: string[] = [];
    const userPrompts: string[] = [];
    const responses = [
      cannedResponse({ revisedText: "原文被乱改。\n\n林秋从桥头绕到灶膛后，屏住气。" }),
      cannedResponse({ revisedText: "原文。\n\n林秋从桥头绕到灶膛后，屏住气。" }),
    ];
    provider.whenAgent("你是一位严谨的中文网文改稿编辑", (req) => {
      systemPrompts.push(req.messages.find((m) => m.role === "system")?.content ?? "");
      userPrompts.push(req.messages.find((m) => m.role === "user")?.content ?? "");
      return responses[userPrompts.length - 1] ?? responses.at(-1)!;
    });

    await new ReviserAgent().invoke({
      mode: "auto",
      chapterText: "原文。\n\n她已蹲在灶膛后，屏住气。",
      chapterNumber: 22,
      chapterTitle: "灰口藏符",
      issues: [continuityPatchIssue()],
      tasteSpec,
    }, ctx);

    expect(userPrompts).toHaveLength(2);
    expect(userPrompts[0]).toContain("## continuity_patch bundle");
    expect(userPrompts[0]).toContain("## 用户口味规则（去AI味，改稿时必须遵守）");
    expect(userPrompts[0]).toContain(tasteSpec);
    expect(userPrompts[1]).toContain("上一次 continuity_patch 未通过确定性 guard");
    expect(userPrompts[1]).toContain("## 用户口味规则（去AI味，改稿时必须遵守）");
    expect(userPrompts[1]).toContain(tasteSpec);
    expect(systemPrompts).toHaveLength(2);
    expect(systemPrompts.every((prompt) => !prompt.includes(tasteSpec))).toBe(true);
  });

  it("does not convert user abort into continuity timeout metadata", async () => {
    const { ctx, provider } = buildHarness();
    let handlerCalls = 0;
    provider.whenAgent("你是一位严谨的中文网文改稿编辑", () => {
      handlerCalls += 1;
      return cannedResponse({ revisedText: "不会执行。" });
    });
    const controller = new AbortController();
    controller.abort();

    await expect(new ReviserAgent().invoke({
      mode: "auto",
      chapterText: "原文。\n\n她已蹲在灶膛后，屏住气。",
      chapterNumber: 22,
      chapterTitle: "灰口藏符",
      issues: [continuityPatchIssue()],
    }, { ...ctx, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(handlerCalls).toBe(0);
  });

  it("keeps guard diagnostics when structural proxy passes", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
        revisedText: "原文。\n\n林秋从桥头绕到灶膛后，确认她已蹲在灶膛后，屏住气。",
      }),
    );

    const output = await new ReviserAgent().invoke({
      mode: "auto",
      chapterText: "原文。\n\n她已蹲在灶膛后，屏住气。",
      chapterNumber: 22,
      chapterTitle: "灰口藏符",
      issues: [continuityPatchIssue()],
    }, ctx);

    expect(output.continuityPatchGuard).toMatchObject({
      status: "passed",
      passedIssueIds: ["ca-revise:cr-1:ci-1"],
    });
  });

  it("runs the micro-loop when production continuity evidence anchors by token hints", async () => {
    const { ctx, provider } = buildHarness();
    let calls = 0;
    provider.whenAgent("你是一位严谨的中文网文改稿编辑", () => {
      calls += 1;
      return cannedResponse({
        revisedText: [
          "开场。",
          "林秋先从库房暗格取出青铜虎符，确认铜纹无误。",
          "林秋摸到青铜虎符，掌心发凉。",
          "第三段。",
          "第四段。",
        ].join("\n\n"),
      });
    });

    const output = await new ReviserAgent().invoke({
      mode: "auto",
      chapterText: [
        "开场。",
        "林秋摸到青铜虎符，掌心发凉。",
        "第三段。",
        "第四段。",
      ].join("\n\n"),
      chapterNumber: 21,
      chapterTitle: "虎符入手",
      issues: [productionContinuityPatchIssue()],
    }, ctx);

    expect(calls).toBe(1);
    expect(output.fixedIssueIds).toEqual([
      "ca-revise:cr-prod:issue-world-rule-violation-tiger-tally",
    ]);
    expect(output.continuityPatchGuard?.status).toBe("passed");
  });

  it("strips stale continuationFrom before the ordinary subcall in mixed bundles", async () => {
    const { ctx, provider } = buildHarness();
    const capturedMessages: string[][] = [];
    const responses = [
      cannedResponse({ revisedText: "普通改写后。\n\n她已蹲在灶膛后，屏住气。" }),
      cannedResponse({
        revisedText: "普通改写后。\n\n林秋从桥头绕到灶膛后，确认她已蹲在灶膛后，屏住气。",
      }),
    ];
    provider.whenAgent("你是一位严谨的中文网文改稿编辑", (req) => {
      capturedMessages.push(req.messages.map((message) => message.content));
      return responses[capturedMessages.length - 1] ?? responses.at(-1)!;
    });

    await new ReviserAgent().invoke({
      mode: "auto",
      chapterText: "原文。\n\n她已蹲在灶膛后，屏住气。",
      chapterNumber: 22,
      chapterTitle: "灰口藏符",
      issues: [
        {
          id: "surface-1",
          severity: "warn",
          dimension: "节奏",
          description: "开头略慢",
          majorCategory: "prose_surface",
          repairLevel: "textual_patch",
        },
        continuityPatchIssue(),
      ],
    }, {
      ...ctx,
      continuationFrom: "=== REVISED_CONTENT ===\n半截 continuity 输出",
    } as AgentContext & { readonly continuationFrom: string });

    expect(capturedMessages[0]?.join("\n")).not.toContain("半截 continuity 输出");
    expect(capturedMessages[0]?.join("\n")).not.toContain("在其基础上恢复");
    expect(capturedMessages[1]?.join("\n")).not.toContain("半截 continuity 输出");
  });

  it("strips stale continuationFrom before continuity-only micro-loop calls", async () => {
    const { ctx, provider } = buildHarness();
    let captured = "";
    provider.whenAgent("你是一位严谨的中文网文改稿编辑", (req) => {
      captured = req.messages.map((message) => message.content).join("\n");
      return cannedResponse({
        revisedText: "原文。\n\n林秋从桥头绕到灶膛后，确认她已蹲在灶膛后，屏住气。",
      });
    });

    const output = await new ReviserAgent().invoke({
      mode: "auto",
      chapterText: "原文。\n\n她已蹲在灶膛后，屏住气。",
      chapterNumber: 22,
      chapterTitle: "灰口藏符",
      issues: [continuityPatchIssue()],
    }, {
      ...ctx,
      continuationFrom: "=== REVISED_CONTENT ===\n半截 continuity 输出",
    } as AgentContext & { readonly continuationFrom: string });

    expect(captured).not.toContain("半截 continuity 输出");
    expect(captured).not.toContain("在其基础上恢复");
    expect(output.continuityPatchGuard?.status).toBe("passed");
  });
});

describe("ReviserAgent — output completeness gate", () => {
  it("uses Reviser-specific continuation instructions when resuming partial output", async () => {
    const { ctx, provider } = buildHarness();
    let capturedMessages: ReadonlyArray<{ role: string; content: string }> = [];
    provider.when(
      (req) => {
        const sys = req.messages.find((m) => m.role === "system");
        if (!sys?.content?.includes("你是一位严谨的中文网文改稿编辑")) {
          return false;
        }
        capturedMessages = req.messages;
        return true;
      },
      cannedResponse({
        revisedText: "恢复后的完整改稿。",
      }),
    );
    const agent = new ReviserAgent();
    await agent.invoke(
      {
        mode: "auto",
        issues: [buildIssue("i1")],
        chapterText: "原文。",
        chapterNumber: 1,
        chapterTitle: "测试章",
      },
      {
        ...ctx,
        continuationFrom: "=== REVISED_CONTENT ===\n半截改稿",
      } as AgentContext & { readonly continuationFrom: string },
    );

    const tail = capturedMessages.at(-1)?.content ?? "";
    expect(capturedMessages.slice(-2).map((m) => m.role)).toEqual(["assistant", "user"]);
    expect(tail).toContain("=== REVISED_CONTENT ===");
    expect(tail).toContain("=== REVISION_END ===");
    expect(tail).not.toContain("=== MODE_CONFIRMED ===");
    expect(tail).not.toContain("=== FIXED_ISSUES ===");
    expect(tail).not.toContain("=== NOTES ===");
    expect(tail).toContain("修改摘要");
    expect(tail).not.toContain("=== CHAPTER_TITLE ===");
  });

  it("rejects REVISED_CONTENT that reaches EOF without REVISION_END", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      [
        "=== REVISED_CONTENT ===",
        "这是一段没有结束哨兵的修订正文。",
      ].join("\n"),
    );

    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          instruction: "压缩一点",
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/ReviserAgent.*missing REVISION_END/i);
  });

  it("rejects an extra section tag between REVISED_CONTENT and REVISION_END", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      [
        "=== REVISED_CONTENT ===",
        "这是一段修订正文。",
        "",
        "=== NOTES ===",
        "- 这不应夹在正文和结束哨兵之间。",
        "",
        "=== REVISION_END ===",
      ].join("\n"),
    );

    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          instruction: "压缩一点",
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/ReviserAgent.*REVISION_END/i);
  });

  it("rejects REVISION_END when the sentinel line has trailing text", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      [
        "=== REVISED_CONTENT ===",
        "这是一段修订正文。",
        "",
        "=== REVISION_END === trailing",
      ].join("\n"),
    );

    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          instruction: "压缩一点",
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/ReviserAgent.*REVISION_END/i);
  });

  it("rejects malformed REVISION_END inside content even when a later REVISION_END is valid", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      [
        "=== REVISED_CONTENT ===",
        "这是一段修订正文。",
        "=== REVISION_END === trailing",
        "",
        "=== REVISION_END ===",
      ].join("\n"),
    );

    const agent = new ReviserAgent();
    await expect(
      agent.invoke(
        {
          mode: "instruct",
          instruction: "压缩一点",
          chapterText: "原文。",
          chapterNumber: 1,
          chapterTitle: "测试章",
        },
        ctx,
      ),
    ).rejects.toThrow(/ReviserAgent.*REVISION_END/i);
  });

  it("accepts REVISED_CONTENT with REVISION_END and strips the sentinel", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
        revisedText: "这是带结束哨兵的修订正文。",
        includeEnd: true,
      }),
    );

    const agent = new ReviserAgent();
    const out = await agent.invoke(
      {
        mode: "instruct",
        instruction: "压缩一点",
        chapterText: "原文。",
        chapterNumber: 1,
        chapterTitle: "测试章",
      },
      ctx,
    );

    expect(out.revisedText).toBe("这是带结束哨兵的修订正文。");
    expect(out.revisedText).not.toContain("REVISION_END");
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
      legacyCannedResponse({ mode: "polish", fixedIds: ["i1"], revisedText: "改写。" }),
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
      legacyCannedResponse({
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
        revisedText: "改写后的（按指令冷了一点的）正文。",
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
    expect(out.notes).toEqual([]);
  });

  it("accepts instruct mode WITHOUT requiring any issueIds (issues field optional)", async () => {
    // Critical contract: instruct mode skips the empty-issues guard that
    // the other 6 modes enforce.
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      "你是一位严谨的中文网文改稿编辑",
      cannedResponse({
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
      legacyCannedResponse({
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
    // Legacy format compatibility: surfaced as-is, not validated against an allow-list.
    expect(out.fixedIssueIds).toEqual(["pretend-id-from-llm"]);
  });
});

describe("ReviserAgent — edit-tool loop path (Ship 4)", () => {
  const DRAFT = "第一段。\n\n第二段有问题。\n\n第三段。";

  function buildToolCtx(replies: Array<{ content?: string; toolCalls?: ToolCall[] }>): {
    ctx: AgentContext;
    requests: AgentRuntimeRequest[];
    scratch: ReturnType<typeof createDraftEditScratch>;
  } {
    const bus = new EventBus();
    const requests: AgentRuntimeRequest[] = [];
    const queue = [...replies];
    const execute = async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
      requests.push(req);
      const next = queue.shift();
      if (next === undefined) throw new Error("no scripted reply left");
      return {
        content: next.content ?? "",
        ...(next.toolCalls !== undefined ? { toolCalls: next.toolCalls } : {}),
        sessionId: "session-mock",
      };
    };
    const scratch = createDraftEditScratch({ attemptId: "attempt-rev-1", text: DRAFT });
    const ctx: AgentContext = {
      runtime: { execute, stream: async (req) => execute(req) },
      bus,
      bookId: "book-test",
      chapter: 7,
      stage: "revising",
      route: { provider: "mock", model: "mock-model", temperature: 0.5, matched: true },
      toolHost: {
        attemptId: "attempt-rev-1",
        draft: {
          chapter: 7,
          attemptId: "attempt-base-1",
          revision: draftRevision(DRAFT),
          text: DRAFT,
          path: ".swarm/drafts/0007/draft.md",
        },
        tools: DRAFT_EDIT_TOOLS,
        executeTool: (call) => executeDraftToolCall(scratch, call),
      },
    };
    return { ctx, requests, scratch };
  }

  const finishToolCall = {
    id: "call-finish",
    name: "finish_revision",
    arguments: { fixedIssueIds: ["i1"], summary: "完成" },
  } as ToolCall;

  it("uses the tool loop when ctx.toolHost is present (audit-driven mode)", async () => {
    const { ctx, requests } = buildToolCtx([{ toolCalls: [finishToolCall] }]);
    const agent = new ReviserAgent();
    const out = await agent.invoke(
      {
        mode: "polish",
        issues: [buildIssue("i1")],
        chapterText: DRAFT,
        chapterNumber: 7,
        chapterTitle: "第七章",
      },
      ctx,
    );

    // Scripted with finish only and no edit: that is a decline, and a claimed
    // fix that never happened must not propagate as a fixed issue.
    expect(out.toolLoop?.status).toBe("declined");
    expect(out.fixedIssueIds).toEqual([]);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.tools?.map((t) => t.name)).toContain("finish_revision");
    // tool path never asks for the legacy sentinels
    expect(requests[0]!.messages.some((m) => m.content.includes("REVISED_CONTENT"))).toBe(false);
  });

  it("instruct mode ignores toolHost and stays on the legacy sentinel path", async () => {
    const { ctx, requests } = buildToolCtx([
      { content: cannedResponse({ revisedText: "改后的正文" }) },
    ]);
    const agent = new ReviserAgent();
    const out = await agent.invoke(
      {
        mode: "instruct",
        instruction: "把第二段改冷一点",
        chapterText: DRAFT,
        chapterNumber: 7,
        chapterTitle: "第七章",
      },
      ctx,
    );

    expect(out.revisedText).toBe("改后的正文");
    expect(out.toolLoop).toBeUndefined();
    expect(requests[0]!.tools).toBeUndefined();
  });

  it("tool path runs continuity issues through the same loop (no micro-loop)", async () => {
    const { ctx, requests } = buildToolCtx([{ toolCalls: [finishToolCall] }]);
    const agent = new ReviserAgent();
    const out = await agent.invoke(
      {
        mode: "spot-fix",
        issues: [buildIssue("i1"), continuityPatchIssue()],
        chapterText: DRAFT,
        chapterNumber: 7,
        chapterTitle: "第七章",
      },
      ctx,
    );

    expect(out.toolLoop?.status).toBe("declined"); // finish-only script = decline
    // single tool-loop invocation — not ordinary + continuity micro-loop
    expect(requests).toHaveLength(1);
    expect(out.continuityPatchGuard).toBeUndefined();
    // both issues are listed in the bundle prompt
    expect(requests[0]!.messages[1]!.content).toContain("i1");
    expect(requests[0]!.messages[1]!.content).toContain("ca-revise:cr-1:ci-1");
  });

  it("tool path passes tasteSpec into the user message only", async () => {
    const { ctx, requests } = buildToolCtx([{ toolCalls: [finishToolCall] }]);
    const tasteSpec = "[taste·必须] 禁用油滑转折（禁用：然而、殊不知）";

    await new ReviserAgent().invoke(
      {
        mode: "polish",
        issues: [buildIssue("i1")],
        chapterText: DRAFT,
        chapterNumber: 7,
        chapterTitle: "第七章",
        tasteSpec,
      },
      ctx,
    );

    expect(requests[0]!.messages[0]!.content).not.toContain(tasteSpec);
    expect(requests[0]!.messages[1]!.content).toContain("## 用户口味规则（去AI味，改稿时必须遵守）");
    expect(requests[0]!.messages[1]!.content).toContain(tasteSpec);
  });
});
