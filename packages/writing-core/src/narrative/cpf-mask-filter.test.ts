import { describe, it, expect } from "vitest";
import { applyCpfMasks } from "./cpf-mask-filter.js";
import type { CpfSuppressionMask, StoryConflictWarning } from "@muses/writing-contracts";

function makeWarning(overrides: Partial<StoryConflictWarning>): StoryConflictWarning {
  return {
    id: "w-1",
    kind: "missing_transition",
    severity: "warn",
    subject: "张三",
    predicateFamily: "location",
    oldFactIds: [],
    newFactIds: [],
    chapters: [5, 6],
    explanation: "test",
    suggestedAction: "fix it",
    ...overrides,
  };
}

function makeMask(overrides: Partial<CpfSuppressionMask>): CpfSuppressionMask {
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

describe("applyCpfMasks", () => {
  it("marks a matching CPF signal as masked_repeat", () => {
    const warning = makeWarning({});
    const mask = makeMask({});
    const result = applyCpfMasks([warning], [mask]);
    expect(result.displayed).toHaveLength(0);
    expect(result.maskedRepeats).toHaveLength(1);
    expect(result.maskedRepeats[0]!.maskId).toBe("mask-1");
  });

  it("passes through signals that do not match any mask", () => {
    const warning = makeWarning({ subject: "李四", predicateFamily: "alive_state" });
    const mask = makeMask({});
    const result = applyCpfMasks([warning], [mask]);
    expect(result.displayed).toHaveLength(1);
    expect(result.maskedRepeats).toHaveLength(0);
  });

  it("ignores expired masks", () => {
    const warning = makeWarning({});
    const mask = makeMask({ status: "expired" });
    const result = applyCpfMasks([warning], [mask]);
    expect(result.displayed).toHaveLength(1);
  });

  it("ignores superseded masks", () => {
    const warning = makeWarning({});
    const mask = makeMask({ status: "superseded" });
    const result = applyCpfMasks([warning], [mask]);
    expect(result.displayed).toHaveLength(1);
  });

  it("matches when chapters overlap mask scope", () => {
    const warning = makeWarning({ chapters: [6, 7] }); // within 5-8
    const mask = makeMask({});
    const result = applyCpfMasks([warning], [mask]);
    expect(result.maskedRepeats).toHaveLength(1);
  });

  it("does not match when chapters are outside mask scope", () => {
    const warning = makeWarning({ chapters: [1, 2] }); // outside 5-8
    const mask = makeMask({});
    const result = applyCpfMasks([warning], [mask]);
    expect(result.displayed).toHaveLength(1);
  });
});
