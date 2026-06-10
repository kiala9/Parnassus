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

describe("locateContinuityPatchWindows", () => {
  it("locates current-chapter evidence quotes in paragraph windows", () => {
    const text = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");

    const windows = locateContinuityPatchWindows(text, [issue()]);

    expect(windows.unresolved).toEqual([]);
    expect(windows.windows).toEqual([
      { issueId: "ca-revise:cr-1:ci-1", startParagraph: 1, endParagraph: 1 },
    ]);
  });

  it("falls back to token hint entity anchors when production evidence has no chapter quote", () => {
    const text = [
      "第一段。",
      "林秋摸到青铜虎符，掌心发凉。",
      "第三段。",
      "第四段。",
    ].join("\n\n");
    const productionIssue = issue({
      id: "ca-revise:cr-prod:issue-world-rule-violation-tiger-tally",
      continuityPatchContext: {
        ...issue().continuityPatchContext!,
        sourceIssueId: "issue-world-rule-violation-tiger-tally",
        bridgeIssueId: "ca-revise:cr-prod:issue-world-rule-violation-tiger-tally",
        kind: "world_rule_violation",
        evidence: [
          { chapter: 20, source: "summary", quote: "林秋还未取得虎符" },
          { chapter: 21, source: "truth", quote: "青铜虎符仍在库房" },
          { chapter: 1, source: "book_rules", quote: "虎符不得凭空出现" },
        ],
        tokenHints: ["章至", "至第", "青铜虎符"],
      },
    });

    const located = locateContinuityPatchWindows(text, [productionIssue]);

    expect(located.unresolved).toEqual([]);
    expect(located.windows).toEqual([
      {
        issueId: "ca-revise:cr-prod:issue-world-rule-violation-tiger-tally",
        startParagraph: 1,
        endParagraph: 1,
      },
    ]);
  });

  it("falls back to the opening paragraphs for missing_transition without entity hits", () => {
    const text = [
      "第一段。",
      "第二段。",
      "第三段。",
      "第四段。",
      "第五段。",
    ].join("\n\n");
    const transitionIssue = issue({
      continuityPatchContext: {
        ...issue().continuityPatchContext!,
        kind: "missing_transition",
        evidence: [
          { chapter: 20, source: "summary", quote: "上一章仍在旧地点" },
          { chapter: 21, source: "truth", quote: "位置变化缺少过渡" },
        ],
        tokenHints: ["不存在实体"],
      },
    });

    const located = locateContinuityPatchWindows(text, [transitionIssue]);

    expect(located.unresolved).toEqual([]);
    expect(located.windows).toEqual([
      { issueId: "ca-revise:cr-1:ci-1", startParagraph: 0, endParagraph: 2 },
    ]);
  });

  it("fails closed when no current-chapter anchor is found", () => {
    const productionIssue = issue({
      continuityPatchContext: {
        ...issue().continuityPatchContext!,
        kind: "world_rule_violation",
        evidence: [
          { chapter: 20, source: "summary", quote: "上一章账本" },
          { chapter: 21, source: "truth", quote: "事实账本" },
          { chapter: 1, source: "book_rules", quote: "书规" },
        ],
        tokenHints: ["不存在实体"],
      },
    });
    const windows = locateContinuityPatchWindows("第一段。\n\n第二段。", [productionIssue]);

    expect(windows.unresolved).toEqual([
      expect.objectContaining({
        issueId: "ca-revise:cr-1:ci-1",
        reason: "missing_current_chapter_anchor",
      }),
    ]);
  });
});

