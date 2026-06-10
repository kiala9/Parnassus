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

describe("continuityIssueToAuditIssue", () => {
  it("builds a deterministic continuity_patch user issue from a CA issue", () => {
    const issue: ContinuityAuditIssue = {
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

    const bridged = continuityIssueToAuditIssue("cr-21-22", issue);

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
    expect(bridged.continuityPatchContext?.tokenHints).toEqual(
      expect.arrayContaining(["林秋", "桥头", "灶膛", "行动桥段"]),
    );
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
    expect(bridged.continuityPatchContext?.tokenHints).toEqual(
      expect.arrayContaining(["林秋", "桥头", "灶膛"]),
    );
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
