import { describe, expect, it } from "vitest";

import type {
  Sha256,
  ValidationContextPayload,
  ValidatorCompletion,
} from "@muses/writing-contracts";

import {
  ValidationV0Error,
  buildDisclosureCandidateFactSetEnvelopeV0,
  buildDisclosureDeltaAttestationV0,
  buildDisclosureDeltaSetEnvelopeV0,
  buildDisclosureEvidenceSetEnvelopeV0,
  buildValidationAttestationV0,
  buildValidationContextEnvelopeV0,
  buildValidationPlanEnvelopeV0,
  buildValidationSupportRegistryEnvelopeV0,
  buildValidatorResultEnvelopeV0,
  verifyDisclosureDeltaAttestationV0,
  verifyDisclosureDeltaSetEnvelopeV0,
  verifyValidationAttestationForDraftV0,
  verifyValidationAttestationForDraftBytesV0,
  verifyValidationAttestationV0,
  sha256CanonicalJson,
  sha256Utf8,
} from "../index.js";

const HASH_A = `sha256:${"a".repeat(64)}` as Sha256;
const HASH_B = `sha256:${"b".repeat(64)}` as Sha256;
const HASH_C = `sha256:${"c".repeat(64)}` as Sha256;
const DRAFT_TEXT = "冻结正文\n";
const DRAFT_HASH = sha256Utf8(DRAFT_TEXT);

