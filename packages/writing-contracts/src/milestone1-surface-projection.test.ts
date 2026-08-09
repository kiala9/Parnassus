import { describe, expect, it } from "vitest";

import {
  AbilityLimitValueV0Schema,
  DurationValueV0Schema,
  OwnershipValueV0Schema,
  PinnedBeliefEvidenceV0Schema,
  ProfileClosureProofV0Schema,
  SafeHintDerivationAuthorityV0Schema,
  SurfaceProjectionAuthorityV0Schema,
  SurfaceProjectionRegistrySnapshotV0Schema,
  SurfaceProjectionRequestSetV0Schema,
  SurfaceProjectionWorkLedgerV0Schema,
  UnboundDisclosureObligationV0Schema,
} from "./milestone1-surface-projection.js";

const HASH = `sha256:${"a".repeat(64)}`;

describe("Milestone 1 surface-projection contracts", () => {
  it("accepts only the exact finite duration and kind-dependent ability values", () => {
    expect(DurationValueV0Schema.safeParse({ amount: 2, unit: "HOUR" }).success).toBe(true);
    expect(DurationValueV0Schema.safeParse({ amount: Number.POSITIVE_INFINITY, unit: "HOUR" }).success).toBe(false);
    expect(DurationValueV0Schema.safeParse({ amount: 2, unit: "HOUR", prose: "secret" }).success).toBe(false);

    for (const value of [
      { abilityId: "blink", kind: "MAX_USES", amount: 3 },
      { abilityId: "blink", kind: "COST", amount: 2 },
      { abilityId: "blink", kind: "COOLDOWN", amount: 4, unit: "MINUTE" },
      { abilityId: "blink", kind: "PROHIBITED" },
    ]) expect(AbilityLimitValueV0Schema.safeParse(value).success).toBe(true);
    for (const value of [
      { abilityId: "blink", kind: "MAX_USES" },
      { abilityId: "blink", kind: "COOLDOWN", amount: 4 },
      { abilityId: "blink", kind: "COST", amount: 2, unit: "MINUTE" },
      { abilityId: "blink", kind: "PROHIBITED", amount: 1 },
    ]) expect(AbilityLimitValueV0Schema.safeParse(value).success).toBe(false);
    expect(OwnershipValueV0Schema.safeParse({ ownerEntityId: " owner " }).success).toBe(false);
    expect(AbilityLimitValueV0Schema.safeParse({ abilityId: " blink ", kind: "PROHIBITED" }).success).toBe(false);
  });

  it("requires exact registry metadata and unique code-derived entries", () => {
    const entry = {
      predicateSchemaId: "m1.scalar.number",
      predicateSchemaVersion: 0,
      semanticRole: "SCALAR_MEASURE",
      supportedProfiles: ["OPERATE"],
      supportedClosureComponents: ["COST"],
      supportedOperators: ["EQ"],
      rendererId: "renderer.scalar.v0",
      parserVersion: "parser.scalar.v0",
      rendererVersion: "renderer.scalar.v0",
      forbiddenVersion: "forbidden.scalar.v0",
      comparatorVersion: "comparator.scalar.v0",
      behaviorCoverageHash: HASH,
      behaviorManifestHash: HASH,
      derivationId: "derivation.scalar.v0",
      claimSchemaId: "claim.scalar",
      claimSchemaVersion: 0,
      deltaSchemaId: "delta.scalar",
      deltaSchemaVersion: 0,
      matcherVersion: "matcher.scalar.v0",
      matcherKind: "TYPED_COMPARATOR",
    };
    const snapshot = {
      registryVersion: "surface-registry-v0",
      registryHash: HASH,
      entries: [entry],
      validationCoverage: {
        supportedPredicateSchemas: ["m1.scalar.number@0"],
        supportedRuleOperators: ["EQ"],
        supportedRuleSubjectKinds: ["ENTITY", "ROLE"],
        supportedBindingSchemaVersions: ["binding-v1"],
        supportedClaimTypes: ["claim.scalar@0"],
        validatorSetVersion: "surface-validator-v0",
      },
    };
    expect(SurfaceProjectionRegistrySnapshotV0Schema.safeParse(snapshot).success).toBe(true);
    expect(SurfaceProjectionRegistrySnapshotV0Schema.safeParse({ ...snapshot, entries: [entry, entry] }).success).toBe(false);
    expect(SurfaceProjectionRegistrySnapshotV0Schema.safeParse({ ...snapshot, entries: [{ ...entry, supportedClosureComponents: ["COST", "COST"] }] }).success).toBe(false);
    expect(SurfaceProjectionRegistrySnapshotV0Schema.safeParse({ ...snapshot, extra: true }).success).toBe(false);
  });

  it("requires hashed profile closure coverage to reference real canonical atoms", () => {
    const coverage = {
      closureHash: HASH,
      payload: {
        targetAtomRef: { kind: "FACT", factId: "fact-1", revision: 1 },
        profile: "CONSTRAIN",
        closureVersion: "profile-closure-v0",
        coverage: [{
          component: "CANON_RULE",
          atomRefs: [{ kind: "FACT", factId: "fact-1", revision: 1 }],
        }],
      },
    };
    expect(ProfileClosureProofV0Schema.safeParse(coverage).success).toBe(true);
    expect(ProfileClosureProofV0Schema.safeParse({ ...coverage, payload: { ...coverage.payload, coverage: [{ component: "CANON_RULE", atomRefs: [] }] } }).success).toBe(false);
    expect(ProfileClosureProofV0Schema.safeParse({ ...coverage, payload: { ...coverage.payload, coverage: [...coverage.payload.coverage, ...coverage.payload.coverage] } }).success).toBe(false);
    expect(SafeHintDerivationAuthorityV0Schema.safeParse({ authorityHash: HASH, registryVersion: "safe-hint-derivations-v0", derivationIds: ["safe-hint-v0"] }).success).toBe(true);
    expect(SafeHintDerivationAuthorityV0Schema.safeParse({ authorityHash: HASH, registryVersion: "safe-hint-derivations-v0", derivationIds: ["safe-hint-v0", "safe-hint-v0"] }).success).toBe(false);
    const beliefEvidence = {
      revisionRef: { authority: "test", artifactId: "belief-1", revision: "r1", contentHash: HASH },
      payload: {
        evidenceId: "belief-1",
        focalizerId: "character-1",
        factId: "fact-1",
        beatId: "beat-1",
        atStoryEventId: "event-1",
        predicateSchemaId: "m1.enum.status",
        predicateSchemaVersion: 0,
        believedValueHash: HASH,
        modelText: {
          text: "INACTIVE",
          sourceSpanIds: ["span-belief-1"],
          projectionPolicyHash: HASH,
          targetAudience: "PROSE_GENERATOR",
          derivationId: "projection.m1.enum.status.v0",
        },
      },
    };
    expect(PinnedBeliefEvidenceV0Schema.safeParse(beliefEvidence).success).toBe(true);
    expect(PinnedBeliefEvidenceV0Schema.safeParse({ ...beliefEvidence, revisionRef: { ...beliefEvidence.revisionRef, artifactId: "other" } }).success).toBe(false);
    expect(PinnedBeliefEvidenceV0Schema.safeParse({ ...beliefEvidence, payload: { ...beliefEvidence.payload, rawCanonicalSpan: "span-canon" } }).success).toBe(false);
    const workLedger = {
      ledgerVersion: "surface-work-ledger-v0",
      canonical: { measurePasses: 2, measureUnits: 20, writePasses: 1, writeUnits: 10, hashPasses: 1, hashUnits: 2 },
      comparisons: { predicate: 3, sort: 4 },
      task8: { auditCalls: 1, auditUnits: 5, aggregateCalls: 1, aggregateUnits: 6 },
      receiptConvergencePasses: 2,
      authorityOperations: 7,
    };
    expect(SurfaceProjectionWorkLedgerV0Schema.safeParse(workLedger).success).toBe(true);
    expect(SurfaceProjectionWorkLedgerV0Schema.safeParse({ ...workLedger, futureCounter: 1 }).success).toBe(false);
  });

  it("rejects repaired requests and incomplete pinned authorities", () => {
    const request = {
      schemaVersion: "surface-projector-v0",
      requests: [{
        requestId: "request-1",
        atom: {
          atomHash: HASH,
          atom: {
            factId: "fact-1",
            entityId: "entity-1",
            predicateSchemaId: "m1.enum.status",
            predicateSchemaVersion: 0,
            value: "ACTIVE",
            editorialRevision: 1,
            enforcement: "CONSTRAINT",
            sourceSpanId: "span-1",
          },
        },
        profile: "PARTICIPATE",
        semanticRole: "STATUS",
        principal: "WRITER",
        audience: "PROSE_GENERATOR",
        usage: "MUST_SURFACE",
        surface: "EXPLICIT_ALLOWED",
        beatId: "beat-1",
        atStoryEventId: "event-1",
        provenanceIds: ["source-1"],
      }],
    };
    expect(SurfaceProjectionRequestSetV0Schema.safeParse(request).success).toBe(true);
    expect(SurfaceProjectionRequestSetV0Schema.safeParse({ ...request, requests: [{ ...request.requests[0], rawProse: "future secret" }] }).success).toBe(false);
    expect(SurfaceProjectionRequestSetV0Schema.safeParse({ ...request, requests: [{ ...request.requests[0], provenanceIds: ["source-1", "source-1"] }] }).success).toBe(false);
    expect(SurfaceProjectionAuthorityV0Schema.safeParse({ expectedRegistryHash: HASH }).success).toBe(false);
    expect(UnboundDisclosureObligationV0Schema.safeParse({
      obligationId: "disclosure-1",
      atomRef: { kind: "FACT", factId: "fact-1", revision: 1 },
      factId: "fact-1",
      effectiveAtStoryEventId: "event-1",
      eligibleScopes: [{ beatId: "beat-1", atStoryEventId: "event-1" }],
      mode: "EXPLICIT",
      nextState: "EXPLICIT",
      baseReaderStateRevision: { authority: "test", artifactId: "reader", revision: "r1", contentHash: HASH },
      manuscriptSnapshotRevision: { authority: "test", artifactId: "manuscript", revision: "r1", contentHash: HASH },
      disclosurePolicyAuthorityRevision: { authority: "test", artifactId: "policy", revision: "r1", contentHash: HASH },
      timingBasis: { kind: "EVENT", eventId: "event-1" },
      deltaSchemaId: "delta.m1.enum.status",
      deltaSchemaVersion: 0,
    }).success).toBe(true);
    expect(UnboundDisclosureObligationV0Schema.safeParse({
      obligationId: "disclosure-1",
      atomRef: { kind: "FACT", factId: "other", revision: 1 },
      factId: "fact-1",
      effectiveAtStoryEventId: "event-1",
      eligibleScopes: [{ beatId: "beat-1", atStoryEventId: "event-1" }],
      mode: "EXPLICIT",
      nextState: "EXPLICIT",
      baseReaderStateRevision: { authority: "test", artifactId: "reader", revision: "r1", contentHash: HASH },
      manuscriptSnapshotRevision: { authority: "test", artifactId: "manuscript", revision: "r1", contentHash: HASH },
      disclosurePolicyAuthorityRevision: { authority: "test", artifactId: "policy", revision: "r1", contentHash: HASH },
      timingBasis: { kind: "EVENT", eventId: "event-1" },
      deltaSchemaId: "delta.m1.enum.status",
      deltaSchemaVersion: 0,
    }).success).toBe(false);
  });
});
