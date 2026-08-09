import { describe, expect, it } from "vitest";

import {
  ClaimValidationObligationSchema,
  BeatProofValidationObligationSchema,
  DisclosureDeltaSetPayloadV0Schema,
  DisclosureDeltaV0Schema,
  EventOrderAuthorityV0Schema,
  ExpectedStateDeltaV0Schema,
  FrozenClaimMatcherSchema,
  ValidationAttestationSchema,
  ValidationContextPayloadSchema,
  ValidationSupportRegistryPayloadV0Schema,
  ValidatorResultPayloadV0Schema,
} from "./index.js";

const HASH = `sha256:${"a".repeat(64)}`;
const REVISION = {
  authority: "test",
  artifactId: "snapshot-1",
  revision: "r1",
  contentHash: HASH,
};

describe("Milestone 1 validation contracts", () => {
  it("requires every nonempty beat-proof obligation to carry an exact atomRef", () => {
    const obligation = {
      obligationId: "proof-1", beatId: "beat-1", criterionId: "criterion-1",
      expected: 10,
      claimMatcherRef: { claimSchemaId: "claim.m1.scalar.number", claimSchemaVersion: 0, matcherVersion: "matcher.m1.scalar.number.v0" },
    };
    expect(BeatProofValidationObligationSchema.safeParse(obligation).success).toBe(false);
    expect(BeatProofValidationObligationSchema.safeParse({
      ...obligation, atomRef: { kind: "FACT", factId: "fact-1", revision: 1 },
    }).success).toBe(true);
  });
  it("defines exact frozen claim matcher and audience-bound obligations", () => {
    expect(FrozenClaimMatcherSchema.safeParse({
      claimSchemaId: "claim.scalar",
      claimSchemaVersion: 0,
      matcherVersion: "matcher-v0",
      matcherKind: "TYPED_COMPARATOR",
      matcherPayload: { operator: "EQ" },
    }).success).toBe(true);
    expect(FrozenClaimMatcherSchema.safeParse({
      claimSchemaId: "claim.scalar",
      claimSchemaVersion: 0,
      matcherVersion: "matcher-v0",
      matcherKind: "UNKNOWN",
      matcherPayload: null,
    }).success).toBe(false);
    expect(ClaimValidationObligationSchema.safeParse({
      obligationId: "obligation-1",
      usage: "MUST_SURFACE",
      surface: "EXPLICIT_ALLOWED",
      allowedHintIds: [],
      forbiddenClaims: [{
        text: "forbidden",
        sourceSpanIds: ["span-1"],
        projectionPolicyHash: HASH,
        targetAudience: "AUDITOR",
        derivationId: "derivation-1",
      }],
      claimMatcherRefs: [],
    }).success).toBe(false);
  });

  it("uses the strict typed ExpectedStateDeltaV0 envelope", () => {
    expect(ExpectedStateDeltaV0Schema.safeParse({
      deltaId: "delta-1",
      schemaId: "state.scalar",
      schemaVersion: 0,
      payload: { next: 3 },
    }).success).toBe(true);
    expect(ExpectedStateDeltaV0Schema.safeParse({
      deltaId: "delta-1",
      schemaId: "state.scalar",
      schemaVersion: 0,
      payload: {},
      untypedKind: "legacy",
    }).success).toBe(false);
  });

  it("keeps validation context and attestations strict", () => {
    const context = {
      schemaVersion: "m1-v0",
      executionContextId: HASH,
      beats: [],
      canonicalAtoms: [],
      ruleEvaluationBindings: [],
      effectiveProseConstraints: [],
      safeHints: [],
      claimValidationObligations: [],
      beatProofValidationObligations: [],
      claimMatcherRegistry: [],
      surfaceEvidence: [],
      expectedStateDeltas: [],
      lengthContract: {
        target: 100,
        minAcceptable: 85,
        metric: "CJK_CONTENT_CHARS",
        includePunctuation: true,
        countingPolicyVersion: "count-v1",
      },
      characterKnowledgeInputs: [],
      disclosurePolicies: [],
      readerDisclosureStates: [],
      eventOrderSnapshotRevision: REVISION,
    };
    expect(ValidationContextPayloadSchema.safeParse(context).success).toBe(true);
    expect(ValidationContextPayloadSchema.safeParse({ ...context, currentLedger: {} }).success).toBe(false);
    expect(ValidationContextPayloadSchema.safeParse({
      ...context,
      schemaVersion: "界".repeat(6_000),
    }).success).toBe(false);

    const attestation = {
      attestationId: "attestation-1",
      artifactId: "draft-1",
      draftContentHash: HASH,
      bundleHash: HASH,
      executionContextId: HASH,
      agentContextId: HASH,
      producerContextHash: HASH,
      validationPlanHash: HASH,
      completionSetHash: HASH,
      validationPolicyVersion: "validation-v1",
      resultHash: HASH,
      blockingViolationCount: 0,
    };
    expect(ValidationAttestationSchema.safeParse(attestation).success).toBe(true);
    expect(ValidationAttestationSchema.safeParse({ ...attestation, skipBlocking: true }).success).toBe(false);
  });

  it("pins rule-binding and subject execution support when declared", () => {
    const registry = {
      registryVersion: "support-v0",
      claimSchemas: [],
      claimMatchers: [],
      expectedStateDeltaSchemas: [],
      supportedBindingSchemaVersions: ["binding-v1"],
      supportedRuleSubjectKinds: ["ENTITY", "ROLE"],
    };
    expect(ValidationSupportRegistryPayloadV0Schema.safeParse(registry).success).toBe(true);
    expect(ValidationSupportRegistryPayloadV0Schema.safeParse({
      ...registry,
      supportedBindingSchemaVersions: ["binding-v1", "binding-v1"],
    }).success).toBe(false);
    expect(ValidationSupportRegistryPayloadV0Schema.safeParse({
      ...registry,
      supportedRuleSubjectKinds: ["ENTITY", "ENTITY"],
    }).success).toBe(false);
    expect(ValidationSupportRegistryPayloadV0Schema.safeParse({
      ...registry,
      supportedRuleSubjectKinds: ["ROLE", "ENTITY"],
    }).success).toBe(false);
    expect(ValidationSupportRegistryPayloadV0Schema.safeParse({
      ...registry,
      supportedRuleSubjectKinds: [],
    }).success).toBe(false);
  });

  it("defines a strict contiguous frozen event-order authority", () => {
    const authority = {
      revision: REVISION,
      orderedEvents: [
        { eventId: "event-1", index: 0 },
        { eventId: "event-2", index: 1 },
      ],
    };
    expect(EventOrderAuthorityV0Schema.safeParse(authority).success).toBe(true);
    expect(EventOrderAuthorityV0Schema.safeParse({
      ...authority,
      orderedEvents: [{ eventId: "event-1", index: 1 }],
    }).success).toBe(false);
    expect(EventOrderAuthorityV0Schema.safeParse({
      ...authority,
      orderedEvents: [authority.orderedEvents[0], authority.orderedEvents[0]],
    }).success).toBe(false);
  });

  it("requires result validity to follow the frozen blocking payload", () => {
    const result = {
      validatorId: "canon",
      validatorVersion: "1",
      policyVersion: "1",
      immutableInputHash: HASH,
      valid: false,
      blockingViolations: [{
        code: "CANON_CONFLICT",
        evidenceSpans: ["span-1"],
        overridePolicy: "NEVER",
      }],
    };
    expect(ValidatorResultPayloadV0Schema.safeParse(result).success).toBe(true);
    expect(ValidatorResultPayloadV0Schema.safeParse({ ...result, valid: true }).success).toBe(false);
    expect(ValidatorResultPayloadV0Schema.safeParse({ ...result, craftScore: 0.9 }).success).toBe(false);
  });

  it("enforces typed monotone disclosure shapes and explicit empty proofs", () => {
    expect(DisclosureDeltaV0Schema.safeParse({
      factId: "fact-1",
      mode: "HINT",
      evidenceSpanRefs: [REVISION],
      baseReaderStateRevision: REVISION,
      nextState: "EXPLICIT",
    }).success).toBe(false);
    expect(DisclosureDeltaSetPayloadV0Schema.safeParse({
      artifactId: "draft-1",
      draftContentHash: HASH,
      manuscriptSnapshotRevision: REVISION,
      deltas: [],
      candidateFactSetHash: HASH,
      evidenceSetHash: HASH,
      extractionPolicyVersion: "extract-v1",
    }).success).toBe(true);
  });
});