function revision(artifactId: string, revisionId = "r1") {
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

function expectCode(action: () => unknown, code: string): void {
  try {
    action();
    throw new Error("Expected action to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationV0Error);
    expect((error as ValidationV0Error).code).toBe(code);
  }
}

function supportRegistry() {
  return buildValidationSupportRegistryEnvelopeV0({
    registryVersion: "support-v0",
    claimSchemas: [{ claimSchemaId: "claim.scalar", claimSchemaVersion: 0 }],
    claimMatchers: [{
      claimSchemaId: "claim.scalar",
      claimSchemaVersion: 0,
      matcherVersion: "matcher-v0",
      matcherKinds: ["TYPED_COMPARATOR"],
    }],
    expectedStateDeltaSchemas: [{ schemaId: "state.scalar", schemaVersion: 0 }],
  });
}

function validationContext(): ValidationContextPayload {
  return {
    schemaVersion: "m1-v0",
    executionContextId: HASH_A,
    beats: [],
    canonicalAtoms: [],
    ruleEvaluationBindings: [],
    effectiveProseConstraints: [],
    safeHints: [],
    claimValidationObligations: [],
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
    eventOrderSnapshotRevision: revision("snapshot-1"),
  };
}

function validationFixture(blocking = false) {
  const registry = supportRegistry();
  const context = buildValidationContextEnvelopeV0(
    validationContext(),
    registry,
    registry.registryHash,
  );
  const plan = buildValidationPlanEnvelopeV0({
    validatorSetVersion: "validators-v1",
    validationSubjectHash: context.validationSubjectHash,
    requiredValidators: [
      {
        validatorId: "canon",
        validatorVersion: "canon-v1",
        policyVersion: "policy-v1",
        immutableInputHash: HASH_B,
      },
      {
        validatorId: "length",
        validatorVersion: "length-v1",
        policyVersion: "policy-v1",
        immutableInputHash: HASH_C,
      },
    ],
  }, context);
  const results = [
    buildValidatorResultEnvelopeV0({
      validatorId: "canon",
      validatorVersion: "canon-v1",
      policyVersion: "policy-v1",
      immutableInputHash: HASH_B,
      valid: !blocking,
      blockingViolations: blocking
        ? [{ code: "CANON_CONFLICT", evidenceSpans: ["span-1"], overridePolicy: "NEVER" }]
        : [],
    }),
    buildValidatorResultEnvelopeV0({
      validatorId: "length",
      validatorVersion: "length-v1",
      policyVersion: "policy-v1",
      immutableInputHash: HASH_C,
      valid: true,
      blockingViolations: [],
    }),
  ] as const;
  const identity = {
    artifactId: "draft-1",
    draftContentHash: DRAFT_HASH,
    executionContextId: HASH_A,
    sourceBundleHash: HASH_C,
    sourceAgentContextId: HASH_A,
    producerContextHash: HASH_B,
  };
  const completions: ValidatorCompletion[] = plan.payload.requiredValidators.map((item) => {
    const result = results.find((entry) => entry.payload.validatorId === item.validatorId)!;
    return {
      ...item,
      validationPlanHash: plan.validationPlanHash,
      artifactId: identity.artifactId,
      draftContentHash: identity.draftContentHash,
      bundleHash: identity.sourceBundleHash,
      agentContextId: identity.sourceAgentContextId,
      producerContextHash: identity.producerContextHash,
      resultPayloadHash: result.resultPayloadHash,
    };
  });
  const authority = {
    validationContext: context,
    supportRegistry: registry,
    expectedSupportRegistryHash: registry.registryHash,
    validationPlan: plan,
    boundDraftIdentity: identity,
    completions,
    results,
    expectedValidationPolicyVersion: "validation-v1",
  };
  const attestation = buildValidationAttestationV0("attestation-1", authority);
  return { registry, context, plan, results, identity, completions, authority, attestation };
}

describe("M1 frozen validation", () => {
  it("fails closed on unknown claim, matcher, and expected-delta schemas", () => {
    const registry = supportRegistry();
    const unknownClaim = validationContext();
    unknownClaim.claimMatcherRegistry = [{
      claimSchemaId: "claim.unknown",
      claimSchemaVersion: 0,
      matcherVersion: "matcher-v0",
      matcherKind: "TYPED_COMPARATOR",
      matcherPayload: {},
    }];
    expectCode(
      () => buildValidationContextEnvelopeV0(unknownClaim, registry, registry.registryHash),
      "UNVALIDATED_HARD_CLAIM",
    );

    const unknownMatcher = validationContext();
    unknownMatcher.claimMatcherRegistry = [{
      claimSchemaId: "claim.scalar",
      claimSchemaVersion: 0,
      matcherVersion: "matcher-v0",
      matcherKind: "TOKEN_SET",
      matcherPayload: {},
    }];
    expectCode(
      () => buildValidationContextEnvelopeV0(unknownMatcher, registry, registry.registryHash),
      "UNVALIDATED_HARD_CLAIM",
    );

    const unknownDelta = validationContext();
    unknownDelta.beats = [{
      beatId: "beat-1",
      required: true,
      dependency: { kind: "BOUND", codexUseIds: ["use-1"] },
      intent: "advance",
      orderAfter: [],
      proofCriteria: [{
        criterionId: "criterion-1",
        claimSchemaId: "claim.scalar",
        claimSchemaVersion: 0,
        expected: true,
      }],
      expectedStateDeltaIds: ["delta-1"],
    }];
    unknownDelta.expectedStateDeltas = [{
      deltaId: "delta-1",
      schemaId: "state.unknown",
      schemaVersion: 0,
      payload: {},
    }];
    expectCode(
      () => buildValidationContextEnvelopeV0(unknownDelta, registry, registry.registryHash),
      "UNSUPPORTED_CANON_CONSTRAINT",
    );
  });

  it("requires the exact externally pinned support registry and complete deltas", () => {
    const registry = supportRegistry();
    expectCode(
      () => buildValidationContextEnvelopeV0(validationContext(), registry, HASH_C),
      "STALE_CONTEXT",
    );
    const incomplete = validationContext();
    incomplete.expectedStateDeltas = [{
      deltaId: "orphan",
      schemaId: "state.scalar",
      schemaVersion: 0,
      payload: {},
    }];
    expectCode(
      () => buildValidationContextEnvelopeV0(incomplete, registry, registry.registryHash),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
  });

  it("enforces completion bijection and canonical UTF-8 order stability", () => {
    const fixture = validationFixture();
    const reordered = {
      ...fixture.authority,
      completions: [...fixture.completions].reverse(),
      results: [...fixture.results].reverse(),
    };
    const second = buildValidationAttestationV0("attestation-2", reordered);
    expect(second.completionSetHash).toBe(fixture.attestation.completionSetHash);
    expect(second.resultHash).toBe(fixture.attestation.resultHash);

    expectCode(
      () => buildValidationAttestationV0("missing", {
        ...fixture.authority,
        completions: fixture.completions.slice(0, 1),
      }),
      "VALIDATION_PLAN_INCOMPLETE",
    );
    expectCode(
      () => buildValidationAttestationV0("duplicate", {
        ...fixture.authority,
        completions: [fixture.completions[0]!, fixture.completions[0]!],
      }),
      "VALIDATION_PLAN_INCOMPLETE",
    );
    expectCode(
      () => buildValidationAttestationV0("extra", {
        ...fixture.authority,
        completions: [...fixture.completions, {
          ...fixture.completions[0]!,
          validatorId: "extra",
        }],
      }),
      "VALIDATION_PLAN_INCOMPLETE",
    );
  });

  it.each([
    ["validatorVersion", "wrong"],
    ["policyVersion", "wrong"],
    ["validationPlanHash", HASH_A],
    ["immutableInputHash", HASH_A],
    ["artifactId", "wrong"],
    ["draftContentHash", HASH_A],
    ["bundleHash", HASH_A],
    ["agentContextId", HASH_B],
    ["producerContextHash", HASH_C],
  ] as const)("rejects completion identity drift in %s", (field, value) => {
    const fixture = validationFixture();
    const completions = clone(fixture.completions);
    completions[0] = { ...completions[0]!, [field]: value };
    expectCode(
      () => buildValidationAttestationV0("drift", { ...fixture.authority, completions }),
      "VALIDATOR_COMPLETION_MISMATCH",
    );
  });

  it("derives resultHash and blocking count without a skip override", () => {
    const fixture = validationFixture(true);
    expect(fixture.attestation.blockingViolationCount).toBe(1);
    expect(Object.isFrozen(fixture.attestation)).toBe(true);
    expect(Object.isFrozen(fixture.results[0]!.payload.blockingViolations)).toBe(true);
    expectCode(
      () => verifyValidationAttestationV0(
        { ...fixture.attestation, blockingViolationCount: 0 },
        fixture.authority,
      ),
      "VALIDATOR_COMPLETION_MISMATCH",
    );
    expectCode(
      () => verifyValidationAttestationV0(
        { ...fixture.attestation, resultHash: HASH_A },
        fixture.authority,
      ),
      "VALIDATOR_COMPLETION_MISMATCH",
    );
  });

  it("invalidates an attestation after any draft-byte or producer drift", () => {
    const fixture = validationFixture();
    expectCode(
      () => verifyValidationAttestationForDraftV0(fixture.attestation, {
        ...fixture.identity,
        draftContentHash: HASH_C,
      }),
      "STALE_CONTEXT",
    );
    expectCode(
      () => verifyValidationAttestationForDraftV0(fixture.attestation, {
        ...fixture.identity,
        producerContextHash: HASH_C,
      }),
      "STALE_CONTEXT",
    );
    expect(verifyValidationAttestationForDraftBytesV0(
      fixture.attestation,
      DRAFT_TEXT,
    ).attestationId).toBe(fixture.attestation.attestationId);
    expectCode(
      () => verifyValidationAttestationForDraftBytesV0(
        fixture.attestation,
        `${DRAFT_TEXT} `,
      ),
      "STALE_CONTEXT",
    );
  });

  it("rejects accessors, repair, and inputs beyond deterministic bounds", () => {
    const registry = supportRegistry();
    const accessor = validationContext() as ValidationContextPayload & { trap?: string };
    Object.defineProperty(accessor, "trap", { enumerable: true, get: () => "boom" });
    expectCode(
      () => buildValidationContextEnvelopeV0(accessor, registry, registry.registryHash),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    const repaired = validationContext();
    repaired.schemaVersion = " m1-v0 ";
    expectCode(
      () => buildValidationContextEnvelopeV0(repaired, registry, registry.registryHash),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    const wide = validationContext();
    wide.safeHints = new Array(10_001).fill(null);
    expectCode(
      () => buildValidationContextEnvelopeV0(wide, registry, registry.registryHash),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
  });
});

function disclosureFixture(state: "UNREVEALED" | "HINTED" | "EXPLICIT" = "UNREVEALED") {
  const validation = validationFixture();
  const manuscriptSnapshotRevision = revision("snapshot-1");
  const readerStatePayload = {
    manuscriptSnapshotRevision,
    factId: "fact-1",
    state,
    evidenceSpanRefs: [],
  };
  const readerStateRevision = {
    ...revision("reader-state-fact-1"),
    contentHash: sha256CanonicalJson(readerStatePayload),
  };
  const evidenceRef = revision("evidence-1");
  const candidates = buildDisclosureCandidateFactSetEnvelopeV0({
    manuscriptSnapshotRevision,
    candidates: [{
      factId: "fact-1",
      readerState: {
        readerStateRevision,
        payload: readerStatePayload,
      },
    }],
  });
  const evidence = buildDisclosureEvidenceSetEnvelopeV0({
    artifactId: validation.identity.artifactId,
    draftContentHash: validation.identity.draftContentHash,
    evidenceSpanRefs: [evidenceRef],
  });
  const payload = {
    artifactId: validation.identity.artifactId,
    draftContentHash: validation.identity.draftContentHash,
    manuscriptSnapshotRevision,
    deltas: [{
      factId: "fact-1",
      mode: "HINT" as const,
      evidenceSpanRefs: [evidenceRef],
      baseReaderStateRevision: readerStateRevision,
      nextState: "HINTED" as const,
    }],
    candidateFactSetHash: candidates.candidateFactSetHash,
    evidenceSetHash: evidence.evidenceSetHash,
    extractionPolicyVersion: "extract-v1",
  };
  const deltaSet = state === "EXPLICIT"
    ? undefined
    : buildDisclosureDeltaSetEnvelopeV0(
        payload,
        candidates,
        evidence,
        candidates.candidateFactSetHash,
        evidence.evidenceSetHash,
      );
  return { validation, candidates, evidence, payload, deltaSet, readerStateRevision };
}

describe("M1 disclosure delta proof", () => {
  it("accepts an explicit empty proof while binding full candidate/evidence sets", () => {
    const fixture = disclosureFixture();
    const empty = buildDisclosureDeltaSetEnvelopeV0(
      { ...fixture.payload, deltas: [] },
      fixture.candidates,
      fixture.evidence,
      fixture.candidates.candidateFactSetHash,
      fixture.evidence.evidenceSetHash,
    );
    expect(empty.payload.deltas).toEqual([]);
    expect(empty.payload.candidateFactSetHash).toBe(fixture.candidates.candidateFactSetHash);
    expect(Object.isFrozen(empty.payload)).toBe(true);

    const emptyCandidates = buildDisclosureCandidateFactSetEnvelopeV0({
      manuscriptSnapshotRevision: fixture.payload.manuscriptSnapshotRevision,
      candidates: [],
    });
    const emptyEvidence = buildDisclosureEvidenceSetEnvelopeV0({
      artifactId: fixture.validation.identity.artifactId,
      draftContentHash: fixture.validation.identity.draftContentHash,
      evidenceSpanRefs: [],
    });
    expect(buildDisclosureDeltaSetEnvelopeV0(
      {
        ...fixture.payload,
        deltas: [],
        candidateFactSetHash: emptyCandidates.candidateFactSetHash,
        evidenceSetHash: emptyEvidence.evidenceSetHash,
      },
      emptyCandidates,
      emptyEvidence,
      emptyCandidates.candidateFactSetHash,
      emptyEvidence.evidenceSetHash,
    ).payload.deltas).toEqual([]);
  });

  it("rejects incomplete candidates, evidence drift, stale bases, and state regression", () => {
    const fixture = disclosureFixture();
    const incompleteReaderState = {
      manuscriptSnapshotRevision: fixture.payload.manuscriptSnapshotRevision,
      factId: "fact-2",
      state: "UNREVEALED" as const,
      evidenceSpanRefs: [],
    };
    const incompleteCandidates = buildDisclosureCandidateFactSetEnvelopeV0({
      manuscriptSnapshotRevision: fixture.payload.manuscriptSnapshotRevision,
      candidates: [{
        factId: "fact-2",
        readerState: {
          readerStateRevision: {
            ...revision("reader-state-fact-2"),
            contentHash: sha256CanonicalJson(incompleteReaderState),
          },
          payload: incompleteReaderState,
        },
      }],
    });
    expectCode(
      () => verifyDisclosureDeltaSetEnvelopeV0(
        fixture.deltaSet,
        incompleteCandidates,
        fixture.evidence,
        fixture.candidates.candidateFactSetHash,
        fixture.evidence.evidenceSetHash,
      ),
      "DELTA_ATTESTATION_STALE",
    );
    expectCode(
      () => buildDisclosureDeltaSetEnvelopeV0(
        { ...fixture.payload, evidenceSetHash: HASH_C },
        fixture.candidates,
        fixture.evidence,
        fixture.candidates.candidateFactSetHash,
        fixture.evidence.evidenceSetHash,
      ),
      "DELTA_ATTESTATION_STALE",
    );
    const stale = clone(fixture.payload);
    stale.deltas[0]!.baseReaderStateRevision = revision("reader-state-fact-1", "r2");
    expectCode(
      () => buildDisclosureDeltaSetEnvelopeV0(
        stale,
        fixture.candidates,
        fixture.evidence,
        fixture.candidates.candidateFactSetHash,
        fixture.evidence.evidenceSetHash,
      ),
      "DELTA_ATTESTATION_STALE",
    );
    const explicit = disclosureFixture("EXPLICIT");
    expectCode(
      () => buildDisclosureDeltaSetEnvelopeV0(
        explicit.payload,
        explicit.candidates,
        explicit.evidence,
        explicit.candidates.candidateFactSetHash,
        explicit.evidence.evidenceSetHash,
      ),
      "DELTA_ATTESTATION_STALE",
    );
  });

  it("binds delta attestation to exact validation, draft, execution, and versions", () => {
    const fixture = disclosureFixture();
    const authority = {
      validationAttestation: fixture.validation.attestation,
      validationAuthority: fixture.validation.authority,
      deltaSet: fixture.deltaSet!,
      candidateSet: fixture.candidates,
      evidenceSet: fixture.evidence,
      expectedCandidateFactSetHash: fixture.candidates.candidateFactSetHash,
      expectedEvidenceSetHash: fixture.evidence.evidenceSetHash,
      executionContextId: fixture.validation.identity.executionContextId,
      expectedExtractorVersion: "extractor-v1",
      expectedDisclosureReducerVersion: "reducer-v1",
    };
    const attestation = buildDisclosureDeltaAttestationV0(authority);
    expect(attestation.validationAttestationId).toBe(fixture.validation.attestation.attestationId);
    expectCode(
      () => verifyDisclosureDeltaAttestationV0(
        { ...attestation, extractorVersion: "extractor-v2" },
        authority,
      ),
      "DELTA_ATTESTATION_STALE",
    );
    expectCode(
      () => verifyDisclosureDeltaAttestationV0(
        { ...attestation, draftContentHash: HASH_C },
        authority,
      ),
      "DELTA_ATTESTATION_STALE",
    );
  });

  it("does not allow a blocking validation result to authorize disclosure", () => {
    const fixture = disclosureFixture();
    const blocked = validationFixture(true);
    expectCode(
      () => buildDisclosureDeltaAttestationV0({
        validationAttestation: blocked.attestation,
        validationAuthority: blocked.authority,
        deltaSet: fixture.deltaSet!,
        candidateSet: fixture.candidates,
        evidenceSet: fixture.evidence,
        expectedCandidateFactSetHash: fixture.candidates.candidateFactSetHash,
        expectedEvidenceSetHash: fixture.evidence.evidenceSetHash,
        executionContextId: blocked.identity.executionContextId,
        expectedExtractorVersion: "extractor-v1",
        expectedDisclosureReducerVersion: "reducer-v1",
      }),
      "VALIDATOR_COMPLETION_MISMATCH",
    );
  });
});
