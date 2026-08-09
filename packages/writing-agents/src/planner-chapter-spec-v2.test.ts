import { describe, expect, it } from "vitest";

import {
  CHAPTER_SPEC_CANDIDATE_BEGIN,
  CHAPTER_SPEC_CANDIDATE_END,
  parsePlannerOutputV2,
} from "./index.js";

function candidate() {
  return {
    schemaVersion: 0,
    chapterId: "chapter-1",
    chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-1",
    objective: "machine-only objective",
    narrativeFunctions: ["HOOK"],
    riskFlags: [],
    beats: [{
      beatId: "beat-1",
      required: true,
      dependency: { kind: "BOUND", codexUseIds: ["use-1"] },
      intent: "machine-only intent",
      orderAfter: [],
      proofCriteria: [{
        criterionId: "criterion-1",
        claimSchemaId: "claim.scalar",
        claimSchemaVersion: 0,
        expected: true,
      }],
      expectedStateDeltaIds: [],
    }],
    codexUses: [{
      useId: "use-1",
      entityId: "entity-1",
      profile: "CONSTRAIN",
      surfaceIntent: "NONE",
      required: false,
    }],
    focalization: { mode: "SINGLE", scopeIds: ["scope-1"] },
    length: {
      target: 100,
      minAcceptable: 85,
      metric: "CJK_CONTENT_CHARS",
      includePunctuation: true,
      countingPolicyVersion: "count-v1",
    },
    expectedStateDeltas: [],
  };
}

function raw(candidateOverride: unknown = candidate()): string {
  return [
    "---",
    "chapter: 1",
    "goal: 作者可读目标",
    "isGoldenOpening: false",
    "wordBudget: 100",
    "---",
    "## 作者 memo",
    "这是自然语言说明，不生成依赖边。",
    CHAPTER_SPEC_CANDIDATE_BEGIN,
    JSON.stringify({ kind: "CHAPTER_SPEC_CANDIDATE_V0", payload: candidateOverride }),
    CHAPTER_SPEC_CANDIDATE_END,
    "=== PLAN_END ===",
  ].join("\n");
}

const INPUT = { chapterNumber: 1, wordBudget: 100 };

describe("Planner ChapterSpec V2 parser", () => {
  it("keeps memo and strict typed candidate separate", () => {
    const output = parsePlannerOutputV2(raw(), INPUT);
    expect(output.body).toContain("这是自然语言说明");
    expect(output.body).not.toContain("machine-only objective");
    expect(output.body).not.toContain(CHAPTER_SPEC_CANDIDATE_BEGIN);
    expect(output.rawResponse).not.toContain(CHAPTER_SPEC_CANDIDATE_BEGIN);
    expect(output.chapterSpecCandidate.objective).toBe("machine-only objective");
    expect(output.frontmatter.goal).toBe("作者可读目标");
    expect(output.plannerMemoArtifact.memoText).toBe(output.rawResponse);
    expect(output.plannerMemoArtifact.candidateHash).toMatch(/^sha256:/);
  });

  it("recognizes the exact terminal envelope with CRLF line endings", () => {
    const output = parsePlannerOutputV2(raw().replaceAll("\n", "\r\n"), INPUT);
    expect(output.body).toContain("这是自然语言说明");
    expect(output.chapterSpecCandidate.chapterId).toBe("chapter-1");
  });

  it("rejects absent and duplicate candidate envelopes", () => {
    expect(() => parsePlannerOutputV2([
      "---",
      "chapter: 1",
      "goal: x",
      "---",
      "memo",
    ].join("\n"), INPUT)).toThrow(/exactly one/);
    const duplicate = raw().replace(
      CHAPTER_SPEC_CANDIDATE_BEGIN,
      `${CHAPTER_SPEC_CANDIDATE_BEGIN}\n${CHAPTER_SPEC_CANDIDATE_BEGIN}`,
    );
    expect(() => parsePlannerOutputV2(duplicate, INPUT)).toThrow(/exactly one/);
  });

  it("rejects malformed, repaired, and trailing envelopes", () => {
    expect(() => parsePlannerOutputV2(raw({ ...candidate(), extra: true }), INPUT)).toThrow(/strict schema/);
    const malformed = raw().replace(
      JSON.stringify({ kind: "CHAPTER_SPEC_CANDIDATE_V0", payload: candidate() }),
      "{broken",
    );
    expect(() => parsePlannerOutputV2(malformed, INPUT)).toThrow(/malformed candidate JSON/);
    expect(() => parsePlannerOutputV2(`${raw()}\ntrailing`, INPUT)).toThrow(/trailing output/);
  });

  it("rejects candidate/frontmatter/input chapter drift", () => {
    expect(() => parsePlannerOutputV2(
      raw({ ...candidate(), chapterNumber: 2 }),
      INPUT,
    )).toThrow(/chapter number/);
  });

  it("does not infer typed edges from memo prose", () => {
    const withoutUse = candidate();
    withoutUse.beats[0]!.dependency.codexUseIds = ["not-in-memo"];
    const output = parsePlannerOutputV2(
      raw(withoutUse).replace("这是自然语言说明", "memo 提到 entity-1 和 use-1"),
      INPUT,
    );
    expect(output.chapterSpecCandidate.beats[0]!.dependency.codexUseIds).toEqual([
      "not-in-memo",
    ]);
  });
});
