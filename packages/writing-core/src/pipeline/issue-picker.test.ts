import { describe, it, expect } from "vitest";
import { defaultIssueSelection, addUserIssue, continuityIssueToAuditIssue } from "./issue-picker.js";
import type { AuditIssue, ContinuityAuditIssue } from "@muses/writing-contracts";

function makeIssue(overrides: Partial<AuditIssue>): AuditIssue {
  return {
    id: "ai-1",
    severity: "warn",
    dimension: "test dimension",
    description: "test description",
    ...overrides,
  } as AuditIssue;
}

describe("defaultIssueSelection", () => {
  it("selects block and warn by default, not info", () => {
    const issues = [
      makeIssue({ id: "a1", severity: "block" }),
      makeIssue({ id: "a2", severity: "warn" }),
      makeIssue({ id: "a3", severity: "info" }),
    ];
    const selected = defaultIssueSelection(issues);
    expect(selected).toHaveLength(2);
    expect(selected.every((i) => i.severity !== "info")).toBe(true);
  });

  it("returns empty array when no block/warn issues", () => {
    const issues = [makeIssue({ id: "a1", severity: "info" })];
    const selected = defaultIssueSelection(issues);
    expect(selected).toHaveLength(0);
  });

  it("includes all block and warn issues", () => {
    const issues = [
      makeIssue({ id: "a1", severity: "block" }),
      makeIssue({ id: "a2", severity: "block" }),
      makeIssue({ id: "a3", severity: "warn" }),
    ];
    const selected = defaultIssueSelection(issues);
    expect(selected).toHaveLength(3);
  });
});

describe("addUserIssue", () => {
  it("creates a user_added issue with userAdded flag", () => {
    const issue = addUserIssue("Something looks off", "prose_surface");
    expect(issue.userAdded).toBe(true);
    expect(issue.dimension).toBe("Something looks off");
    expect(issue.majorCategory).toBe("prose_surface");
  });

  it("creates issue without majorCategory when not provided", () => {
    const issue = addUserIssue("Fix this");
    expect(issue.userAdded).toBe(true);
    expect(issue.majorCategory).toBeUndefined();
  });

  it("generates unique ids", () => {
    const a = addUserIssue("A");
    const b = addUserIssue("B");
    expect(a.id).not.toBe(b.id);
  });
});

/** Canonical CA issue used across continuity patch bridge / guard tests. */
const CANONICAL_BRIDGE_ISSUE: ContinuityAuditIssue = {
  id: "ci-22",
  severity: "warn",
  kind: "missing_transition",
  title: "缺过渡桥段",
  description: "林秋从桥头到灶膛后的移动缺少上页过渡。",
  evidence: [
    { chapter: 21, source: "summary", quote: "林秋仍在桥头" },
    { chapter: 22, source: "chapter", quote: "她已蹲在灶膛后" },
  ],
  suggestedAction: "补写桥头到灶膛后的行动桥段。",
  relatedFactIds: ["fact-bridge"],
  relatedHookIds: ["hook-token"],
};

const CANONICAL_TOKEN_HINTS = [
  "缺过渡桥段",
  "林秋",
  "桥头",
  "灶膛",
  "移动缺少上页过渡",
  "补写",
  "行动桥段",
] as const;

const SLIDING_WINDOW_NOISE = [
  "秋从桥",
  "膛后的",
  "林秋从",
  "从桥头",
  "头到灶",
  "到灶膛",
  "缺过渡",
  "过渡桥",
  "渡桥段",
  "林秋仍",
  "仍在桥",
  "她已蹲",
  "蹲在灶",
] as const;

