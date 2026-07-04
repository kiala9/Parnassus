/**
 * ContinuityAuditorAgent unit tests (p7-2-ad Ship 2).
 *
 * The agent is fail-closed: it returns a validated ContinuityAuditReview or
 * throws a ContinuityAuditError carrying the failureClass. Scripted provider
 * only — no real LLM. status is DERIVED from issues, not trusted from the model.
 */

import { describe, expect, it } from "vitest";
import type { AgentContext } from "@muses/writing-core";
import { EventBus } from "@muses/writing-core";
import { type RouteSpec } from "@muses/writing-contracts";
import {
  ContinuityAuditorAgent,
  ContinuityAuditError,
  type ContinuityAuditorInput,
} from "./continuity-auditor.js";
import { ScriptedRuntime } from "./test-runtime.js";

/** A distinctive substring of auditor-consistency.md, used to route the mock. */
const MARKER = "连续性审计门";

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock-provider",
    model: "mock-model",
    temperature: 0.2,
    matched: true,
  };
  const ctx: AgentContext = {
    runtime: provider.runtime,
    bus,
    bookId: "book-test",
    chapter: 52,
    stage: "auditing",
    route,
  };
  return { ctx, provider };
}

function buildInput(over: Partial<ContinuityAuditorInput> = {}): ContinuityAuditorInput {
  return {
    chapterRange: { from: 41, to: 50 },
    summaries: [{ chapter: 50, text: "主角仍在边关。" }],
    truthExcerpt: "角色：主角[location=边关]",
    recalledFacts: [{ chapter: 12, text: "主角曾立誓不入皇城。" }],
    bookRules: "本书无金手指；时间线单向。",
    priorUnresolvedIssues: [],
    ...over,
  };
}

function canned(opts: { issues?: unknown[]; summary?: string; status?: string }): string {
  return JSON.stringify({
    status: opts.status ?? "passed",
    issues: opts.issues ?? [],
    summary: opts.summary ?? "",
  });
}

const blockIssue = {
  id: "ci-1",
  severity: "block",
  kind: "missing_transition",
  title: "无过渡地点跳变",
  description: "第 51 章主角在皇城，与边关无转场。",
  evidence: [{ chapter: 51, quote: "他立于皇城", source: "chapter" }],
  suggestedAction: "补转场。",
};

