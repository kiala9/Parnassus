import { describe, expect, it } from "vitest";

import {
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  type ChapterSpecCandidateV0,
  type PlanningCatalogSnapshotV0,
  type RevisionRef,
  type Sha256,
} from "@muses/writing-contracts";

import {
  ChapterSpecV0Error,
  buildOutlineConstrainCandidateV0,
  verifyChapterSpecCandidateSemanticsV0,
} from "../index.js";
import { buildValidationSupportRegistryEnvelopeV0 } from "./validation-v0.js";

const HASH_A = `sha256:${"a".repeat(64)}` as Sha256;

function revision(artifactId: string): RevisionRef {
  return { authority: "runtime", artifactId, revision: "r1", contentHash: HASH_A };
}

function broadCandidate(): ChapterSpecCandidateV0 {
  return {
    schemaVersion: 0,
    chapterId: "chapter-1",
    chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-1",
    objective: "Establish the irreversible choice",
    narrativeFunctions: ["HOOK", "SETUP"],
    riskFlags: ["POV_SHIFT"],
    beats: [
      {
        beatId: "beat-1",
        required: true,
        dependency: { kind: "BOUND", codexUseIds: ["use-1"] },
        intent: "Force the choice",
        orderAfter: [],
        proofCriteria: [{
          criterionId: "criterion-1",
          claimSchemaId: "claim.scalar",
          claimSchemaVersion: 0,
          expected: { value: 1 },
        }],
        expectedStateDeltaIds: ["delta-1"],
        focalizationScopeId: "scope-1",
      },
      {
        beatId: "beat-2",
        required: false,
        dependency: { kind: "BOUND", codexUseIds: ["use-2"] },
        intent: "Show the consequence",
        orderAfter: ["beat-1"],
        proofCriteria: [{
          criterionId: "criterion-2",
          claimSchemaId: "claim.scalar",
          claimSchemaVersion: 0,
          expected: { value: 2 },
        }],
        expectedStateDeltaIds: [],
        focalizationScopeId: "scope-2",
      },
    ],
    codexUses: [
      { useId: "use-1", entityId: "entity-1", profile: "CONSTRAIN", surfaceIntent: "NONE", required: false },
      { useId: "use-2", entityId: "entity-2", profile: "MENTION", surfaceIntent: "IMPLICIT", required: false },
    ],
    focalization: { mode: "SHIFTING", scopeIds: ["scope-1", "scope-2"] },
    length: {
      target: 3000,
      minAcceptable: 2500,
      metric: "CJK_CONTENT_CHARS",
      includePunctuation: true,
      countingPolicyVersion: "count-v1",
    },
    openingContractId: "opening-1",
    expectedStateDeltas: [{
      deltaId: "delta-1",
      schemaId: "state.scalar",
      schemaVersion: 0,
      payload: { next: 1 },
    }],
  };
}

function broadCatalog(): PlanningCatalogSnapshotV0 {
  return {
    planningCatalogSnapshotId: "catalog-1",
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    revision: revision("catalog-1"),
    entities: [
      { entityId: "entity-1", canonicalName: "林秋", aliases: ["lin qiu"], kind: "character", supportedProfiles: ["CONSTRAIN", "OPERATE"] },
      { entityId: "entity-2", canonicalName: "阿萝", aliases: ["a-luo"], kind: "character", supportedProfiles: ["MENTION"] },
    ],
    openingContracts: [{ openingContractId: "opening-1", revision: revision("opening-artifact-1") }],
  };
}

function broadSupport() {
  return buildValidationSupportRegistryEnvelopeV0({
    registryVersion: "support-v0",
    claimSchemas: [{ claimSchemaId: "claim.scalar", claimSchemaVersion: 0 }],
    claimMatchers: [],
    expectedStateDeltaSchemas: [{ schemaId: "state.scalar", schemaVersion: 0 }],
  });
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function expectCode(action: () => unknown, code: string): void {
  try {
    action();
    throw new Error("Expected action to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(ChapterSpecV0Error);
    expect((error as ChapterSpecV0Error).code).toBe(code);
  }
}

function catalogEntity(entityId: string, supportedProfiles: Array<"CONSTRAIN" | "MENTION">) {
  return {
    entityId,
    canonicalName: entityId,
    aliases: [],
    kind: "character" as const,
    supportedProfiles,
  };
}

describe("ChapterSpec outline adapter", () => {
  it("emits only explicit conservative CONSTRAIN uses in requested order", () => {
    const result = buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: true,
      codexLinkIds: ["link-2", "link-1"],
      links: [
        { linkId: "link-1", beatId: "beat-1", entityId: "entity-1" },
        { linkId: "link-2", beatId: "beat-1", entityId: "entity-2" },
      ],
      catalogEntities: [
        catalogEntity("entity-1", ["CONSTRAIN"]),
        catalogEntity("entity-2", ["CONSTRAIN", "MENTION"]),
      ],
    });

    expect(result.dependency.codexUseIds).toEqual(["outline:link-2", "outline:link-1"]);
    expect(result.codexUses.map((use) => [use.profile, use.surfaceIntent])).toEqual([
      ["CONSTRAIN", "NONE"],
      ["CONSTRAIN", "NONE"],
    ]);
    expect(result.codexUses.every((use) => use.required)).toBe(true);
  });

  it("fails closed for missing, ambiguous, foreign-beat, and unsupported links", () => {
    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["missing"],
      links: [],
      catalogEntities: [],
    }), "UNRESOLVED_REF");

    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["link-1"],
      links: [
        { linkId: "link-1", beatId: "beat-1", entityId: "entity-1" },
        { linkId: "link-1", beatId: "beat-1", entityId: "entity-1" },
      ],
      catalogEntities: [catalogEntity("entity-1", ["CONSTRAIN"])],
    }), "CONTRACT_EDGE_MISMATCH");

    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["link-1"],
      links: [{ linkId: "link-1", beatId: "beat-2", entityId: "entity-1" }],
      catalogEntities: [catalogEntity("entity-1", ["CONSTRAIN"])],
    }), "CONTRACT_EDGE_MISMATCH");

    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["link-1"],
      links: [{ linkId: "link-1", beatId: "beat-1", entityId: "entity-1" }],
      catalogEntities: [catalogEntity("entity-1", ["MENTION"])],
    }), "UNSUPPORTED_CANON_CONSTRAINT");
  });
});

