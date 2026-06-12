import { describe, it, expect } from "vitest";
import {
  computeReplacementRatio,
  determineVerificationLevel,
  mergeScopedReaudit,
  resolveAuditScope,
  synthesizeTargetedAudit,
  targetedVerification,
  type VerificationLevel,
} from "./revise-verification.js";
import type { AuditIssue } from "@muses/writing-contracts";

function makeIssue(overrides: Partial<AuditIssue>): AuditIssue {
  return {
    id: "ai-1",
    module: "style",
    severity: "warn",
    dimension: "prose",
    description: "test",
    ...overrides,
  } as AuditIssue;
}

describe("determineVerificationLevel", () => {
  it("returns targeted for single major category", () => {
    const result = determineVerificationLevel({
      selectedIssues: [
        makeIssue({ majorCategory: "prose_surface" }),
        makeIssue({ majorCategory: "prose_surface" }),
      ],
    });
    expect(result).toBe("targeted");
  });

  it("upgrades to full_regression_scan for >= 2 major categories", () => {
    const result = determineVerificationLevel({
      selectedIssues: [
        makeIssue({ majorCategory: "prose_surface" }),
        makeIssue({ majorCategory: "continuity" }),
      ],
    });
    expect(result).toBe("full_regression_scan");
  });

  it("returns targeted when no majorCategory is set", () => {
    const result = determineVerificationLevel({
      selectedIssues: [makeIssue({}), makeIssue({})],
    });
    expect(result).toBe("targeted");
  });

  it("upgrades to full_audit for replan_required", () => {
    const result = determineVerificationLevel({
      selectedIssues: [makeIssue({ repairLevel: "replan_required" })],
      hasBroaderRewrite: false,
    });
    expect(result).toBe("full_audit");
  });

  it("upgrades to full_audit for broader rewrite", () => {
    const result = determineVerificationLevel({
      selectedIssues: [makeIssue({})],
      hasBroaderRewrite: true,
    });
    expect(result).toBe("full_audit");
  });

  it("upgrades acknowledged large deletions to full_regression_scan", () => {
    const result = determineVerificationLevel({
      selectedIssues: [makeIssue({})],
      largeDeletionAcknowledged: true,
    });
    expect(result).toBe("full_regression_scan");
  });

  it("keeps full_audit above acknowledged large deletion when another full trigger applies", () => {
    const result = determineVerificationLevel({
      selectedIssues: [makeIssue({ repairLevel: "replan_required" })],
      largeDeletionAcknowledged: true,
    });
    expect(result).toBe("full_audit");
  });
});