describe("ContinuityAuditorAgent", () => {
  it("renders the chapter range in the user message and has no preflight section", async () => {
    const { ctx, provider } = buildHarness();
    let seenUser = "";
    provider.whenAgent(MARKER, (req) => {
      seenUser = req.messages.find((m) => m.role === "user")?.content ?? "";
      return canned({ summary: "无连续性问题。" });
    });
    await new ContinuityAuditorAgent().invoke(buildInput(), ctx);
    expect(seenUser).toContain("41");
    expect(seenUser).toContain("50");
    // preflight section must NOT appear in the prompt (P7-3 spec §3-4)
    expect(seenUser).not.toMatch(/预检信号/);
  });

  it("renders a consolidated summary as a chapter range with a volume-merge note", async () => {
    const { ctx, provider } = buildHarness();
    let seenUser = "";
    provider.whenAgent(MARKER, (req) => {
      seenUser = req.messages.find((m) => m.role === "user")?.content ?? "";
      return canned({ summary: "无连续性问题。" });
    });
    await new ContinuityAuditorAgent().invoke(
      buildInput({
        summaries: [
          { chapter: 30, text: "第21-30章合并摘要", kind: "consolidated", coversRange: { start: 21, end: 30 } },
        ],
      }),
      ctx,
    );
    // range label, NOT a single-chapter label — this is the false-drift fix
    expect(seenUser).toContain("- 第 21-30 章（卷合并摘要）：第21-30章合并摘要");
    expect(seenUser).not.toContain("- 第 30 章：第21-30章合并摘要");
    // guidance: a volume summary spans a range, must not drive single-chapter drift
    expect(seenUser).toContain("不得据其判定单章时间线漂移");
  });

  it("renders a plain chapter summary as 第 N 章 with no volume-merge note", async () => {
    const { ctx, provider } = buildHarness();
    let seenUser = "";
    provider.whenAgent(MARKER, (req) => {
      seenUser = req.messages.find((m) => m.role === "user")?.content ?? "";
      return canned({ summary: "无连续性问题。" });
    });
    await new ContinuityAuditorAgent().invoke(
      buildInput({ summaries: [{ chapter: 50, text: "主角仍在边关。" }] }),
      ctx,
    );
    expect(seenUser).toContain("- 第 50 章：主角仍在边关。");
    expect(seenUser).not.toContain("卷合并摘要");
  });

  it("returns a passed review (empty issues + summary) with stamped metadata", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(MARKER, canned({ summary: "无连续性问题。" }));
    const review = await new ContinuityAuditorAgent().invoke(buildInput(), ctx);
    expect(review.status).toBe("passed");
    expect(review.issues).toEqual([]);
    expect(review.chapterRange).toEqual({ from: 41, to: 50 });
    expect(review.reviewId).toMatch(/^car/);
    expect(review.modelTrace.provider).toBe("mock-provider");
    expect(review.modelTrace.model).toBe("mock-model");
    expect(review.modelTrace.promptVersion).toBe("0.1.0");
    expect(review.acceptances).toEqual([]);
  });

  it("derives status=blocked from a block issue (ignores model's status label)", async () => {
    const { ctx, provider } = buildHarness();
    // model lies: says passed, but emits a block issue
    provider.whenAgent(MARKER, canned({ status: "passed", issues: [blockIssue], summary: "见问题" }));
    const review = await new ContinuityAuditorAgent().invoke(buildInput(), ctx);
    expect(review.status).toBe("blocked");
    expect(review.issues).toHaveLength(1);
    expect(review.issues[0]!.severity).toBe("block");
  });

  it("derives status=blocked from a warn-only issue list", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(MARKER, canned({ issues: [{ ...blockIssue, id: "ci-2", severity: "warn" }], summary: "见问题" }));
    const review = await new ContinuityAuditorAgent().invoke(buildInput(), ctx);
    expect(review.status).toBe("blocked");
  });

  it("drops evidence rows with null chapter while keeping the issue", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      MARKER,
      canned({
        issues: [
          {
            ...blockIssue,
            evidence: [
              { chapter: 51, quote: "他立于皇城", source: "chapter" },
              { chapter: null, quote: "边关仍在身后", source: "summary" },
            ],
          },
        ],
        summary: "见问题",
      }),
    );

    const review = await new ContinuityAuditorAgent().invoke(buildInput(), ctx);

    expect(review.status).toBe("blocked");
    expect(review.issues[0]!.evidence).toEqual([{
      chapter: 51,
      quote: "他立于皇城",
      source: "chapter",
    }]);
  });

  it("keeps an issue whose only evidence row has null chapter", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      MARKER,
      canned({
        issues: [
          {
            ...blockIssue,
            evidence: [
              { chapter: null, quote: "边关仍在身后", source: "summary" },
            ],
          },
        ],
        summary: "见问题",
      }),
    );

    const review = await new ContinuityAuditorAgent().invoke(buildInput(), ctx);

    expect(review.status).toBe("blocked");
    expect(review.issues[0]).toMatchObject({
      id: "ci-1",
      evidence: [],
    });
  });

  it("keeps strict fail-closed behavior for malformed required issue fields", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      MARKER,
      canned({
        issues: [{
          ...blockIssue,
          severity: null,
          evidence: [{ chapter: null, quote: "边关仍在身后", source: "summary" }],
        }],
        summary: "见问题",
      }),
    );

    await expect(new ContinuityAuditorAgent().invoke(buildInput(), ctx)).rejects.toMatchObject({
      name: "ContinuityAuditError",
      failureClass: "parse_error",
    });
  });

  it("coerces numeric-string evidence chapter before validation", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(
      MARKER,
      canned({
        issues: [
          {
            ...blockIssue,
            evidence: [
              { chapter: "49", quote: "边关仍在身后", source: "summary" },
            ],
          },
        ],
        summary: "见问题",
      }),
    );

    const review = await new ContinuityAuditorAgent().invoke(buildInput(), ctx);

    expect(review.issues[0]!.evidence[0]).toMatchObject({
      chapter: 49,
      quote: "边关仍在身后",
      source: "summary",
    });
  });

  it("fails closed on invalid JSON (ContinuityAuditError invalid_json)", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(MARKER, "这不是 JSON，模型彻底跑偏了。");
    await expect(new ContinuityAuditorAgent().invoke(buildInput(), ctx)).rejects.toMatchObject({
      name: "ContinuityAuditError",
      failureClass: "invalid_json",
    });
  });

  it("fails closed on a schema-violating issue (parse_error)", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(MARKER, JSON.stringify({ status: "blocked", issues: [{ id: "x" }], summary: "s" }));
    await expect(new ContinuityAuditorAgent().invoke(buildInput(), ctx)).rejects.toMatchObject({
      name: "ContinuityAuditError",
      failureClass: "parse_error",
    });
  });

  it("fails closed on an empty/non-actionable review (empty_review)", async () => {
    const { ctx, provider } = buildHarness();
    provider.whenAgent(MARKER, "{}");
    await expect(new ContinuityAuditorAgent().invoke(buildInput(), ctx)).rejects.toMatchObject({
      name: "ContinuityAuditError",
      failureClass: "empty_review",
    });
  });

  it("the new continuity auditor does not auto-retry (maxSelfRepairs 0)", () => {
    // guard the fail-closed contract at the type level
    const agent = new ContinuityAuditorAgent() as unknown as { maxSelfRepairs: number };
    expect(agent.maxSelfRepairs).toBe(0);
  });
});
