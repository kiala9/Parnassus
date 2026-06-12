import { describe, it, expect } from "vitest";
import { AgentNameSchema } from "./agent.js";
import { FeedDogMemoSchema } from "./watchdog.js";
import {
  AUDIT_MODULE_TO_CATEGORY,
  AuditIssueSchema,
  AuditReportSchema,
  AuditModuleSchema,
  AuditScopeSchema,
  AuditVerificationLevelSchema,
  IssueMajorCategorySchema,
  RepairLevelSchema,
} from "./audit.js";

describe("Audit Token Economy v1: verification scope", () => {
  it("AuditVerificationLevelSchema parses the three levels", () => {
    expect(AuditVerificationLevelSchema.parse("targeted")).toBe("targeted");
    expect(AuditVerificationLevelSchema.parse("full_regression_scan")).toBe("full_regression_scan");
    expect(AuditVerificationLevelSchema.parse("full_audit")).toBe("full_audit");
    expect(() => AuditVerificationLevelSchema.parse("nope")).toThrow();
  });

  it("AuditScopeSchema parses level + module subset", () => {
    const scope = AuditScopeSchema.parse({
      level: "full_regression_scan",
      modules: ["continuity"],
    });
    expect(scope.modules).toEqual(["continuity"]);
    expect(AuditScopeSchema.parse({ level: "targeted", modules: [] }).modules).toEqual([]);
    expect(() => AuditScopeSchema.parse({ level: "nope", modules: [] })).toThrow();
    expect(() => AuditScopeSchema.parse({ level: "targeted", modules: ["not-a-module"] })).toThrow();
  });
});

describe("AuditIssue.anchor", () => {
  it("parses an issue WITHOUT anchor (back-compat)", () => {
    const issue = AuditIssueSchema.parse({
      id: "i1",
      severity: "warn",
      dimension: "Pacing",
      description: "slow open",
    });
    expect(issue.anchor).toBeUndefined();
  });

  it("parses an issue WITH a full anchor", () => {
    const issue = AuditIssueSchema.parse({
      id: "i2",
      severity: "block",
      dimension: "OOC",
      description: "voice off",
      anchor: { line: 4, charStart: 10, charEnd: 22, matchQuality: "exact" },
    });
    expect(issue.anchor).toEqual({
      line: 4,
      charStart: 10,
      charEnd: 22,
      matchQuality: "exact",
    });
  });

  it("accepts anchor with only matchQuality (none case)", () => {
    const issue = AuditIssueSchema.parse({
      id: "i3",
      severity: "info",
      dimension: "X",
      description: "y",
      anchor: { matchQuality: "none" },
    });
    expect(issue.anchor?.matchQuality).toBe("none");
  });
});

describe("ReviseIssueRouting types", () => {
  it("accepts RepairLevel values", () => {
    expect(RepairLevelSchema.parse("textual_patch")).toBe("textual_patch");
    expect(RepairLevelSchema.parse("continuity_patch")).toBe("continuity_patch");
    expect(RepairLevelSchema.parse("replan_required")).toBe("replan_required");
  });

  it("rejects unknown RepairLevel", () => {
    expect(RepairLevelSchema.safeParse("auto_fix").success).toBe(false);
  });

  it("IssueMajorCategory accepts all 6 categories", () => {
    const categories = [
      "prose_surface",
      "continuity",
      "structural",
      "memo_compliance",
      "fair_play",
      "word_count_or_format",
    ];
    for (const c of categories) {
      expect(IssueMajorCategorySchema.parse(c)).toBe(c);
    }
  });

  it("AuditIssue accepts optional routing fields", () => {
    const withRouting = AuditIssueSchema.parse({
      id: "r1",
      severity: "warn",
      dimension: "Continuity",
      description: "character age mismatch",
      repairLevel: "continuity_patch",
      majorCategory: "continuity",
      replanTrigger: "plan_fact_conflict",
      spanHash: "span-abc",
      userAdded: false,
    });
    expect(withRouting.repairLevel).toBe("continuity_patch");
    expect(withRouting.majorCategory).toBe("continuity");
    expect(withRouting.replanTrigger).toBe("plan_fact_conflict");
    expect(withRouting.spanHash).toBe("span-abc");
    expect(withRouting.userAdded).toBe(false);
  });

  it("AuditIssue still parses without routing fields (back-compat)", () => {
    const plain = AuditIssueSchema.parse({
      id: "r2",
      severity: "info",
      dimension: "Pacing",
      description: "slow scene",
    });
    expect(plain.repairLevel).toBeUndefined();
    expect(plain.majorCategory).toBeUndefined();
    expect(plain.replanTrigger).toBeUndefined();
    expect(plain.spanHash).toBeUndefined();
    expect(plain.userAdded).toBeUndefined();
  });

  it("userAdded true marks a freeform user issue", () => {
    const userIssue = AuditIssueSchema.parse({
      id: "r3",
      severity: "warn",
      dimension: "Custom",
      description: "user note",
      userAdded: true,
    });
    expect(userIssue.userAdded).toBe(true);
  });
});

