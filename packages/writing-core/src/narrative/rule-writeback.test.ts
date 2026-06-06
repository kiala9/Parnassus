import { describe, it, expect } from "vitest";
import { generateWritebackPatch, applyPatch, rejectPatch, registerPatch } from "./rule-writeback.js";
import type { CpfSuppressionMask, RuleWritebackPatch } from "@muses/writing-contracts";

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

function makePatch(overrides?: Partial<RuleWritebackPatch>): RuleWritebackPatch {
  return {
    id: "rwp-1",
    targetStore: "book-rules",
    scope: "book",
    entityId: "张三",
    ruleFamily: "location",
    baseVersion: 0,
    expectedEntityHash: "",
    operations: [],
    sourceMaskIds: ["mask-1"],
    rationale: "test",
    status: "pending",
    createdAt: "2026-06-06T00:00:00Z",
    ...overrides,
  };
}

describe("applyPatch", () => {
  it("applies when pipeline idle and version matches", () => {
    const patch = makePatch();
    const result = applyPatch(patch, {
      pipelineRunning: false,
      currentVersion: 0,
      currentEntityHash: "",
      currentMasks: [{ maskId: "mask-1", status: "active" }],
    });
    expect(result.patch.status).toBe("applied");
  });

  it("throws when source masks are omitted for a patch that depends on masks", () => {
    const patch = makePatch({ sourceMaskIds: ["mask-1"] });
    expect(() => applyPatch(patch, {
      pipelineRunning: false,
      currentVersion: 0,
      currentEntityHash: "",
    })).toThrow("source masks");
  });

  it("throws when pipeline is running", () => {
    const patch = makePatch();
    expect(() =>
      applyPatch(patch, { pipelineRunning: true, currentVersion: 0, currentEntityHash: "" }),
    ).toThrow("pipeline running");
  });

  it("throws on version mismatch", () => {
    const patch = makePatch({ baseVersion: 0 });
    expect(() =>
      applyPatch(patch, { pipelineRunning: false, currentVersion: 1, currentEntityHash: "" }),
    ).toThrow("version mismatch");
  });

  it("throws on entity hash mismatch", () => {
    const patch = makePatch({ expectedEntityHash: "abc" });
    expect(() =>
      applyPatch(patch, { pipelineRunning: false, currentVersion: 0, currentEntityHash: "xyz" }),
    ).toThrow("entity hash mismatch");
  });

  it("rejects patch with status superseded", () => {
    const patch = makePatch({ status: "superseded" });
    expect(() => applyPatch(patch, { pipelineRunning: false, currentVersion: 0, currentEntityHash: "" })).toThrow("status");
  });

  it("rejects patch with status stale", () => {
    const patch = makePatch({ status: "stale" });
    expect(() => applyPatch(patch, { pipelineRunning: false, currentVersion: 0, currentEntityHash: "" })).toThrow("status");
  });

  it("rejects patch when source mask is expired", () => {
    const patch = makePatch();
    expect(() => applyPatch(patch, {
      pipelineRunning: false,
      currentVersion: 0,
      currentEntityHash: "",
      currentMasks: [{ maskId: "mask-1", status: "expired" }],
    })).toThrow("source mask");
  });

  it("passes when all source masks are active", () => {
    const patch = makePatch();
    const result = applyPatch(patch, {
      pipelineRunning: false,
      currentVersion: 0,
      currentEntityHash: "",
      currentMasks: [{ maskId: "mask-1", status: "active" }],
    });
    expect(result.patch.status).toBe("applied");
  });
});

describe("rejectPatch", () => {
  it("marks patch as rejected and mask as writebackRejected", () => {
    const patch = makePatch();
    const masks = [makeMask()];
    const result = rejectPatch(patch, masks);
    expect(result.patch.status).toBe("rejected");
    const mask = result.masks.find((m) => m.maskId === "mask-1");
    expect(mask?.writebackRejected).toBe(true);
    expect(mask?.status).toBe("active"); // kept short-term
  });
});

describe("registerPatch", () => {
  it("supersedes older patch for same entity/family", () => {
    const oldPatch = makePatch({ id: "rwp-old" });
    const newPatch = makePatch({ id: "rwp-new" });
    const result = registerPatch(newPatch, [oldPatch]);
    expect(result.find((p) => p.id === "rwp-old")?.status).toBe("superseded");
    expect(result.find((p) => p.id === "rwp-new")?.status).toBe("pending");
    expect(result.find((p) => p.id === "rwp-new")?.supersedesPatchIds).toEqual(["rwp-old"]);
  });

  it("does not supersede same entity/family patches for disjoint chapter ranges", () => {
    const oldPatch = generateWritebackPatch(
      makeMask({
        maskId: "mask-old",
        issueFingerprint: {
          kind: "missing_transition",
          subject: "张三",
          predicateFamily: "location",
          scope: { fromChapter: 5, toChapter: 8 },
        },
      }),
      { entityVersion: 0, entityHash: "" },
    );
    const newPatch = generateWritebackPatch(
      makeMask({
        maskId: "mask-new",
        issueFingerprint: {
          kind: "missing_transition",
          subject: "张三",
          predicateFamily: "location",
          scope: { fromChapter: 50, toChapter: 53 },
        },
      }),
      { entityVersion: 0, entityHash: "" },
    );

    const result = registerPatch(newPatch, [oldPatch]);

    expect(result.find((p) => p.id === oldPatch.id)?.status).toBe("pending");
    expect(result.find((p) => p.id === newPatch.id)?.supersedesPatchIds).toBeUndefined();
  });

  it("does not supersede patches for different entity", () => {
    const oldPatch = makePatch({ id: "rwp-old", entityId: "李四" });
    const newPatch = makePatch({ id: "rwp-new", entityId: "张三" });
    const result = registerPatch(newPatch, [oldPatch]);
    expect(result.find((p) => p.id === "rwp-old")?.status).toBe("pending");
  });

  it("does not supersede patches for different ruleFamily", () => {
    const oldPatch = makePatch({ id: "rwp-old", ruleFamily: "possession" });
    const newPatch = makePatch({ id: "rwp-new", ruleFamily: "location" });
    const result = registerPatch(newPatch, [oldPatch]);
    expect(result.find((p) => p.id === "rwp-old")?.status).toBe("pending");
  });
});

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
