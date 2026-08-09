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
  PLANNING_CATALOG_MAX_UTF8_BYTES_V0,
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  PLANNING_CATALOG_UNICODE_CASE_FOLD_ENTRY_COUNT_V0,
  PLANNING_CATALOG_UNICODE_CASE_FOLD_VERSION_V0,
  PLANNING_CATALOG_UNICODE_NFKC_COMPOSITION_COUNT_V0,
  PLANNING_CATALOG_UNICODE_NFKC_DECOMPOSITION_COUNT_V0,
  PLANNING_CATALOG_UNICODE_NFKC_VERSION_V0,
  PlanningCatalogNormalizationLimitV0Error,
  PlanningCatalogSnapshotV0Schema,
  UnboundMentionReportV0Schema,
  normalizePlanningCatalogSurfaceV0,
  planningCatalogUtf8BytesV0,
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
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities: [{
        entityId: "entity-1",
        canonicalName: "阿萝",
        aliases: ["a-luo", "小萝"],
        kind: "character",
        supportedProfiles: ["CONSTRAIN", "MENTION"],
      }],
      openingContracts: [],
    };
    expect(PlanningCatalogSnapshotV0Schema.safeParse(valid).success).toBe(true);
    expect(PlanningCatalogSnapshotV0Schema.safeParse({
      ...valid,
      entities: [{ ...valid.entities[0], aliases: ["小萝", "a-luo"] }],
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

  it("normalizes catalog surfaces once and rejects ambiguous global surfaces", () => {
    expect(normalizePlanningCatalogSurfaceV0("  Ａ－ＬＵＯ\t  ")).toBe("a-luo");
    expect(normalizePlanningCatalogSurfaceV0("A   Luo")).toBe("a luo");
    expect(normalizePlanningCatalogSurfaceV0("Straße")).toBe("strasse");
    expect(normalizePlanningCatalogSurfaceV0("STRASSE")).toBe("strasse");
    expect(normalizePlanningCatalogSurfaceV0("STRAẞE")).toBe("strasse");
    expect(normalizePlanningCatalogSurfaceV0("i")).toBe("i");
    expect(normalizePlanningCatalogSurfaceV0("ı")).toBe("ı");
    expect(normalizePlanningCatalogSurfaceV0("i")).not.toBe(normalizePlanningCatalogSurfaceV0("ı"));
    expect(normalizePlanningCatalogSurfaceV0("ΟΣ")).toBe("οσ");
    expect(normalizePlanningCatalogSurfaceV0("ος")).toBe("οσ");
    expect(normalizePlanningCatalogSurfaceV0("\u1f88")).toBe(
      normalizePlanningCatalogSurfaceV0("\u0391\u0313\u0345"),
    );
    expect(normalizePlanningCatalogSurfaceV0("\u03b1\u0345\u0301")).toBe(
      normalizePlanningCatalogSurfaceV0("\u03b1\u0301\u0345"),
    );
    expect(normalizePlanningCatalogSurfaceV0("Ａ\u200bＬＵＯ")).toBe("aluo");
    expect(normalizePlanningCatalogSurfaceV0("\u{1ccd6}")).toBe("\u{1ccd6}");
    expect(PLANNING_CATALOG_UNICODE_CASE_FOLD_VERSION_V0).toBe("15.1.0");
    expect(PLANNING_CATALOG_UNICODE_CASE_FOLD_ENTRY_COUNT_V0).toBe(1_530);
    expect(PLANNING_CATALOG_UNICODE_NFKC_VERSION_V0).toBe("15.1.0");
    expect(PLANNING_CATALOG_UNICODE_NFKC_DECOMPOSITION_COUNT_V0).toBeGreaterThan(5_000);
    expect(PLANNING_CATALOG_UNICODE_NFKC_COMPOSITION_COUNT_V0).toBeGreaterThan(900);
    for (const control of ["\u0085", "\u0001", "\u0600", "\ud800", "\u2028", "\u202e"]) {
      expect(normalizePlanningCatalogSurfaceV0(`Al${control}ice`)).toBe(
        "alice",
      );
    }
    expect(() => normalizePlanningCatalogSurfaceV0("abc", { maxInputCodePoints: 2 }))
      .toThrow(PlanningCatalogNormalizationLimitV0Error);
    const ambiguous = PlanningCatalogSnapshotV0Schema.safeParse({
      planningCatalogSnapshotId: "catalog-1",
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities: [
        {
          entityId: "entity-1",
          canonicalName: "Straße",
          aliases: [],
          kind: "character",
          supportedProfiles: ["MENTION"],
        },
        {
          entityId: "entity-2",
          canonicalName: "阿萝",
          aliases: ["STRASSE"],
          kind: "character",
          supportedProfiles: ["MENTION"],
        },
      ],
      openingContracts: [],
    });
    expect(ambiguous.success).toBe(false);
    if (!ambiguous.success) {
      expect(ambiguous.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ params: { contractCode: "AMBIGUOUS_FACT" } }),
      ]));
    }
  });

  it("keeps physical Unicode data exports immutable and unable to rewrite policy semantics", async () => {
    const normalizerUrl = new URL("../dist/unicode-normalization-v0.js", import.meta.url).href;
    const dataUrl = new URL("../dist/unicode-normalization-data-v0.js", import.meta.url).href;
    const builtNormalizer = await import(/* @vite-ignore */ normalizerUrl) as {
      readonly normalizePlanningCatalogSurfaceV0: (value: string) => string;
    };
    const builtData = await import(/* @vite-ignore */ dataUrl) as Record<string, unknown>;
    const forbiddenRawExports = [
      "planningCatalogNfkcDecompositionMapV0",
      "planningCatalogCanonicalCombiningClassMapV0",
      "planningCatalogCanonicalCompositionMapV0",
      "planningCatalogForbiddenRangesV0",
      "planningCatalogSeparatorRangesV0",
    ];

    expect(builtNormalizer.normalizePlanningCatalogSurfaceV0("Ａ")).toBe("a");
    for (const name of forbiddenRawExports) {
      expect(Object.prototype.hasOwnProperty.call(builtData, name)).toBe(false);
    }
    expect(Object.values(builtData).some((value) => value instanceof Map || Array.isArray(value)))
      .toBe(false);
    const lookup = builtData.planningCatalogNfkcDecompositionV0 as
      | ((codePoint: number) => readonly number[] | undefined)
      | undefined;
    expect(lookup).toBeTypeOf("function");
    const decomposition = lookup!(0xff21)!;
    expect(Object.isFrozen(decomposition)).toBe(true);
    expect(() => {
      (decomposition as number[])[0] = 0x78;
    }).toThrow(TypeError);
    expect(builtNormalizer.normalizePlanningCatalogSurfaceV0("Ａ")).toBe("a");
  });

  it("handles wide combining buckets iteratively and fails only with the standard work-limit error", () => {
    const wide = "\u0301".repeat(150_000);
    expect(normalizePlanningCatalogSurfaceV0(wide)).toHaveLength(150_000);

    let caught: unknown;
    try {
      normalizePlanningCatalogSurfaceV0("\u0301".repeat(1_000_000));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PlanningCatalogNormalizationLimitV0Error);
    expect(caught).toMatchObject({ code: "CONTEXT_WORK_LIMIT" });
  });

  it("rejects invisible and model-framing code points from names and aliases", () => {
    const base = {
      planningCatalogSnapshotId: "catalog-1",
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities: [{
        entityId: "entity-1",
        canonicalName: "safe",
        aliases: [] as string[],
        kind: "character",
        supportedProfiles: ["MENTION"],
      }],
      openingContracts: [],
    };
    for (const control of ["\u0085", "\u202e", "\u200b", "\u2028", "\u2029", "\ufe0f", "\ud800"]) {
      expect(PlanningCatalogSnapshotV0Schema.safeParse({
        ...base,
        entities: [{ ...base.entities[0], canonicalName: `a${control}b` }],
      }).success).toBe(false);
      expect(PlanningCatalogSnapshotV0Schema.safeParse({
        ...base,
        entities: [{ ...base.entities[0], aliases: [`a${control}b`] }],
      }).success).toBe(false);
    }
  });

  it("rejects framed-control stable IDs while preserving opaque non-ASCII IDs", () => {
    const base = {
      planningCatalogSnapshotId: "目录:一",
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities: [{
        entityId: "实体:阿萝",
        canonicalName: "阿萝",
        aliases: [],
        kind: "character",
        supportedProfiles: ["MENTION"],
      }],
      openingContracts: [],
    };
    expect(PlanningCatalogSnapshotV0Schema.safeParse(base).success).toBe(true);
    for (const entityId of [
      "entity\nINJECT",
      "entity\u0085next",
      "entity id",
      "entity\u200bnext",
      "界".repeat(6_000),
    ]) {
      expect(PlanningCatalogSnapshotV0Schema.safeParse({
        ...base,
        entities: [{ ...base.entities[0], entityId }],
      }).success).toBe(false);
    }
  });

  it("uses code-unit ordering for opaque non-ASCII IDs", () => {
    const entities = [
      { entityId: "实体:乙", canonicalName: "乙", aliases: [], kind: "character", supportedProfiles: ["MENTION"] },
      { entityId: "实体:甲", canonicalName: "甲", aliases: [], kind: "character", supportedProfiles: ["MENTION"] },
    ];
    const base = {
      planningCatalogSnapshotId: "目录:一",
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities,
      openingContracts: [
        { openingContractId: "开篇:乙", revision: { ...REVISION, artifactId: "opening-1" } },
        { openingContractId: "开篇:甲", revision: { ...REVISION, artifactId: "opening-2" } },
      ],
    };
    expect(PlanningCatalogSnapshotV0Schema.safeParse(base).success).toBe(true);
    expect(PlanningCatalogSnapshotV0Schema.safeParse({ ...base, entities: [...entities].reverse() }).success).toBe(false);
    expect(PlanningCatalogSnapshotV0Schema.safeParse({
      ...base,
      openingContracts: [...base.openingContracts].reverse(),
    }).success).toBe(false);
  });

  it("enforces per-surface and aggregate UTF-8 work bounds", () => {
    const oversized = "界".repeat(700_000);
    const oversizedResult = PlanningCatalogSnapshotV0Schema.safeParse({
      planningCatalogSnapshotId: "catalog-1",
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities: [{
        entityId: "entity-1",
        canonicalName: oversized,
        aliases: [],
        kind: "character",
        supportedProfiles: ["MENTION"],
      }],
      openingContracts: [],
    });
    expect(oversizedResult.success).toBe(false);
    if (!oversizedResult.success) {
      expect(oversizedResult.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ params: { contractCode: "CONTEXT_WORK_LIMIT" } }),
      ]));
    }

    const expandedResult = PlanningCatalogSnapshotV0Schema.safeParse({
      planningCatalogSnapshotId: "catalog-1",
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities: [{
        entityId: "entity-1",
        canonicalName: "\ufdfa".repeat(500),
        aliases: [],
        kind: "character",
        supportedProfiles: ["MENTION"],
      }],
      openingContracts: [],
    });
    expect(expandedResult.success).toBe(false);
    if (!expandedResult.success) {
      expect(expandedResult.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ params: { contractCode: "CONTEXT_WORK_LIMIT" } }),
      ]));
    }

    const excessiveRawAliases = PlanningCatalogSnapshotV0Schema.safeParse({
      planningCatalogSnapshotId: "catalog-1",
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities: [{
        entityId: "entity-1",
        canonicalName: "entity",
        aliases: Array<string>(300_001).fill("duplicate"),
        kind: "character",
        supportedProfiles: ["MENTION"],
      }],
      openingContracts: [],
    });
    expect(excessiveRawAliases.success).toBe(false);
    if (!excessiveRawAliases.success) {
      expect(excessiveRawAliases.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ params: { contractCode: "CONTEXT_WORK_LIMIT" } }),
      ]));
    }

    const aliases = Array.from({ length: 90 }, (_, index) =>
      `a${index.toString().padStart(3, "0")}${"x".repeat(11_996)}`);
    const aggregate = {
      planningCatalogSnapshotId: "catalog-1",
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
      revision: REVISION,
      entities: [{
        entityId: "entity-1",
        canonicalName: "entity",
        aliases,
        kind: "character",
        supportedProfiles: ["MENTION"],
      }],
      openingContracts: [],
    };
    expect(planningCatalogUtf8BytesV0(aggregate)).toBeGreaterThan(PLANNING_CATALOG_MAX_UTF8_BYTES_V0);
    const parsed = PlanningCatalogSnapshotV0Schema.safeParse(aggregate);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ params: { contractCode: "CONTEXT_WORK_LIMIT" } }),
      ]));
    }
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
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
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
      normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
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
