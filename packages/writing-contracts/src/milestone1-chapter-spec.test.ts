import { describe, expect, it } from "vitest";

import {
  ChapterSpecArtifactV2Schema,
  ChapterSpecCandidateV0Schema,
  ChapterSpecMaterializationAuthorityV0Schema,
  ChapterSpecRuntimeVerificationRootV0Schema,
  ChapterSpecV2Schema,
  FocalizationV0Schema,
  PlannerChapterSpecCandidateEnvelopeV0Schema,
  PlannerMemoArtifactV0Schema,
  PlanningCatalogSnapshotV0Schema,
  UnboundMentionReportV0Schema,
} from "./index.js";

const HASH = `sha256:${"a".repeat(64)}`;
const REVISION = {
  authority: "runtime",
  artifactId: "snapshot-1",
  revision: "r1",
  contentHash: HASH,
};

function candidate() {
  return {
    schemaVersion: 0 as const,
    chapterId: "chapter-1",
    chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-1",
    objective: "machine objective",
    narrativeFunctions: ["HOOK" as const],
    riskFlags: [],
    beats: [{
      beatId: "beat-1",
      required: true,
      dependency: { kind: "BOUND" as const, codexUseIds: ["use-1"] as [string] },
      intent: "machine intent",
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
      profile: "CONSTRAIN" as const,
      surfaceIntent: "NONE" as const,
      required: false,
    }],
    focalization: { mode: "SINGLE" as const, scopeIds: ["scope-1"] },
    length: {
      target: 100,
      minAcceptable: 85,
      metric: "CJK_CONTENT_CHARS" as const,
      includePunctuation: true,
      countingPolicyVersion: "count-v1",
    },
    expectedStateDeltas: [],
  };
}

describe("M1 ChapterSpec contracts", () => {
  it("requires canonical, sorted entity identity surfaces in planning catalogs", () => {
    const valid = {
      planningCatalogSnapshotId: "catalog-1",
      revision: REVISION,
      entities: [{
        entityId: "entity-1",
        canonicalName: "阿萝",
        aliases: ["A-Luo", "小萝"],
        kind: "character",
        supportedProfiles: ["CONSTRAIN", "MENTION"],
      }],
      openingContracts: [],
    };
    expect(PlanningCatalogSnapshotV0Schema.safeParse(valid).success).toBe(true);
    expect(PlanningCatalogSnapshotV0Schema.safeParse({
      ...valid,
      entities: [{ ...valid.entities[0], aliases: ["小萝", "A-Luo"] }],
    }).success).toBe(false);
    expect(PlanningCatalogSnapshotV0Schema.safeParse({
      ...valid,
      entities: [{ ...valid.entities[0], canonicalName: "  阿萝  " }],
    }).success).toBe(false);
    expect(PlanningCatalogSnapshotV0Schema.safeParse({
      ...valid,
      entities: [{ ...valid.entities[0], kind: "unknown" }],
    }).success).toBe(false);
  });

  it("accepts a strict candidate and exact JSON envelope", () => {
    expect(ChapterSpecCandidateV0Schema.safeParse(candidate()).success).toBe(true);
    expect(PlannerChapterSpecCandidateEnvelopeV0Schema.safeParse({
      kind: "CHAPTER_SPEC_CANDIDATE_V0",
      payload: candidate(),
    }).success).toBe(true);
    expect(ChapterSpecCandidateV0Schema.safeParse({ ...candidate(), beatIds: [] }).success).toBe(false);
  });

  it("allows only a stable opening ID on candidate, never a RevisionRef", () => {
    expect(ChapterSpecCandidateV0Schema.safeParse({
      ...candidate(),
      openingContractId: "opening-1",
    }).success).toBe(true);
    expect(ChapterSpecCandidateV0Schema.safeParse({
      ...candidate(),
      openingContractId: REVISION,
    }).success).toBe(false);
    expect(ChapterSpecCandidateV0Schema.safeParse({
      ...candidate(),
      openingContractRef: REVISION,
    }).success).toBe(false);
  });

  it("requires nonempty unique focalization scopes without mode cardinality guesses", () => {
    expect(FocalizationV0Schema.safeParse({
      mode: "SINGLE",
      scopeIds: ["scope-1", "scope-2"],
    }).success).toBe(true);
    expect(FocalizationV0Schema.safeParse({ mode: "SHIFTING", scopeIds: [] }).success).toBe(false);
    expect(FocalizationV0Schema.safeParse({
      mode: "OMNISCIENT",
      scopeIds: ["scope-1", "scope-1"],
    }).success).toBe(false);
  });

  it("separates accepted schemaVersion 2 and runtime artifact shapes", () => {
    const spec = {
      ...candidate(),
      schemaVersion: 2 as const,
      openingContractRef: REVISION,
    };
    delete (spec as { openingContractId?: string }).openingContractId;
    expect(ChapterSpecV2Schema.safeParse(spec).success).toBe(true);
    expect(ChapterSpecArtifactV2Schema.safeParse({
      artifactId: "artifact-1",
      revision: { ...REVISION, artifactId: "artifact-1" },
      spec,
      planningInputSnapshot: REVISION,
      runtimeStampedAt: "2026-08-09T00:00:00.000Z",
    }).success).toBe(true);
  });

  it("keeps authority and unbound detector reports strict", () => {
    expect(UnboundMentionReportV0Schema.safeParse({
      candidateHash: HASH,
      memoUtf8Hash: HASH,
      memoByteLength: 10,
      planningCatalogSnapshotId: "catalog-1",
      planningCatalogRevision: REVISION,
      detectorId: "detector",
      detectorVersion: "detector-v1",
      mentions: [],
      resultHash: HASH,
    }).success).toBe(true);
    expect(UnboundMentionReportV0Schema.safeParse({
      candidateHash: HASH,
      memoUtf8Hash: HASH,
      memoByteLength: 10,
      planningCatalogSnapshotId: "catalog-1",
      planningCatalogRevision: REVISION,
      detectorId: "detector",
      detectorVersion: "detector-v1",
      mentions: [],
      resultHash: HASH,
      inferredEdges: [],
    }).success).toBe(false);
    expect(PlannerMemoArtifactV0Schema.safeParse({
      schemaVersion: 0,
      parserVersion: "planner-chapter-spec-v2",
      chapterNumber: 1,
      memoText: "memo",
      memoUtf8Hash: HASH,
      memoByteLength: 4,
      candidateHash: HASH,
    }).success).toBe(true);
    expect(ChapterSpecMaterializationAuthorityV0Schema.safeParse({}).success).toBe(false);
    expect(ChapterSpecRuntimeVerificationRootV0Schema.safeParse({}).success).toBe(false);
  });
});