describe("pure ChapterSpec candidate semantic verifier", () => {
  it("verifies broad two-beat semantics without issuing any persistence authority", () => {
    const candidate = broadCandidate();
    const result = verifyChapterSpecCandidateSemanticsV0({
      candidate,
      planningCatalog: broadCatalog(),
      validationSupportRegistry: broadSupport(),
    });

    expect(result.openingContractRef).toEqual(revision("opening-artifact-1"));
    expect(result.effectiveCodexUses).toEqual([
      { ...candidate.codexUses[0], required: true },
      candidate.codexUses[1],
    ]);
    expect(Object.isFrozen(result.candidate)).toBe(true);
    expect(Object.isFrozen(result.effectiveCodexUses)).toBe(true);
    expect(result).not.toHaveProperty("repository");
    expect(result).not.toHaveProperty("owner");
    expect(result).not.toHaveProperty("commit");
  });

  it("rejects unknown, duplicate, reverse/cyclic, and incomplete delta edges", () => {
    const unknown = broadCandidate();
    unknown.beats[0]!.dependency.codexUseIds = ["missing"];
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: unknown, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "UNRESOLVED_REF");

    const duplicate = broadCandidate();
    duplicate.beats[0]!.dependency.codexUseIds = ["use-1", "use-1"];
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: duplicate, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "CONTRACT_EDGE_MISMATCH");

    const cycle = broadCandidate();
    cycle.beats[0]!.orderAfter = ["beat-2"];
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: cycle, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "INCOMPLETE_CONTEXT_CONTRACT");

    const missingDelta = broadCandidate();
    missingDelta.beats[0]!.expectedStateDeltaIds = [];
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: missingDelta, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "INCOMPLETE_CONTEXT_CONTRACT");

    const duplicateDelta = broadCandidate();
    duplicateDelta.beats[1]!.expectedStateDeltaIds = ["delta-1"];
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: duplicateDelta, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "INCOMPLETE_CONTEXT_CONTRACT");
  });

  it("rejects focalization, catalog, proof, delta, and opening mismatches", () => {
    const missingScope = broadCandidate();
    delete (missingScope.beats[1] as { focalizationScopeId?: string }).focalizationScopeId;
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: missingScope, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "POV_COVERAGE_UNAVAILABLE");

    const wrongMode = broadCandidate();
    wrongMode.focalization.mode = "SINGLE";
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: wrongMode, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "POV_POLICY_CONFLICT");

    const unsupportedCatalog = broadCatalog();
    unsupportedCatalog.entities[0]!.supportedProfiles = ["OPERATE"];
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: broadCandidate(), planningCatalog: unsupportedCatalog, validationSupportRegistry: broadSupport() }), "UNSUPPORTED_CANON_CONSTRAINT");

    const proof = broadCandidate();
    proof.beats[0]!.proofCriteria[0]!.claimSchemaId = "claim.unknown";
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: proof, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "UNSUPPORTED_CANON_CONSTRAINT");

    const delta = broadCandidate();
    delta.expectedStateDeltas[0]!.schemaId = "state.unknown";
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: delta, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "UNSUPPORTED_CANON_CONSTRAINT");

    const opening = broadCandidate();
    opening.openingContractId = "opening-missing";
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: opening, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "UNRESOLVED_REF");
  });

  it("rejects stale catalogs and strict-shape repair attempts", () => {
    const staleCatalog = broadCatalog();
    staleCatalog.planningCatalogSnapshotId = "catalog-2";
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: broadCandidate(), planningCatalog: staleCatalog, validationSupportRegistry: broadSupport() }), "STALE_CONTEXT");

    const extra = { ...broadCandidate(), legacyEdge: true };
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: extra, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "INCOMPLETE_CONTEXT_CONTRACT");

    const accessor = broadCandidate();
    Object.defineProperty(accessor, "objective", { enumerable: true, get: () => "repaired" });
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: accessor, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "INCOMPLETE_CONTEXT_CONTRACT");

    const mutated = clone(broadCandidate());
    mutated.narrativeFunctions = Array.from({ length: 10_001 }, () => "HOOK");
    expectCode(() => verifyChapterSpecCandidateSemanticsV0({ candidate: mutated, planningCatalog: broadCatalog(), validationSupportRegistry: broadSupport() }), "INCOMPLETE_CONTEXT_CONTRACT");
  });
});
