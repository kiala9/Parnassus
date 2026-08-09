import { describe, expect, it } from "vitest";

import type {
  ChapterSpecMaterializationAuthorityV0,
  RevisionRef,
  Sha256,
} from "@muses/writing-contracts";

import {
  ChapterSpecV0Error,
  InMemoryChapterSpecArtifactRepositoryV0,
  buildOutlineConstrainCandidateV0,
  buildUnboundMentionReportV0,
  buildValidationSupportRegistryEnvelopeV0,
  materializeChapterSpecArtifactV0,
  verifyChapterSpecArtifactV2,
} from "../index.js";

const HASH_A = `sha256:${"a".repeat(64)}` as Sha256;
const HASH_B = `sha256:${"b".repeat(64)}` as Sha256;

function revision(artifactId: string, revisionId = "r1"): RevisionRef {
  return {
    authority: "test",
    artifactId,
    revision: revisionId,
    contentHash: HASH_A,
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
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

function candidate() {
  return {
    schemaVersion: 0 as const,
    chapterId: "chapter-1",
    chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-1",
    objective: "Establish the irreversible choice",
    narrativeFunctions: ["HOOK", "SETUP"] as const,
    riskFlags: ["POV_SHIFT"] as const,
    beats: [
      {
        beatId: "beat-1",
        required: true,
        dependency: { kind: "BOUND" as const, codexUseIds: ["use-1"] as [string] },
        intent: "Force the choice",
        orderAfter: [] as string[],
        proofCriteria: [{
          criterionId: "criterion-1",
          claimSchemaId: "claim.scalar",
          claimSchemaVersion: 0,
          expected: { value: 1 },
        }] as const,
        expectedStateDeltaIds: ["delta-1"],
        focalizationScopeId: "scope-1",
      },
      {
        beatId: "beat-2",
        required: false,
        dependency: { kind: "BOUND" as const, codexUseIds: ["use-2"] as [string] },
        intent: "Show the consequence",
        orderAfter: ["beat-1"],
        proofCriteria: [{
          criterionId: "criterion-2",
          claimSchemaId: "claim.scalar",
          claimSchemaVersion: 0,
          expected: { value: 2 },
        }] as const,
        expectedStateDeltaIds: [] as string[],
        focalizationScopeId: "scope-2",
      },
    ],
    codexUses: [
      {
        useId: "use-1",
        entityId: "entity-1",
        profile: "CONSTRAIN" as const,
        surfaceIntent: "NONE" as const,
        required: false,
      },
      {
        useId: "use-2",
        entityId: "entity-2",
        profile: "MENTION" as const,
        surfaceIntent: "IMPLICIT" as const,
        required: false,
      },
    ],
    focalization: {
      mode: "SHIFTING" as const,
      scopeIds: ["scope-1", "scope-2"],
    },
    length: {
      target: 3000,
      minAcceptable: 2500,
      metric: "CJK_CONTENT_CHARS" as const,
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

function authority(
  revisionId = "r1",
  artifactId = "chapter-spec-1",
): ChapterSpecMaterializationAuthorityV0 {
  const registry = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: "support-v0",
    claimSchemas: [{ claimSchemaId: "claim.scalar", claimSchemaVersion: 0 }],
    claimMatchers: [],
    expectedStateDeltaSchemas: [{ schemaId: "state.scalar", schemaVersion: 0 }],
  });
  return {
    planningCatalog: {
      planningCatalogSnapshotId: "catalog-1",
      revision: revision("catalog-1"),
      entities: [
        { entityId: "entity-1", supportedProfiles: ["CONSTRAIN", "OPERATE"] },
        { entityId: "entity-2", supportedProfiles: ["MENTION"] },
      ],
      openingContracts: [{
        openingContractId: "opening-1",
        revision: revision("opening-artifact-1"),
      }],
    },
    planningInputSnapshot: revision("planning-input-1"),
    validationSupportRegistry: registry,
    expectedValidationSupportRegistryHash: registry.registryHash,
    unboundMentionDetectorVersion: "detector-v1",
    runtimeArtifactId: artifactId,
    runtimeStampedAt: "2026-08-09T00:00:00.000Z",
    revisionIssuance: {
      authority: "runtime",
      artifactId,
      revision: revisionId,
    },
  };
}

function materialize(candidateInput = candidate(), authorityInput = authority()) {
  const report = buildUnboundMentionReportV0(candidateInput, "detector-v1", []);
  return materializeChapterSpecArtifactV0(candidateInput, report, authorityInput);
}

describe("ChapterSpec V0 materialization", () => {
  it("resolves runtime authority, derives required uses, and preserves identity order", () => {
    const artifact = materialize();

    expect(artifact.spec.schemaVersion).toBe(2);
    expect(artifact.spec.codexUses.map((use) => use.useId)).toEqual(["use-1", "use-2"]);
    expect(artifact.spec.codexUses.map((use) => use.required)).toEqual([true, false]);
    expect(artifact.spec.openingContractRef).toEqual(revision("opening-artifact-1"));
    expect("openingContractId" in artifact.spec).toBe(false);
    expect("beatIds" in artifact.spec.codexUses[0]!).toBe(false);
    expect(Object.isFrozen(artifact)).toBe(true);
    expect(Object.isFrozen(artifact.spec.beats)).toBe(true);
  });

  it("excludes the opaque revision issuance from the content hash", () => {
    const first = materialize(candidate(), authority("r1"));
    const second = materialize(candidate(), authority("r2"));

    expect(first.revision.revision).not.toBe(second.revision.revision);
    expect(first.revision.contentHash).toBe(second.revision.contentHash);
  });

  it("fails closed on graph, delta, focalization, and catalog drift", () => {
    const unknownUse = candidate();
    unknownUse.beats[0]!.dependency.codexUseIds = ["missing"];
    expectCode(() => materialize(unknownUse), "UNRESOLVED_REF");

    const cycle = candidate();
    cycle.beats[0]!.orderAfter = ["beat-2"];
    expectCode(() => materialize(cycle), "INCOMPLETE_CONTEXT_CONTRACT");

    const missingDelta = candidate();
    missingDelta.beats[0]!.expectedStateDeltaIds = [];
    expectCode(() => materialize(missingDelta), "INCOMPLETE_CONTEXT_CONTRACT");

    const duplicateDeltaEdge = candidate();
    duplicateDeltaEdge.beats[1]!.expectedStateDeltaIds = ["delta-1"];
    expectCode(() => materialize(duplicateDeltaEdge), "INCOMPLETE_CONTEXT_CONTRACT");

    const missingScope = candidate();
    delete missingScope.beats[1]!.focalizationScopeId;
    expectCode(() => materialize(missingScope), "POV_COVERAGE_UNAVAILABLE");

    const staleCatalog = authority();
    staleCatalog.planningCatalog.planningCatalogSnapshotId = "catalog-2";
    expectCode(() => materialize(candidate(), staleCatalog), "STALE_CONTEXT");

    const unsupportedProfile = authority();
    unsupportedProfile.planningCatalog.entities[0]!.supportedProfiles = ["OPERATE"];
    expectCode(
      () => materialize(candidate(), unsupportedProfile),
      "UNSUPPORTED_CANON_CONSTRAINT",
    );
  });

  it("pins proof, delta, opening, and external support registry authority", () => {
    const unknownProof = candidate();
    unknownProof.beats[0]!.proofCriteria[0]!.claimSchemaId = "claim.unknown";
    expectCode(() => materialize(unknownProof), "UNVALIDATED_HARD_CLAIM");

    const unknownDelta = candidate();
    unknownDelta.expectedStateDeltas[0]!.schemaId = "state.unknown";
    expectCode(() => materialize(unknownDelta), "UNSUPPORTED_CANON_CONSTRAINT");

    const unknownOpening = candidate();
    unknownOpening.openingContractId = "opening-missing";
    expectCode(() => materialize(unknownOpening), "UNRESOLVED_REF");

    const driftedRegistry = authority();
    driftedRegistry.expectedValidationSupportRegistryHash = HASH_B;
    expectCode(() => materialize(candidate(), driftedRegistry), "STALE_CONTEXT");
  });

  it("requires a frozen candidate-bound empty external mention report", () => {
    const source = candidate();
    const unfrozen = clone(buildUnboundMentionReportV0(source, "detector-v1", []));
    expectCode(
      () => materializeChapterSpecArtifactV0(source, unfrozen, authority()),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );

    const stale = freezeDeep({ ...unfrozen, candidateHash: HASH_B });
    expectCode(
      () => materializeChapterSpecArtifactV0(source, stale, authority()),
      "STALE_CONTEXT",
    );

    const nonempty = buildUnboundMentionReportV0(source, "detector-v1", [{
      mentionId: "mention-1",
      detectedSurfaceHash: HASH_A,
    }]);
    expectCode(
      () => materializeChapterSpecArtifactV0(source, nonempty, authority()),
      "UNBOUND_CODEX_MENTION",
    );
  });

  it("rejects schema repair, accessors, and over-wide inputs", () => {
    const extra = { ...candidate(), legacyEdge: true };
    expectCode(() => materialize(extra), "INCOMPLETE_CONTEXT_CONTRACT");

    const accessor = candidate();
    Object.defineProperty(accessor, "objective", {
      enumerable: true,
      get: () => "repaired objective",
    });
    expectCode(() => materialize(accessor), "INCOMPLETE_CONTEXT_CONTRACT");

    const overWide = candidate();
    overWide.narrativeFunctions = Array.from({ length: 10_001 }, () => "HOOK");
    expectCode(() => materialize(overWide), "INCOMPLETE_CONTEXT_CONTRACT");
  });

  it("verifies public artifacts against exact runtime and planning authority", () => {
    const artifact = materialize();
    expect(verifyChapterSpecArtifactV2(artifact, authority())).toEqual(artifact);

    const forged = clone(artifact);
    forged.spec.objective = "forged";
    expectCode(() => verifyChapterSpecArtifactV2(forged, authority()), "CONTEXT_HASH_MISMATCH");

    const stalePlanning = authority();
    stalePlanning.planningInputSnapshot = revision("planning-input-2");
    expectCode(
      () => verifyChapterSpecArtifactV2(artifact, stalePlanning),
      "CONTEXT_HASH_MISMATCH",
    );
  });
});

describe("ChapterSpec outline adapter and repository", () => {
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
        { entityId: "entity-1", supportedProfiles: ["CONSTRAIN"] },
        { entityId: "entity-2", supportedProfiles: ["CONSTRAIN", "MENTION"] },
      ],
    });

    expect(result.dependency.codexUseIds).toEqual(["outline:link-2", "outline:link-1"]);
    expect(result.codexUses.map((use) => [use.profile, use.surfaceIntent])).toEqual([
      ["CONSTRAIN", "NONE"],
      ["CONSTRAIN", "NONE"],
    ]);

    expectCode(() => buildOutlineConstrainCandidateV0({
      beatId: "beat-1",
      required: false,
      codexLinkIds: ["missing"],
      links: [],
      catalogEntities: [],
    }), "UNRESOLVED_REF");
  });

  it("provides exact OCC, divergent retry conflicts, and fresh frozen reads", () => {
    const repository = new InMemoryChapterSpecArtifactRepositoryV0();
    const firstAuthority = authority("r1");
    const first = materialize(candidate(), firstAuthority);
    expect(repository.compareAndSwap(first.artifactId, undefined, first, firstAuthority).status)
      .toBe("APPLIED");
    expect(repository.compareAndSwap(first.artifactId, undefined, first, firstAuthority).status)
      .toBe("IDEMPOTENT");

    const readOne = repository.read(first.artifactId);
    const readTwo = repository.read(first.artifactId);
    expect(readOne).not.toBe(readTwo);
    expect(Object.isFrozen(readOne)).toBe(true);

    const changedCandidate = candidate();
    changedCandidate.objective = "A different accepted objective";
    const divergentSameRevision = materialize(changedCandidate, firstAuthority);
    expect(
      repository.compareAndSwap(
        first.artifactId,
        first.revision,
        divergentSameRevision,
        firstAuthority,
      ).status,
    ).toBe("CONFLICT");

    const secondAuthority = authority("r2");
    const second = materialize(changedCandidate, secondAuthority);
    expect(
      repository.compareAndSwap(first.artifactId, first.revision, second, secondAuthority).status,
    ).toBe("APPLIED");
    expect(
      repository.compareAndSwap(first.artifactId, first.revision, first, firstAuthority).status,
    ).toBe("CONFLICT");

    expectCode(
      () => repository.compareAndSwap(
        first.artifactId,
        { ...second.revision, artifactId: "foreign" },
        second,
        secondAuthority,
      ),
      "CONTRACT_EDGE_MISMATCH",
    );
    expectCode(
      () => repository.compareAndSwap(
        first.artifactId,
        { ...second.revision, authority: "foreign" },
        second,
        secondAuthority,
      ),
      "CONTRACT_EDGE_MISMATCH",
    );

    const foreignNextAuthority = authority("r3");
    foreignNextAuthority.revisionIssuance.authority = "foreign";
    const foreignNext = materialize(changedCandidate, foreignNextAuthority);
    expectCode(
      () => repository.compareAndSwap(
        first.artifactId,
        second.revision,
        foreignNext,
        foreignNextAuthority,
      ),
      "CONTRACT_EDGE_MISMATCH",
    );
  });
});
