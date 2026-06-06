import { describe, it, expect } from "vitest";
import {
  determineVerificationLevel,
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