describe("targetedVerification", () => {
  it("detects same-category recurrence in nearby paragraphs", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ majorCategory: "prose_surface", id: "orig" }),
      originalSpanHash: "abc",
      newIssues: [
        makeIssue({
          majorCategory: "prose_surface",
          id: "new-1",
        }),
      ],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.3,
    });
    expect(result.nearbyRecurrence).toBe(true);
    expect(result.passed).toBe(false);
  });

  it("passes when original fingerprint gone and no recurrence", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ majorCategory: "prose_surface", id: "orig" }),
      originalSpanHash: "abc",
      newIssues: [],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.3,
    });
    expect(result.nearbyRecurrence).toBe(false);
    expect(result.passed).toBe(true);
  });

  it("fires span-preservation guard on >80% replacement", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ id: "orig" }),
      originalSpanHash: "abc",
      newIssues: [],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.95,
    });
    expect(result.spanGuardFired).toBe(true);
    expect(result.passed).toBe(false);
    expect(result.escalation).toBe("full_regression_scan");
  });

  it("does not fire span guard at 80% exactly", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ id: "orig" }),
      originalSpanHash: "abc",
      newIssues: [],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.8,
    });
    expect(result.spanGuardFired).toBe(false);
  });

  it("does not fire span guard below threshold", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ id: "orig" }),
      originalSpanHash: "abc",
      newIssues: [],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.5,
    });
    expect(result.spanGuardFired).toBe(false);
  });

  it("only detects recurrence within the nearby window", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ majorCategory: "prose_surface", id: "orig" }),
      originalSpanHash: "abc",
      originalParagraphIndex: 5,
      newIssues: [
        { ...makeIssue({ majorCategory: "prose_surface", id: "far" }), paragraphIndex: 20 },
      ],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.3,
    });
    expect(result.nearbyRecurrence).toBe(false);
    expect(result.passed).toBe(true);
  });

  it("detects recurrence within window", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ majorCategory: "prose_surface", id: "orig" }),
      originalSpanHash: "abc",
      originalParagraphIndex: 5,
      newIssues: [
        { ...makeIssue({ majorCategory: "prose_surface", id: "near" }), paragraphIndex: 6 },
      ],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.3,
    });
    expect(result.nearbyRecurrence).toBe(true);
    expect(result.passed).toBe(false);
  });

  it("detects nearby recurrence with dimension fallback when majorCategory is absent", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ id: "orig", dimension: "continuity", severity: "warn" }),
      originalSpanHash: "abc",
      originalParagraphIndex: 5,
      newIssues: [
        { ...makeIssue({ id: "near", dimension: "continuity", severity: "warn" }), paragraphIndex: 6 },
      ],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.3,
    });

    expect(result.nearbyRecurrence).toBe(true);
    expect(result.passed).toBe(false);
  });

  it("does not count different-severity nearby issues as similar recurrence", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({ majorCategory: "continuity", id: "orig", severity: "block" }),
      originalSpanHash: "abc",
      originalParagraphIndex: 5,
      newIssues: [
        { ...makeIssue({ majorCategory: "continuity", id: "near", severity: "info" }), paragraphIndex: 6 },
      ],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.3,
    });

    expect(result.nearbyRecurrence).toBe(false);
    expect(result.passed).toBe(true);
  });

  it("fails when the original fingerprint recurs via spanHash", () => {
    const result = targetedVerification({
      originalIssue: makeIssue({
        id: "orig",
        majorCategory: "continuity",
        dimension: "continuity",
        spanHash: "span-1",
      }),
      originalSpanHash: "span-1",
      newIssues: [
        makeIssue({
          id: "new",
          majorCategory: "continuity",
          dimension: "continuity",
          spanHash: "span-1",
        }),
      ],
      nearbyRecurrenceWindow: 2,
      replacementRatio: 0.3,
    });

    expect(result.passed).toBe(false);
  });
});

describe("resolveAuditScope (Audit Token Economy v1)", () => {
  it("full_audit returns all five modules", () => {
    const scope = resolveAuditScope("full_audit", []);
    expect(scope.level).toBe("full_audit");
    expect(scope.modules).toHaveLength(5);
  });

  it("targeted returns an empty module list", () => {
    const scope = resolveAuditScope("targeted", [makeIssue({ module: "continuity" })]);
    expect(scope.level).toBe("targeted");
    expect(scope.modules).toEqual([]);
  });

  it("regression returns the union of issue modules, deduped", () => {
    const scope = resolveAuditScope("full_regression_scan", [
      makeIssue({ module: "continuity" }),
      makeIssue({ module: "prose-surface" }),
      makeIssue({ module: "continuity" }),
    ]);
    expect(scope.level).toBe("full_regression_scan");
    expect(new Set(scope.modules)).toEqual(new Set(["continuity", "prose-surface"]));
  });

  it("regression maps module-less issues via majorCategory", () => {
    const scope = resolveAuditScope("full_regression_scan", [
      makeIssue({ module: undefined, majorCategory: "word_count_or_format" }),
    ]);
    expect(scope.modules).toEqual(["structural"]);
  });

  it("regression escalates to full when an issue is unmappable", () => {
    const scope = resolveAuditScope("full_regression_scan", [
      makeIssue({ module: "continuity" }),
      makeIssue({ module: undefined, majorCategory: undefined, userAdded: true }),
    ]);
    expect(scope.level).toBe("full_audit");
    expect(scope.modules).toHaveLength(5);
  });
});

