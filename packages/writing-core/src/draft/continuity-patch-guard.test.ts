import { describe, expect, it } from "vitest";
import type { AuditIssue } from "@muses/writing-contracts";
import {
  evaluateContinuityPatchGuard,
  locateContinuityPatchWindows,
} from "./continuity-patch-guard.js";

function issue(overrides: Partial<AuditIssue> = {}): AuditIssue {
  return {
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
      description: "林秋从桥头到灶膛后的移动缺过渡。",
      suggestedAction: "补写桥头到灶膛后的行动桥段。",
      evidence: [{ chapter: 22, source: "chapter", quote: "她已蹲在灶膛后" }],
      relatedFactIds: ["fact-bridge"],
      relatedHookIds: [],
      recalledFactExcerpts: [{ id: "fact-bridge", chapter: 21, text: "林秋仍在桥头" }],
      tokenHints: ["林秋", "桥头", "灶膛"],
    },
    ...overrides,
  } as AuditIssue;
}

describe("core continuity patch guard", () => {
  it("locates current-chapter evidence quotes in paragraph windows", () => {
    const text = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");

    const located = locateContinuityPatchWindows(text, [issue()]);

    expect(located.unresolved).toEqual([]);
    expect(located.windows).toEqual([
      { issueId: "ca-revise:cr-1:ci-1", startParagraph: 1, endParagraph: 1 },
    ]);
  });

  it("passes when the patch touches the target window and mentions context tokens", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const after = [
      "第一段。",
      "林秋从桥头绕到灶膛后，确认她已蹲在灶膛后，屏住气。",
      "第三段。",
    ].join("\n\n");
    const located = locateContinuityPatchWindows(before, [issue()]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issue()],
      located,
    });

    expect(result.status).toBe("passed");
    expect(result.passedIssueIds).toEqual(["ca-revise:cr-1:ci-1"]);
  });

  it("fails when text outside the patch window changes", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const after = [
      "第一段被乱改。",
      "林秋从桥头绕到灶膛后，蹲下屏住气。",
      "第三段。",
    ].join("\n\n");
    const located = locateContinuityPatchWindows(before, [issue()]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issue()],
      located,
    });

    expect(result.status).toBe("unresolved");
    expect(result.unresolved.some((entry) => entry.reason === "out_of_window_change")).toBe(true);
  });
});