describe("AuditIssue.continuityPatchContext", () => {
  it("accepts a structured continuityPatchContext on an AuditIssue", () => {
    const parsed = AuditIssueSchema.parse({
      id: "ca-revise:cr-1:ci-1",
      severity: "warn",
      dimension: "连续性",
      description: "缺桥段",
      repairLevel: "continuity_patch",
      majorCategory: "continuity",
      continuityPatchContext: {
        reviewId: "cr-1",
        sourceIssueId: "ci-1",
        bridgeIssueId: "ca-revise:cr-1:ci-1",
        kind: "missing_transition",
        title: "缺过渡",
        description: "从桥头到灶膛后的移动缺过渡。",
        suggestedAction: "补写桥头到灶膛后的行动桥段。",
        evidence: [
          { chapter: 21, source: "summary", quote: "林秋仍在桥头" },
          { chapter: 22, source: "chapter", quote: "她已蹲在灶膛后" },
        ],
        relatedFactIds: ["fact-bridge"],
        relatedHookIds: ["hook-tiger-token"],
        recalledFactExcerpts: [{ id: "fact-bridge", chapter: 21, text: "林秋仍在桥头" }],
        tokenHints: ["林秋", "桥头", "灶膛", "虎符"],
      },
    });

    expect(parsed.continuityPatchContext?.reviewId).toBe("cr-1");
    expect(parsed.continuityPatchContext?.evidence).toHaveLength(2);
    expect(parsed.continuityPatchContext?.tokenHints).toContain("灶膛");
  });

  it("rejects malformed structured continuityPatchContext", () => {
    const result = AuditIssueSchema.safeParse({
      id: "ca-revise:cr-1:ci-1",
      severity: "warn",
      dimension: "连续性",
      description: "缺桥段",
      repairLevel: "continuity_patch",
      continuityPatchContext: {
        reviewId: "cr-1",
        sourceIssueId: "ci-1",
        bridgeIssueId: "ca-revise:cr-1:ci-1",
        kind: "not_a_kind",
        title: "缺过渡",
        description: "bad",
        suggestedAction: "bad",
        evidence: [],
        relatedFactIds: [],
        relatedHookIds: [],
        recalledFactExcerpts: [],
        tokenHints: [],
      },
    });

    expect(result.success).toBe(false);
  });
});

describe("PM-6 fair-play audit contracts", () => {
  it("accepts fair-play as an audit module", () => {
    expect(AuditModuleSchema.parse("fair-play")).toBe("fair-play");
  });

  it("accepts auditor-fair-play as an agent name", () => {
    expect(AgentNameSchema.parse("auditor-fair-play")).toBe("auditor-fair-play");
  });
});

describe("Re-audit Strictness Fix: verifyFailures + synthesized + module map", () => {
  it("AuditIssueSchema accepts optional verifyFailures, rejects negatives", () => {
    expect(
      AuditIssueSchema.parse({
        id: "i1", severity: "warn", dimension: "d", description: "x", verifyFailures: 2,
      }).verifyFailures,
    ).toBe(2);
    expect(
      AuditIssueSchema.parse({ id: "i1", severity: "warn", dimension: "d", description: "x" })
        .verifyFailures,
    ).toBeUndefined();
    expect(() =>
      AuditIssueSchema.parse({
        id: "i1", severity: "warn", dimension: "d", description: "x", verifyFailures: -1,
      }),
    ).toThrow();
  });

  it("AuditReportSchema accepts optional synthesized flag (back-compat)", () => {
    const base = {
      reportId: "r1",
      generatedAt: "2026-06-12T00:00:00Z",
      chapter: 1,
      passed: true,
      issues: [],
      summary: "s",
      generatedBy: {
        agent: { name: "auditor", version: "0.1.0" },
        promptRef: { agent: "auditor", version: "0.1.0" },
        model: "m",
        provider: "p",
      },
    };
    expect(AuditReportSchema.parse(base).synthesized).toBeUndefined();
    expect(AuditReportSchema.parse({ ...base, synthesized: true }).synthesized).toBe(true);
  });

  it("AUDIT_MODULE_TO_CATEGORY covers all five modules, inverse of category mapping", () => {
    expect(AUDIT_MODULE_TO_CATEGORY["prose-surface"]).toBe("prose_surface");
    expect(AUDIT_MODULE_TO_CATEGORY["memo-compliance"]).toBe("memo_compliance");
    expect(AUDIT_MODULE_TO_CATEGORY.continuity).toBe("continuity");
    expect(AUDIT_MODULE_TO_CATEGORY.structural).toBe("structural");
    expect(AUDIT_MODULE_TO_CATEGORY["fair-play"]).toBe("fair_play");
  });
});

describe("Component 5 v4: FeedDogMemo + reconciler-watchdog agent name", () => {
  it("FeedDogMemoSchema parses a full memo and rejects empty spans/entities", () => {
    const memo = FeedDogMemoSchema.parse({
      memoId: "fdm-1",
      roundIndex: 2,
      kind: "modified",
      entities: ["林秋", "曹管事"],
      spans: [{ anchorText: "他把腰牌塞回了灰袍人手里", note: "腰牌归属反转" }],
      note: "物证持有人变更",
    });
    expect(memo.kind).toBe("modified");
    expect(memo.spans[0]?.anchorText).toContain("腰牌");
    expect(() =>
      FeedDogMemoSchema.parse({
        memoId: "fdm-2", roundIndex: 0, kind: "created", entities: [], spans: [{ anchorText: "x" }],
      }),
    ).toThrow();
    expect(() =>
      FeedDogMemoSchema.parse({
        memoId: "fdm-3", roundIndex: 0, kind: "created", entities: ["a"], spans: [],
      }),
    ).toThrow();
    expect(() =>
      FeedDogMemoSchema.parse({
        memoId: "fdm-4", roundIndex: -1, kind: "created", entities: ["a"], spans: [{ anchorText: "x" }],
      }),
    ).toThrow();
  });

  it("AgentNameSchema accepts reconciler-watchdog", () => {
    expect(AgentNameSchema.parse("reconciler-watchdog")).toBe("reconciler-watchdog");
  });
});