describe("synthesizeTargetedAudit (Audit Token Economy v1)", () => {
  const previous = {
    reportId: "r-prev",
    generatedAt: "2026-06-11T00:00:00Z",
    chapter: 3,
    passed: false,
    issues: [
      makeIssue({ id: "fixed-1", severity: "block", evidence: "他知道这是个陷阱", module: "prose-surface" }),
      makeIssue({ id: "unfixed-1", severity: "warn", evidence: "瞳孔猛地收缩", module: "prose-surface" }),
      makeIssue({ id: "trusted-1", severity: "warn", evidence: undefined, module: "continuity" }),
      makeIssue({ id: "untouched-1", severity: "info", evidence: "残留的info", module: "structural" }),
    ],
    summary: "prev",
    generatedBy: {
      agent: { name: "auditor", version: "0.0.1" },
      promptRef: { agent: "auditor", version: "0.0.1", language: "zh", domain: "webnovel" },
      model: "mock-model",
      provider: "mock",
    },
  } as unknown as import("@muses/writing-contracts").AuditReport;

  const revisedText = "正文开头。瞳孔猛地收缩，他没有动。残留的info还在。";

  it("drops selected issues whose evidence no longer appears; keeps unfixed + untouched", () => {
    const out = synthesizeTargetedAudit(
      previous,
      previous.issues.filter((i) => i.id !== "untouched-1"),
      revisedText,
    );
    const ids = out.issues.map((i) => i.id);
    expect(ids).not.toContain("fixed-1");      // evidence gone → fixed
    expect(ids).toContain("unfixed-1");        // evidence still present → kept
    expect(ids).not.toContain("trusted-1");    // no evidence → fixed on trust
    expect(ids).toContain("untouched-1");      // not selected → kept
  });

  it("recomputes passed and re-stamps anchors against the revised text", () => {
    const out = synthesizeTargetedAudit(previous, previous.issues, revisedText);
    // the only block issue was fixed → passed flips to true
    expect(out.passed).toBe(true);
    const unfixed = out.issues.find((i) => i.id === "unfixed-1");
    expect(unfixed?.anchor?.matchQuality).toBe("exact");
    expect(out.reportId).not.toBe(previous.reportId);
  });

  it("keeps passed=false when an unfixed block issue remains", () => {
    const prev2 = {
      ...previous,
      issues: [makeIssue({ id: "b1", severity: "block", evidence: "瞳孔猛地收缩", module: "prose-surface" })],
    } as typeof previous;
    const out = synthesizeTargetedAudit(prev2, prev2.issues, revisedText);
    expect(out.passed).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Re-audit Strictness Fix (2026-06-12)
// ---------------------------------------------------------------------------

function makeReport(
  issues: AuditIssue[],
  overrides: Partial<import("@muses/writing-contracts").AuditReport> = {},
): import("@muses/writing-contracts").AuditReport {
  return {
    reportId: "r-x",
    generatedAt: "2026-06-12T00:00:00Z",
    chapter: 3,
    passed: !issues.some((i) => i.severity === "block"),
    issues,
    summary: "fresh summary",
    generatedBy: {
      agent: { name: "auditor", version: "0.0.1" },
      promptRef: { agent: "auditor", version: "0.0.1", language: "zh", domain: "webnovel" },
      model: "mock-model",
      provider: "mock",
    },
    ...overrides,
  } as unknown as import("@muses/writing-contracts").AuditReport;
}

describe("determineVerificationLevel — strictness fix", () => {
  it("counts module-derived categories (legacy issues without majorCategory)", () => {
    const level = determineVerificationLevel({
      selectedIssues: [
        makeIssue({ module: "continuity", majorCategory: undefined }),
        makeIssue({ module: "prose-surface", majorCategory: undefined }),
      ],
    });
    expect(level).toBe("full_regression_scan");
  });

  it("verifyFailures >= 1 escalates to regression", () => {
    expect(
      determineVerificationLevel({
        selectedIssues: [makeIssue({ majorCategory: "prose_surface", verifyFailures: 1 })],
      }),
    ).toBe("full_regression_scan");
  });

  it("verifyFailures >= 2 escalates to full", () => {
    expect(
      determineVerificationLevel({
        selectedIssues: [makeIssue({ majorCategory: "prose_surface", verifyFailures: 2 })],
      }),
    ).toBe("full_audit");
  });

  it("unmappable selected issue (no module, no category) never falls to targeted", () => {
    expect(
      determineVerificationLevel({
        selectedIssues: [
          makeIssue({ module: undefined, majorCategory: undefined, userAdded: true }),
        ],
      }),
    ).toBe("full_regression_scan");
  });

  it("single-category mappable selection still targets", () => {
    expect(
      determineVerificationLevel({
        selectedIssues: [makeIssue({ module: undefined, majorCategory: "prose_surface" })],
      }),
    ).toBe("targeted");
  });
});

describe("synthesizeTargetedAudit — strictness fix", () => {
  it("marks the report synthesized and increments verifyFailures on survivors", () => {
    const prev = makeReport([
      makeIssue({ id: "a", severity: "warn", evidence: "还在的句子", module: "prose-surface" }),
    ]);
    const out = synthesizeTargetedAudit(prev, [prev.issues[0]!], "正文里 还在的句子 没动");
    expect(out.synthesized).toBe(true);
    expect(out.issues[0]?.verifyFailures).toBe(1);
  });

  it("stacks verifyFailures across consecutive survivals", () => {
    const prev = makeReport([
      makeIssue({ id: "a", severity: "warn", evidence: "还在的句子", module: "prose-surface", verifyFailures: 1 }),
    ]);
    const out = synthesizeTargetedAudit(prev, [prev.issues[0]!], "正文里 还在的句子 没动");
    expect(out.issues[0]?.verifyFailures).toBe(2);
  });

  it("does not touch verifyFailures on unselected carried issues", () => {
    const prev = makeReport([
      makeIssue({ id: "a", severity: "warn", evidence: "句子甲", module: "prose-surface" }),
      makeIssue({ id: "b", severity: "warn", evidence: "句子乙", module: "continuity" }),
    ]);
    const out = synthesizeTargetedAudit(prev, [prev.issues[0]!], "句子甲 句子乙 都在");
    expect(out.issues.find((i) => i.id === "b")?.verifyFailures).toBeUndefined();
  });
});

describe("mergeScopedReaudit", () => {
  it("carries unrun-module issues and recomputes passed over the union", () => {
    const prev = makeReport([
      makeIssue({ id: "old-block", module: "continuity", severity: "block", evidence: "铁律句" }),
    ]);
    const fresh = makeReport(
      [makeIssue({ id: "new-warn", module: "prose-surface", severity: "warn" })],
      { passed: true },
    );
    const out = mergeScopedReaudit(prev, fresh, ["prose-surface"], "铁律句 仍在正文");
    expect(out.issues.map((i) => i.id).sort()).toEqual(["new-warn", "old-block"]);
    expect(out.passed).toBe(false); // carried block keeps the gate red
    expect(out.summary).toContain("carried 1 issue");
  });

  it("carries module-less legacy issues conservatively", () => {
    const prev = makeReport([makeIssue({ id: "legacy", module: undefined })]);
    const out = mergeScopedReaudit(prev, makeReport([]), ["prose-surface"], "text");
    expect(out.issues.map((i) => i.id)).toContain("legacy");
  });

  it("full overlap carries nothing", () => {
    const prev = makeReport([makeIssue({ id: "x", module: "prose-surface" })]);
    const out = mergeScopedReaudit(prev, makeReport([]), ["prose-surface"], "text");
    expect(out.issues).toHaveLength(0);
  });
});

describe("computeReplacementRatio", () => {
  it("0 when every old paragraph survives verbatim", () => {
    expect(computeReplacementRatio("甲段\n\n乙段", "前言 甲段 中插 乙段 后记")).toBe(0);
  });

  it("1 when nothing survives", () => {
    expect(computeReplacementRatio("甲段\n\n乙段", "完全重写的正文")).toBe(1);
  });

  it("0 for empty previous text (no guard on round 0)", () => {
    expect(computeReplacementRatio("", "anything")).toBe(0);
  });
});
