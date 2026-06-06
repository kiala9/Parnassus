import { describe, it, expect } from "vitest";
import { generateWritebackPatch } from "./rule-writeback.js";
import type { CpfSuppressionMask } from "@muses/writing-contracts";

function makeMask(overrides?: Partial<CpfSuppressionMask>): CpfSuppressionMask {
  return {
    maskId: "mask-1",
    issueFingerprint: {
      kind: "missing_transition",
      subject: "张三",
      predicateFamily: "location",
      scope: { fromChapter: 5, toChapter: 8 },
    },
    sourceReviewId: "cr-1",
    sourceIssueId: "ci-1",
    settledAt: "2026-06-06T00:00:00Z",
    chapterAtCreation: 8,
    writebackRejected: false,
    status: "active",
    ...overrides,
  };
}

describe("generateWritebackPatch", () => {
  it("generates patch from mask establishment", () => {
    const mask = makeMask();
    const patch = generateWritebackPatch(mask, { entityVersion: 0, entityHash: "" });
    expect(patch.scope).toBe("book");
    expect(patch.baseVersion).toBe(0);
    expect(patch.expectedEntityHash).toBe("");
    expect(patch.sourceMaskIds).toContain("mask-1");
    expect(patch.status).toBe("pending");
    expect(patch.ruleFamily).toBe("location");
    expect(patch.entityId).toBe("张三");
  });

  it("generates patch with existing entity version", () => {
    const mask = makeMask();
    const patch = generateWritebackPatch(mask, { entityVersion: 3, entityHash: "abc123" });
    expect(patch.baseVersion).toBe(3);
    expect(patch.expectedEntityHash).toBe("abc123");
  });

  it("generates unique patch id", () => {
    const mask = makeMask();
    const p1 = generateWritebackPatch(mask, { entityVersion: 0, entityHash: "" });
    const p2 = generateWritebackPatch(mask, { entityVersion: 0, entityHash: "" });
    expect(p1.id).not.toBe(p2.id);
  });

  it("includes rationale from mask fingerprint", () => {
    const mask = makeMask();
    const patch = generateWritebackPatch(mask, { entityVersion: 0, entityHash: "" });
    expect(patch.rationale).toContain("missing_transition");
    expect(patch.rationale).toContain("张三");
  });
});