describe("continuityIssueToAuditIssue", () => {
  it("builds a deterministic continuity_patch user issue from a CA issue", () => {
    const bridged = continuityIssueToAuditIssue("cr-21-22", CANONICAL_BRIDGE_ISSUE);

    expect(bridged).toMatchObject({
      id: "ca-revise:cr-21-22:ci-22",
      severity: "warn",
      dimension: "连续性",
      module: "continuity",
      majorCategory: "continuity",
      repairLevel: "continuity_patch",
      userAdded: true,
      description: "缺过渡桥段\n林秋从桥头到灶膛后的移动缺少上页过渡。",
      suggestion: "补写桥头到灶膛后的行动桥段。",
      evidence: "summary 第 21 章: 林秋仍在桥头\nchapter 第 22 章: 她已蹲在灶膛后",
    });
    expect(bridged.continuityPatchContext).toMatchObject({
      reviewId: "cr-21-22",
      sourceIssueId: "ci-22",
      bridgeIssueId: "ca-revise:cr-21-22:ci-22",
      kind: "missing_transition",
      title: "缺过渡桥段",
      description: "林秋从桥头到灶膛后的移动缺少上页过渡。",
      suggestedAction: "补写桥头到灶膛后的行动桥段。",
      evidence: [
        { chapter: 21, source: "summary", quote: "林秋仍在桥头" },
        { chapter: 22, source: "chapter", quote: "她已蹲在灶膛后" },
      ],
      relatedFactIds: ["fact-bridge"],
      relatedHookIds: ["hook-token"],
      recalledFactExcerpts: [],
    });
    expect(bridged.continuityPatchContext?.tokenHints).toEqual([...CANONICAL_TOKEN_HINTS]);
    for (const noise of SLIDING_WINDOW_NOISE) {
      expect(bridged.continuityPatchContext?.tokenHints).not.toContain(noise);
    }
  });

  it("includes recalled fact excerpts in continuity patch context when provided", () => {
    const issue: ContinuityAuditIssue = {
      id: "ci-22",
      severity: "warn",
      kind: "missing_transition",
      title: "缺过渡桥段",
      description: "林秋从桥头到灶膛后的移动缺少上页过渡。",
      evidence: [{ chapter: 22, source: "chapter", quote: "她已蹲在灶膛后" }],
      suggestedAction: "补写桥头到灶膛后的行动桥段。",
      relatedFactIds: ["fact-bridge"],
    };

    const bridged = continuityIssueToAuditIssue("cr-21-22", issue, {
      recalledFactExcerpts: [{ id: "fact-bridge", chapter: 21, text: "林秋仍在桥头" }],
    });

    expect(bridged.continuityPatchContext?.recalledFactExcerpts).toEqual([
      { id: "fact-bridge", chapter: 21, text: "林秋仍在桥头" },
    ]);
    expect(bridged.continuityPatchContext?.tokenHints).toEqual([...CANONICAL_TOKEN_HINTS]);
    for (const noise of SLIDING_WINDOW_NOISE) {
      expect(bridged.continuityPatchContext?.tokenHints).not.toContain(noise);
    }
  });

  it("emits entity tokens that continuity patch guard can match in revised prose", () => {
    const bridged = continuityIssueToAuditIssue("cr-21-22", CANONICAL_BRIDGE_ISSUE);
    const hints = bridged.continuityPatchContext!.tokenHints;
    const successfulPatch = "林秋从桥头绕到灶膛后，蹲下屏住气。";
    expect(hints.some((hint) => successfulPatch.includes(hint))).toBe(true);
  });

  it("keeps location entity tokens from evidence when quotes use pronouns only", () => {
    const issue: ContinuityAuditIssue = {
      id: "ci-pronoun",
      severity: "warn",
      kind: "missing_transition",
      title: "缺过渡桥段",
      description: "她与场景衔接不连贯。",
      evidence: [{ chapter: 22, source: "chapter", quote: "她已蹲在灶膛后" }],
      suggestedAction: "补写行动桥段。",
    };

    const hints = continuityIssueToAuditIssue("cr-1", issue).continuityPatchContext!.tokenHints;

    // Pronouns (她) are <2 chars and are dropped; guard must match on location
    // entities extracted from the evidence quote / action instead.
    expect(hints).toEqual(["缺过渡桥段", "场景衔接不连贯", "补写", "行动桥段", "灶膛"]);
    expect(hints).not.toContain("她");
    const pronounOnlyPatch = "她蹲了下去，没有点名地点。";
    expect(hints.some((hint) => pronounOnlyPatch.includes(hint))).toBe(false);
    const locationPatch = "她已蹲在灶膛后，屏住气。";
    expect(hints.some((hint) => locationPatch.includes(hint))).toBe(true);
  });

  it("omits evidence when the CA issue has no evidence entries", () => {
    const issue: ContinuityAuditIssue = {
      id: "ci-no-evidence",
      severity: "block",
      kind: "entity_state_conflict",
      title: "状态冲突",
      description: "角色状态互相矛盾。",
      evidence: [],
      suggestedAction: "统一角色状态。",
    };

    const bridged = continuityIssueToAuditIssue("cr-1", issue);

    expect(bridged.evidence).toBeUndefined();
  });
});