describe("evaluateContinuityPatchGuard", () => {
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

  it("passes when a bridge paragraph is inserted inside the anchored patch window", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。", "第四段。"].join("\n\n");
    const after = [
      "第一段。",
      "林秋从桥头绕到灶膛后，伏低身形。",
      "她已蹲在灶膛后，屏住气。",
      "第三段。",
      "第四段。",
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

  it("does not credit a neighboring issue when only an adjacent merged window changed", () => {
    const issueA = issue({
      id: "ca-revise:cr-1:ci-a",
      continuityPatchContext: {
        ...issue().continuityPatchContext!,
        sourceIssueId: "ci-a",
        bridgeIssueId: "ca-revise:cr-1:ci-a",
        evidence: [{ chapter: 22, source: "chapter", quote: "她已蹲在灶膛后" }],
        tokenHints: ["林秋", "桥头", "灶膛"],
      },
    });
    const issueB = issue({
      id: "ca-revise:cr-1:ci-b",
      continuityPatchContext: {
        ...issue().continuityPatchContext!,
        sourceIssueId: "ci-b",
        bridgeIssueId: "ca-revise:cr-1:ci-b",
        title: "铜铃状态缺交代",
        description: "铜铃仍在门口，不能被前一段改动误算。",
        evidence: [{ chapter: 22, source: "chapter", quote: "铜铃还挂在门口" }],
        relatedFactIds: ["fact-bell"],
        recalledFactExcerpts: [{ id: "fact-bell", chapter: 21, text: "铜铃还挂在门口" }],
        tokenHints: ["铜铃"],
      },
    });
    const before = [
      "第一段。",
      "她已蹲在灶膛后，屏住气。",
      "铜铃还挂在门口，没有人碰它。",
      "第四段。",
    ].join("\n\n");
    const after = [
      "第一段。",
      "林秋从桥头绕到灶膛后，确认她已蹲在灶膛后，怀里铜铃轻响。",
      "铜铃还挂在门口，没有人碰它。",
      "第四段。",
    ].join("\n\n");
    const located = locateContinuityPatchWindows(before, [issueA, issueB]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issueA, issueB],
      located,
    });

    expect(result.status).toBe("unresolved");
    expect(result.passedIssueIds).toEqual([]);
    expect(result.unresolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          issueId: "ca-revise:cr-1:ci-b",
          reason: "target_not_touched",
        }),
      ]),
    );
  });

  it("fails when an inserted bridge paragraph has no context token of its own", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。", "第四段。"].join("\n\n");
    const after = [
      "第一段。",
      "风声忽地低下来。",
      "她已蹲在灶膛后，屏住气。",
      "第三段。",
      "第四段。",
    ].join("\n\n");
    const located = locateContinuityPatchWindows(before, [issue()]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issue()],
      located,
    });

    expect(result.status).toBe("unresolved");
    expect(result.unresolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "token_hint_missing",
        }),
      ]),
    );
  });

  it("fails when the target window is untouched", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const after = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const located = locateContinuityPatchWindows(before, [issue()]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issue()],
      located,
    });

    expect(result.status).toBe("unresolved");
    expect(result.unresolved[0]?.reason).toBe("target_not_touched");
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

  it("fails on leaked notes or forbidden prose markers", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。"].join("\n\n");
    const after = ["第一段。", "林秋从桥头到灶膛。", "=== NOTES ===", "修好了"].join("\n\n");
    const located = locateContinuityPatchWindows(before, [issue()]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issue()],
      located,
    });

    expect(result.status).toBe("unresolved");
    expect(result.unresolved.some((entry) => entry.reason === "structural_tripwire")).toBe(true);
  });

  it("ignores forbidden style patterns that already existed outside the patch window", () => {
    const before = [
      "他低声道——别怕，不是我，是她。",
      "她已蹲在灶膛后，屏住气。",
      "第三段。",
    ].join("\n\n");
    const after = [
      "他低声道——别怕，不是我，是她。",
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
  });

  it("fails when a newly changed paragraph introduces forbidden dash style", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const after = [
      "第一段。",
      "林秋——从桥头绕到灶膛后，屏住气。",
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
    expect(result.unresolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "structural_tripwire",
          detail: expect.stringContaining("触发结构闸"),
        }),
      ]),
    );
  });

  it("fails when a newly changed paragraph introduces forbidden contrast style", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const after = [
      "第一段。",
      "林秋不是从桥头走来，而是忽然出现在灶膛后。",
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
    expect(result.unresolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "structural_tripwire",
          detail: expect.stringContaining("触发结构闸"),
        }),
      ]),
    );
  });

  it("fails when paragraph count drops below the conservative lower bound", () => {
    const before = [
      "第一段。",
      "第二段。",
      "她仍在桥头。",
      "她已蹲在灶膛后，屏住气。",
      "灶膛后有灰。",
      "第六段。",
      "第七段。",
      "第八段。",
      "第九段。",
      "第十段。",
    ].join("\n\n");
    const after = [
      "第一段。",
      "第二段。",
      "林秋从桥头绕到灶膛后，屏住气。",
      "第六段。",
      "第七段。",
      "第八段。",
      "第九段。",
      "第十段。",
    ].join("\n\n");

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issue()],
      located: {
        windows: [{ issueId: "ca-revise:cr-1:ci-1", startParagraph: 2, endParagraph: 4 }],
        unresolved: [],
      },
    });

    expect(result.status).toBe("unresolved");
    expect(result.unresolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "structural_tripwire",
          detail: expect.stringContaining("段落数"),
        }),
      ]),
    );
  });

  it("fails when paragraph count grows above the conservative upper bound", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const after = [
      "第一段。",
      "林秋从桥头绕到灶膛后。",
      "她伏低身形。",
      "她在灶膛后屏住气。",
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
    expect(result.unresolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "structural_tripwire",
          detail: expect.stringContaining("段落数"),
        }),
      ]),
    );
  });

  it("treats malformed continuityPatchContext as missing frozen context", () => {
    const malformed = issue({
      continuityPatchContext: {
        reviewId: "cr-1",
        sourceIssueId: "ci-1",
      } as unknown as AuditIssue["continuityPatchContext"],
    });

    const located = locateContinuityPatchWindows("第一段。\n\n第二段。", [malformed]);

    expect(located.unresolved).toEqual([
      expect.objectContaining({
        issueId: "ca-revise:cr-1:ci-1",
        reason: "missing_frozen_context",
      }),
    ]);
  });

  it("passes when one issue has two distant anchors and the patch lands on the second anchor", () => {
    const multiAnchor = issue({
      continuityPatchContext: {
        ...issue().continuityPatchContext!,
        evidence: [
          { chapter: 22, source: "chapter", quote: "她仍在桥头" },
          { chapter: 22, source: "chapter", quote: "她已蹲在灶膛后" },
        ],
      },
    });
    const before = [
      "开场。",
      "她仍在桥头，听见雨声。",
      "中段。",
      "雨势压低屋檐。",
      "她已蹲在灶膛后，屏住气。",
      "收束。",
    ].join("\n\n");
    const after = [
      "开场。",
      "她仍在桥头，听见雨声。",
      "中段。",
      "雨势压低屋檐。",
      "林秋从桥头绕到灶膛后，确认她已蹲在灶膛后，屏住气。",
      "收束。",
    ].join("\n\n");
    const located = locateContinuityPatchWindows(before, [multiAnchor]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [multiAnchor],
      located,
    });

    expect(located.windows).toEqual([
      { issueId: "ca-revise:cr-1:ci-1", startParagraph: 1, endParagraph: 1 },
      { issueId: "ca-revise:cr-1:ci-1", startParagraph: 4, endParagraph: 4 },
    ]);
    expect(result.status).toBe("passed");
  });

  it("fails when the anchor evidence quote is removed on the first attempt", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const after = ["第一段。", "林秋从桥头绕到灶膛边，压低呼吸。", "第三段。"].join("\n\n");
    const located = locateContinuityPatchWindows(before, [issue()]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issue()],
      located,
    });

    expect(result.status).toBe("unresolved");
    expect(result.unresolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "structural_tripwire",
          detail: expect.stringContaining("锚点段被整段替换"),
        }),
      ]),
    );
  });

  it("allows anchor replacement when retry explicitly permits it", () => {
    const before = ["第一段。", "她已蹲在灶膛后，屏住气。", "第三段。"].join("\n\n");
    const after = ["第一段。", "林秋从桥头绕到灶膛边，压低呼吸。", "第三段。"].join("\n\n");
    const located = locateContinuityPatchWindows(before, [issue()]);

    const result = evaluateContinuityPatchGuard({
      beforeText: before,
      afterText: after,
      issues: [issue()],
      located,
      allowAnchorReplacement: true,
    });

    expect(result.status).toBe("passed");
  });
});
