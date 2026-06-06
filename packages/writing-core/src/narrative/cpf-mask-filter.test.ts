import { describe, it, expect } from "vitest";
import { applyCpfMasks, expireMasks } from "./cpf-mask-filter.js";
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

  it("maps CA direct_contradiction fingerprints to CPF exclusive_state_overlap warnings", () => {
    const warning = makeWarning({ kind: "exclusive_state_overlap" });
    const mask = makeMask({
      issueFingerprint: {
        kind: "direct_contradiction",
        subject: "张三",
        predicateFamily: "location",
        scope: { fromChapter: 5, toChapter: 8 },
      },
    });

    const result = applyCpfMasks([warning], [mask]);

    expect(result.displayed).toHaveLength(0);
    expect(result.maskedRepeats).toHaveLength(1);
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

describe("expireMasks", () => {
  it("expires mask after 3 chapters without repeat", () => {
    const mask = makeMask({ chapterAtCreation: 5, status: "active" });
    const updated = expireMasks([mask], { currentChapter: 8, matchedMaskIds: new Set() });
    expect(updated[0]!.status).toBe("expired");
  });

  it("keeps mask alive when repeat found within 3 chapters", () => {
    const mask = makeMask({ chapterAtCreation: 5, status: "active" });
    const updated = expireMasks([mask], { currentChapter: 7, matchedMaskIds: new Set(["mask-1"]) });
    expect(updated[0]!.status).toBe("active");
  });

  it("expires mask at exactly 3 chapters if no repeat", () => {
    const mask = makeMask({ chapterAtCreation: 5, status: "active" });
    const updated = expireMasks([mask], { currentChapter: 8, matchedMaskIds: new Set() });
    expect(updated[0]!.status).toBe("expired");
  });

  it("does not expire mask at 2 chapters without repeat", () => {
    const mask = makeMask({ chapterAtCreation: 5, status: "active" });
    const updated = expireMasks([mask], { currentChapter: 7, matchedMaskIds: new Set() });
    expect(updated[0]!.status).toBe("active");
  });

  it("expires on CPF pass with no repeat (even within 3 chapters)", () => {
    const mask = makeMask({ chapterAtCreation: 5, status: "active" });
    const updated = expireMasks([mask], {
      currentChapter: 6,
      matchedMaskIds: new Set(), // no repeat found in this CPF pass
      cpfPassCompleted: true, // the CPF pass just finished
    });
    expect(updated[0]!.status).toBe("expired");
  });

  it("keeps mask alive on CPF pass with repeat", () => {
    const mask = makeMask({ chapterAtCreation: 5, status: "active" });
    const updated = expireMasks([mask], {
      currentChapter: 6,
      matchedMaskIds: new Set(["mask-1"]),
      cpfPassCompleted: true,
    });
    expect(updated[0]!.status).toBe("active");
  });

  it("does not touch already-expired or superseded masks", () => {
    const expired = makeMask({ status: "expired", maskId: "m1" });
    const superseded = makeMask({ status: "superseded", maskId: "m2" });
    const updated = expireMasks([expired, superseded], {
      currentChapter: 99,
      matchedMaskIds: new Set(),
    });
    expect(updated[0]!.status).toBe("expired");
    expect(updated[1]!.status).toBe("superseded");
  });
});
