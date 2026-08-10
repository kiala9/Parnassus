import { describe, expect, it, vi } from "vitest";

import type {
  ProjectedText,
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
  executeImmutableValidatorV0,
  evaluateScalarDraftEvidenceV0,
  evaluateBoundScalarDraftEvidenceV0,
  extractScalarDraftClaimEvidenceV0,
  verifyDisclosureDeltaAttestationV0,
  verifyDisclosureDeltaSetEnvelopeV0,
  verifyValidationAttestationForDraftV0,
  verifyValidationAttestationForDraftBytesV0,
  verifyValidationAttestationV0,
  verifyValidationPlanEnvelopeV0,
  sha256CanonicalJson,
  sha256Utf8,
} from "../index.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";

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

function projectedText(value: string): ProjectedText<"PROSE_GENERATOR"> {
  return {
    text: value,
    sourceSpanIds: ["span-1"],
    projectionPolicyHash: HASH_A,
    targetAudience: "PROSE_GENERATOR",
    derivationId: "renderer-v1",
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
    supportedBindingSchemaVersions: ["binding-v1"],
    supportedRuleSubjectKinds: ["ENTITY", "ROLE"],
  });
}

function eventOrderAuthority(eventIds: readonly string[] = ["event-1"]) {
  const orderedEvents = eventIds.map((eventId, index) => ({ eventId, index }));
  return {
    revision: {
      ...revision("snapshot-1"),
      contentHash: sha256CanonicalJson(orderedEvents),
    },
    orderedEvents,
  };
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
    eventOrderSnapshotRevision: eventOrderAuthority().revision,
  };
}

function scalarExecutorContext(): ValidationContextPayload {
  const registry = surfaceProjectionRegistrySnapshotV0().entries.find((entry) =>
    entry.predicateSchemaId === "m1.scalar.number")!;
  const atomRef = { kind: "FACT" as const, factId: "fact-scalar-executor", revision: 1 };
  const text = (value: string) => ({
    text: value, sourceSpanIds: ["span-scalar"], projectionPolicyHash: HASH_A,
    targetAudience: "PROSE_GENERATOR" as const, derivationId: registry.derivationId,
  });
  return {
    ...validationContext(),
    schemaVersion: "validation-context-v0",
    beats: [{
      beatId: "beat-scalar", required: true,
      dependency: { kind: "BOUND", codexUseIds: ["use-scalar"] },
      intent: "State the ceiling", orderAfter: [],
      proofCriteria: [{
        criterionId: "proof-scalar", claimSchemaId: registry.claimSchemaId,
        claimSchemaVersion: registry.claimSchemaVersion, expected: 10,
      }],
      expectedStateDeltaIds: [],
    }],
    canonicalAtoms: [{
      factId: atomRef.factId, entityId: "entity-scalar", predicateSchemaId: "m1.scalar.number",
      predicateSchemaVersion: 0, value: 10, editorialRevision: 1,
      enforcement: "CONSTRAINT", sourceSpanId: "span-scalar",
    }],
    effectiveProseConstraints: [{
      atomRef, entityId: "entity-scalar", projectionAudience: "PROSE_GENERATOR",
      usage: "MUST_CONSTRAIN", writerView: "FULL_VALUE", surface: "EXPLICIT_ALLOWED",
      surfaceEvidence: { kind: "NONE" }, knowledgeByScope: [],
      modelPayload: {
        entityLabel: text("天演外挂"), predicate: text("SCALAR_MEASURE"),
        value: text("10"), instruction: text("Preserve the exact scalar ceiling."),
      },
    }],
    claimValidationObligations: [{
      obligationId: "claim-scalar", atomRef, usage: "MUST_CONSTRAIN", surface: "EXPLICIT_ALLOWED",
      allowedHintIds: [], forbiddenClaims: [], claimMatcherRefs: [{
        claimSchemaId: registry.claimSchemaId, claimSchemaVersion: registry.claimSchemaVersion,
        matcherVersion: registry.matcherVersion,
      }],
    }],
    beatProofValidationObligations: [{
      obligationId: "beat-proof-scalar", beatId: "beat-scalar", criterionId: "proof-scalar",
      atomRef, expected: 10, claimMatcherRef: {
        claimSchemaId: registry.claimSchemaId, claimSchemaVersion: registry.claimSchemaVersion,
        matcherVersion: registry.matcherVersion,
      },
    }],
    claimMatcherRegistry: [{
      claimSchemaId: registry.claimSchemaId, claimSchemaVersion: registry.claimSchemaVersion,
      matcherVersion: registry.matcherVersion, matcherKind: "TYPED_COMPARATOR",
      matcherPayload: {
        predicateSchemaId: registry.predicateSchemaId,
        predicateSchemaVersion: registry.predicateSchemaVersion,
        comparatorVersion: registry.comparatorVersion,
        behaviorManifestHash: registry.behaviorManifestHash,
      },
    }],
  };
}

function buildContext(
  payload: ValidationContextPayload,
  registry = supportRegistry(),
  expectedRegistryHash = registry.registryHash,
  events = eventOrderAuthority(),
) {
  return buildValidationContextEnvelopeV0(
    payload,
    registry,
    expectedRegistryHash,
    events,
    events.revision,
  );
}

function bindBeatProofObligations(payload: ValidationContextPayload): void {
  if (payload.canonicalAtoms.length === 0) payload.canonicalAtoms.push({
    factId: "fact-beat-proof", entityId: "entity-beat-proof",
    predicateSchemaId: "scalar", predicateSchemaVersion: 0, value: 1,
    editorialRevision: 1, enforcement: "CONSTRAINT", sourceSpanId: "span-beat-proof",
  });
  const atom = payload.canonicalAtoms[0]!;
  const atomRef = "factId" in atom
    ? { kind: "FACT" as const, factId: atom.factId, revision: atom.editorialRevision }
    : { kind: "RULE" as const, ruleId: atom.ruleId, revision: atom.editorialRevision };
  payload.beatProofValidationObligations = payload.beats.flatMap((beat) =>
    beat.proofCriteria.map((criterion) => ({
      obligationId: `beat-proof:${beat.beatId}:${criterion.criterionId}`,
      beatId: beat.beatId,
      criterionId: criterion.criterionId,
      atomRef,
      expected: criterion.expected,
      claimMatcherRef: {
        claimSchemaId: criterion.claimSchemaId,
        claimSchemaVersion: criterion.claimSchemaVersion,
        matcherVersion: "matcher-v0",
      },
    })),
  );
}

function validationFixture(blocking = false, contextPayload = validationContext()) {
  const registry = supportRegistry();
  const events = eventOrderAuthority();
  const context = buildContext(contextPayload, registry, registry.registryHash, events);
  const plan = buildValidationPlanEnvelopeV0({
    validatorSetVersion: "validators-v1",
    validationSubjectHash: context.validationSubjectHash,
    beatProofValidationObligations: [],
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
    eventOrderAuthority: events,
    expectedEventOrderRevision: events.revision,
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
  it("executes the bounded exact max-level claim grammar without accepting numeric lookalikes", () => {
    const context = scalarExecutorContext();
    const required = { validatorId: "required-surface", validatorVersion: "v0" };
    const canon = { validatorId: "scalar-canon", validatorVersion: "v0" };
    expect(executeImmutableValidatorV0(required, context, "天演外挂的最高等级是10。").valid).toBe(true);
    for (const draft of [
      "另一个实体的最高等级是10。",
      "天演外挂编号10。",
      "天演外挂的最高等级是010。",
      "天演外挂的最高等级是10.0。",
      `天演外挂${"的".repeat(129)}最高等级是10。`,
    ]) {
      expect(executeImmutableValidatorV0(required, context, draft)).toMatchObject({
        valid: false, blockingViolations: [{ code: "BEAT_MISSING" }],
      });
    }
    for (const draft of [
      "天演外挂的最高等级是9。",
      "天演外挂的最高等级是10。天演外挂的最高等级是9。",
      "天演外挂的最高等级是10。天演外挂的最高等级是10。",
    ]) {
      expect(executeImmutableValidatorV0(canon, context, draft)).toMatchObject({
        valid: false, blockingViolations: [{ code: "CANON_CONFLICT" }],
      });
    }
  });

  it("scans scalar claims linearly without repeated UTF-8 prefix measurement and preserves exact offsets", () => {
    const context = scalarExecutorContext();
    const byteLength = vi.spyOn(Buffer, "byteLength");
    const indexOf = vi.spyOn(String.prototype, "indexOf");
    try {
      const prefix = "😀前文。";
      const claim = "天演外挂的最高等级是10";
      const suffix = "。".repeat(4_000);
      const evidence = evaluateBoundScalarDraftEvidenceV0(`${prefix}${claim}${suffix}`, "天演外挂", 10);
      expect(byteLength.mock.calls.length).toBeLessThanOrEqual(4);
      expect(byteLength.mock.calls.every(([value]) => typeof value === "string" && value.length <= claim.length)).toBe(true);
      expect(indexOf.mock.calls.length).toBeLessThanOrEqual(2);
      expect(evidence.claim).toEqual({
        startCodeUnit: prefix.length,
        endCodeUnit: prefix.length + claim.length,
        startUtf8Byte: Buffer.from(prefix).byteLength,
        endUtf8Byte: Buffer.from(`${prefix}${claim}`).byteLength,
        textHash: sha256Utf8(claim),
      });
      expect(extractScalarDraftClaimEvidenceV0(context, `${prefix}${claim}${suffix}`, evidence)).toEqual(evidence.claim);
    } finally {
      byteLength.mockRestore();
      indexOf.mockRestore();
    }
  });

  it("measures the bounded scalar value window after arbitrarily long schema-valid entity labels", () => {
    const label = `实体${"长".repeat(121)}`;
    const phrase = `${label}的最高等级是`;
    const correct = evaluateBoundScalarDraftEvidenceV0(`前文。${phrase}10。`, label, 10);
    expect(correct).toMatchObject({ expectedFound: true, contradictoryFound: false });
    expect(correct.claim).toMatchObject({
      startCodeUnit: "前文。".length,
      endCodeUnit: "前文。".length + phrase.length + 2,
    });
    expect(evaluateBoundScalarDraftEvidenceV0(`${phrase}9。`, label, 10)).toMatchObject({ expectedFound: false, contradictoryFound: true });
    expect(evaluateBoundScalarDraftEvidenceV0(`其他${"长".repeat(121)}的最高等级是10。`, label, 10)).toEqual({ expectedFound: false, contradictoryFound: false });
    expect(evaluateBoundScalarDraftEvidenceV0(`${phrase}${"1".repeat(129)}。`, label, 10)).toMatchObject({ expectedFound: false, contradictoryFound: true });
  });

  it("bounds repeated-claim matcher work by one monotonic prefix lookup per claim", () => {
    const context = scalarExecutorContext();
    const unit = "天演外挂的最高等级是10。";
    const counts: number[] = [];
    for (const repetitions of [256, 512]) {
      const indexOf = vi.spyOn(String.prototype, "indexOf");
      try {
        const evidence = evaluateBoundScalarDraftEvidenceV0(unit.repeat(repetitions), "天演外挂", 10);
        expect(evidence.contradictoryFound).toBe(true);
        counts.push(indexOf.mock.calls.length);
      } finally { indexOf.mockRestore(); }
    }
    expect(counts[0]).toBeLessThanOrEqual(257);
    expect(counts[1]).toBeLessThanOrEqual(513);
    expect(counts[1]!).toBeLessThanOrEqual(counts[0]! * 2 + 1);
    expectCode(
      () => evaluateBoundScalarDraftEvidenceV0("文".repeat(4 * 1024 * 1024 + 1), "天演外挂", 10),
      "CONTEXT_WORK_LIMIT",
    );
  });

  it("requires executable pinned support for every beat proof criterion", () => {
    const registry = supportRegistry();
    const context = validationContext();
    context.beats = [{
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
      expectedStateDeltaIds: [],
    }];
    context.claimMatcherRegistry = [{
      claimSchemaId: "claim.scalar",
      claimSchemaVersion: 0,
      matcherVersion: "matcher-v0",
      matcherKind: "TYPED_COMPARATOR",
      matcherPayload: { operator: "EQ" },
    }];
    context.claimValidationObligations = [{
      obligationId: "obligation-1",
      usage: "MUST_CONSTRAIN",
      surface: "EXPLICIT_ALLOWED",
      allowedHintIds: [],
      forbiddenClaims: [],
      claimMatcherRefs: [{
        claimSchemaId: "claim.scalar",
        claimSchemaVersion: 0,
        matcherVersion: "matcher-v0",
      }],
    }];
    bindBeatProofObligations(context);
    expect(buildContext(context, registry).payload.beats).toHaveLength(1);

    const unknown = clone(context);
    unknown.beats[0]!.proofCriteria[0]!.claimSchemaId = "claim.unknown";
    expectCode(
      () => buildContext(unknown, registry),
      "UNSUPPORTED_CANON_CONSTRAINT",
    );
    const noObligation = clone(context);
    noObligation.claimValidationObligations = [];
    expectCode(
      () => buildContext(noObligation, registry),
      "UNSUPPORTED_CANON_CONSTRAINT",
    );
  });

  it("binds full beat-proof records bijectively into the context and executable plan", () => {
    const registry = supportRegistry();
    const payload = validationContext();
    payload.beats = [{
      beatId: "beat-1", required: true,
      dependency: { kind: "BOUND", codexUseIds: ["use-1"] },
      intent: "advance", orderAfter: [],
      proofCriteria: [{
        criterionId: "criterion-1", claimSchemaId: "claim.scalar",
        claimSchemaVersion: 0, expected: { operator: "EQ", value: true },
      }],
      expectedStateDeltaIds: [],
    }];
    payload.claimMatcherRegistry = [{
      claimSchemaId: "claim.scalar", claimSchemaVersion: 0,
      matcherVersion: "matcher-v0", matcherKind: "TYPED_COMPARATOR", matcherPayload: {},
    }];
    payload.claimValidationObligations = [{
      obligationId: "claim-support-1", usage: "MUST_CONSTRAIN", surface: "EXPLICIT_ALLOWED",
      allowedHintIds: [], forbiddenClaims: [],
      claimMatcherRefs: [{ claimSchemaId: "claim.scalar", claimSchemaVersion: 0, matcherVersion: "matcher-v0" }],
    }];
    bindBeatProofObligations(payload);
    const context = buildContext(payload, registry);
    const obligationHash = sha256CanonicalJson(payload.beatProofValidationObligations as unknown as import("./canonical-json.js").JsonValue);
    const plan = buildValidationPlanEnvelopeV0({
      validatorSetVersion: "validators-v1",
      validationSubjectHash: context.validationSubjectHash,
      beatProofValidationObligations: payload.beatProofValidationObligations,
      requiredValidators: [
        { validatorId: "canon", validatorVersion: "canon-v1", policyVersion: "policy-v1", immutableInputHash: HASH_B },
        { validatorId: "beat-proof", validatorVersion: "beat-proof-v0", policyVersion: "policy-v1", immutableInputHash: obligationHash },
      ],
    }, context);
    expect(verifyValidationPlanEnvelopeV0(plan, context)).toEqual(plan);

    const missingPayload = { ...clone(plan.payload), beatProofValidationObligations: [] };
    expectCode(() => verifyValidationPlanEnvelopeV0({
      payload: missingPayload,
      validationPlanHash: sha256CanonicalJson(missingPayload as unknown as import("./canonical-json.js").JsonValue),
    }, context), "VALIDATION_PLAN_INCOMPLETE");
    const wrongHashPayload = clone(plan.payload) as unknown as {
      beatProofValidationObligations: typeof plan.payload.beatProofValidationObligations;
      validatorSetVersion: string;
      validationSubjectHash: Sha256;
      requiredValidators: Array<{
        validatorId: string; validatorVersion: string; policyVersion: string; immutableInputHash: Sha256;
      }>;
    };
    wrongHashPayload.requiredValidators[1]!.immutableInputHash = HASH_C;
    expectCode(() => verifyValidationPlanEnvelopeV0({
      payload: wrongHashPayload,
      validationPlanHash: sha256CanonicalJson(wrongHashPayload as unknown as import("./canonical-json.js").JsonValue),
    }, context), "VALIDATION_PLAN_INCOMPLETE");

    const tamperedContext = clone(payload);
    tamperedContext.beatProofValidationObligations[0]!.expected = false;
    expectCode(() => buildContext(tamperedContext, registry), "UNSUPPORTED_CANON_CONSTRAINT");
    const wrongMatcher = clone(payload);
    wrongMatcher.beatProofValidationObligations[0]!.claimMatcherRef.matcherVersion = "wrong";
    expectCode(() => buildContext(wrongMatcher, registry), "UNSUPPORTED_CANON_CONSTRAINT");
  });

  it("resolves canonical, rule, beat, knowledge, hint, obligation, and surface references", () => {
    const registry = supportRegistry();
    const events = eventOrderAuthority(["event-1", "event-2", "event-3"]);
    const context = validationContext();
    context.eventOrderSnapshotRevision = events.revision;
    context.canonicalAtoms = [
      {
        factId: "fact-1", entityId: "entity-1", predicateSchemaId: "predicate.scalar",
        predicateSchemaVersion: 0, value: true, editorialRevision: 0,
        enforcement: "CONSTRAINT", sourceSpanId: "source-1",
      },
      {
        ruleId: "rule-1",
        expression: {
          kind: "TEST",
          test: {
            subject: { kind: "ROLE", roleId: "hero" },
            predicateSchemaId: "predicate.scalar",
            predicateSchemaVersion: 0,
            operator: "EQ",
            expected: true,
          },
        },
        sourceSpanId: "source-2", editorialRevision: 0, enforcement: "CONSTRAINT",
        validFromEventId: "event-2", validToEventId: "event-3",
      },
    ];
    context.beats = [{
      beatId: "beat-1", required: true,
      dependency: { kind: "BOUND", codexUseIds: ["use-1"] }, intent: "advance", orderAfter: [],
      proofCriteria: [{ criterionId: "criterion-1", claimSchemaId: "claim.scalar", claimSchemaVersion: 0, expected: true }],
      expectedStateDeltaIds: [],
    }];
    context.claimMatcherRegistry = [{
      claimSchemaId: "claim.scalar", claimSchemaVersion: 0, matcherVersion: "matcher-v0",
      matcherKind: "TYPED_COMPARATOR", matcherPayload: {},
    }];
    context.safeHints = [{
      hintId: "hint-1", factId: "fact-1", revision: 0,
      modelText: projectedText("安全暗示"), forbiddenClaims: [],
    }];
    context.claimValidationObligations = [{
      obligationId: "obligation-1", atomRef: { kind: "FACT", factId: "fact-1", revision: 0 },
      usage: "MUST_CONSTRAIN", surface: "EXPLICIT_ALLOWED", allowedHintIds: ["hint-1"],
      forbiddenClaims: [],
      claimMatcherRefs: [{ claimSchemaId: "claim.scalar", claimSchemaVersion: 0, matcherVersion: "matcher-v0" }],
    }];
    context.surfaceEvidence = [{
      requirementId: "obligation-1",
      atomRef: { kind: "FACT", factId: "fact-1", revision: 0 },
      requirement: { kind: "NONE" },
    }];
    context.ruleEvaluationBindings = [{
      ruleRef: { kind: "RULE", ruleId: "rule-1", revision: 0 }, beatId: "beat-1",
      atStoryEventId: "event-2", eventOrderSnapshotRevision: context.eventOrderSnapshotRevision,
      roleBindings: { hero: "entity-1" }, bindingSchemaVersion: "binding-v1",
    }];
    bindBeatProofObligations(context);
    context.characterKnowledgeInputs = [{
      focalizerId: "entity-1", factId: "fact-1", beatIds: ["beat-1"], state: "KNOWS",
      authorityRevision: revision("knowledge-1"),
    }];
    expect(buildContext(context, registry, registry.registryHash, events).payload.ruleEvaluationBindings).toHaveLength(1);
    const optionalNonSurfaceEvidence = clone(context);
    optionalNonSurfaceEvidence.surfaceEvidence = [];
    expect(buildContext(
      optionalNonSurfaceEvidence,
      registry,
      registry.registryHash,
      events,
    ).payload.surfaceEvidence).toHaveLength(0);
    const duplicateNonSurfaceEvidence = clone(context);
    duplicateNonSurfaceEvidence.surfaceEvidence.push(clone(duplicateNonSurfaceEvidence.surfaceEvidence[0]!));
    expectCode(
      () => buildContext(duplicateNonSurfaceEvidence, registry, registry.registryHash, events),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );

    const mutations: Array<(candidate: ValidationContextPayload) => void> = [
      (candidate) => { candidate.ruleEvaluationBindings[0]!.ruleRef.revision = 1; },
      (candidate) => { candidate.ruleEvaluationBindings[0]!.beatId = "missing"; },
      (candidate) => { candidate.ruleEvaluationBindings[0]!.roleBindings = {}; },
      (candidate) => { candidate.characterKnowledgeInputs[0]!.factId = "missing"; },
      (candidate) => { candidate.characterKnowledgeInputs[0]!.beatIds = ["missing"]; },
      (candidate) => { candidate.safeHints[0]!.revision = 1; },
      (candidate) => { candidate.surfaceEvidence[0]!.requirementId = "missing"; },
      (candidate) => { candidate.surfaceEvidence[0]!.atomRef = { kind: "RULE", ruleId: "rule-1", revision: 0 }; },
    ];
    for (const mutate of mutations) {
      const candidate = clone(context);
      mutate(candidate);
      expectCode(
        () => buildContext(candidate, registry, registry.registryHash, events),
        "UNRESOLVED_REF",
      );
    }
    const unsupportedBinding = clone(context);
    unsupportedBinding.ruleEvaluationBindings[0]!.bindingSchemaVersion = "unknown";
    expectCode(
      () => buildContext(unsupportedBinding, registry, registry.registryHash, events),
      "UNSUPPORTED_CANON_CONSTRAINT",
    );

    for (const mutate of [
      (candidate: ValidationContextPayload) => { candidate.ruleEvaluationBindings[0]!.atStoryEventId = "missing"; },
      (candidate: ValidationContextPayload) => { candidate.ruleEvaluationBindings[0]!.atStoryEventId = "event-1"; },
      (candidate: ValidationContextPayload) => { candidate.canonicalAtoms[1]!.validFromEventId = "missing"; },
      (candidate: ValidationContextPayload) => {
        candidate.canonicalAtoms[1]!.validFromEventId = "event-3";
        candidate.canonicalAtoms[1]!.validToEventId = "event-2";
      },
    ]) {
      const candidate = clone(context);
      mutate(candidate);
      expectCode(
        () => buildContext(candidate, registry, registry.registryHash, events),
        "UNSUPPORTED_CANON_CONSTRAINT",
      );
    }

    const hintEvidence = clone(context);
    hintEvidence.claimValidationObligations[0]!.usage = "MUST_SURFACE";
    hintEvidence.claimValidationObligations[0]!.surface = "HINT_ONLY";
    hintEvidence.surfaceEvidence[0]!.requirement = {
      kind: "APPROVED_HINT",
      allowedHintIds: ["hint-1"],
    };
    expect(buildContext(hintEvidence, registry, registry.registryHash, events).payload.surfaceEvidence).toHaveLength(1);
    const missingHintEvidence = clone(hintEvidence);
    missingHintEvidence.surfaceEvidence = [];
    expectCode(
      () => buildContext(missingHintEvidence, registry, registry.registryHash, events),
      "UNVALIDATED_HARD_CLAIM",
    );
    const duplicateHintEvidence = clone(hintEvidence);
    duplicateHintEvidence.surfaceEvidence.push(clone(duplicateHintEvidence.surfaceEvidence[0]!));
    expectCode(
      () => buildContext(duplicateHintEvidence, registry, registry.registryHash, events),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    const foreignHint = clone(hintEvidence);
    foreignHint.surfaceEvidence[0]!.requirement = {
      kind: "APPROVED_HINT",
      allowedHintIds: ["hint-foreign"],
    };
    expectCode(
      () => buildContext(foreignHint, registry, registry.registryHash, events),
      "UNRESOLVED_REF",
    );

    const explicitEvidence = clone(context);
    explicitEvidence.claimValidationObligations[0]!.usage = "MUST_SURFACE";
    explicitEvidence.surfaceEvidence[0]!.requirement = {
      kind: "EXPLICIT_CLAIM",
      claimSchemaId: "claim.scalar",
    };
    expect(buildContext(explicitEvidence, registry, registry.registryHash, events).payload.surfaceEvidence).toHaveLength(1);
    const foreignClaim = clone(explicitEvidence);
    foreignClaim.surfaceEvidence[0]!.requirement = {
      kind: "EXPLICIT_CLAIM",
      claimSchemaId: "claim.foreign",
    };
    expectCode(
      () => buildContext(foreignClaim, registry, registry.registryHash, events),
      "UNSUPPORTED_CANON_CONSTRAINT",
    );
    const missingRequiredEvidence = clone(context);
    missingRequiredEvidence.claimValidationObligations[0]!.usage = "MUST_SURFACE";
    expectCode(
      () => buildContext(missingRequiredEvidence, registry, registry.registryHash, events),
      "UNSUPPORTED_CANON_CONSTRAINT",
    );

    const tamperedEvents = clone(events);
    tamperedEvents.orderedEvents[1]!.eventId = "forged-event";
    expectCode(
      () => buildContext(context, registry, registry.registryHash, tamperedEvents),
      "STALE_CONTEXT",
    );
    const staleContext = clone(context);
    staleContext.eventOrderSnapshotRevision = revision("foreign-event-order");
    expectCode(
      () => buildContext(staleContext, registry, registry.registryHash, events),
      "STALE_CONTEXT",
    );
    expectCode(
      () => buildValidationContextEnvelopeV0(
        context,
        registry,
        registry.registryHash,
        events,
        revision("foreign-event-order"),
      ),
      "STALE_CONTEXT",
    );
  });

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
      () => buildContext(unknownClaim, registry),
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
      () => buildContext(unknownMatcher, registry),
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
    unknownDelta.claimMatcherRegistry = [{
      claimSchemaId: "claim.scalar",
      claimSchemaVersion: 0,
      matcherVersion: "matcher-v0",
      matcherKind: "TYPED_COMPARATOR",
      matcherPayload: {},
    }];
    bindBeatProofObligations(unknownDelta);
    expectCode(
      () => buildContext(unknownDelta, registry),
      "UNSUPPORTED_CANON_CONSTRAINT",
    );
  });

  it("requires the exact externally pinned support registry and complete deltas", () => {
    const registry = supportRegistry();
    expectCode(
      () => buildContext(validationContext(), registry, HASH_C),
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
      () => buildContext(incomplete, registry),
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
      "VALIDATOR_COMPLETION_MISMATCH",
    );
    expectCode(
      () => buildValidationAttestationV0("extra", {
        ...fixture.authority,
        completions: [...fixture.completions, {
          ...fixture.completions[0]!,
          validatorId: "extra",
        }],
      }),
      "VALIDATOR_COMPLETION_MISMATCH",
    );
    expectCode(
      () => buildValidationAttestationV0("missing-result", {
        ...fixture.authority,
        results: fixture.results.slice(0, 1),
      }),
      "VALIDATION_PLAN_INCOMPLETE",
    );
    expectCode(
      () => buildValidationAttestationV0("duplicate-result", {
        ...fixture.authority,
        results: [fixture.results[0]!, fixture.results[0]!],
      }),
      "VALIDATOR_COMPLETION_MISMATCH",
    );
    const extraResult = buildValidatorResultEnvelopeV0({
      ...fixture.results[0]!.payload,
      validatorId: "extra",
    });
    expectCode(
      () => buildValidationAttestationV0("extra-result", {
        ...fixture.authority,
        results: [...fixture.results, extraResult],
      }),
      "VALIDATOR_COMPLETION_MISMATCH",
    );
  });

  it("rejects cross-execution draft authority and bounds the aggregate outer authority", () => {
    const fixture = validationFixture();
    expectCode(
      () => buildValidationAttestationV0("cross-execution", {
        ...fixture.authority,
        boundDraftIdentity: { ...fixture.identity, executionContextId: HASH_B },
      }),
      "VALIDATOR_COMPLETION_MISMATCH",
    );

    let getterCalls = 0;
    const accessor = Object.defineProperty(
      { ...fixture.authority },
      "validationContext",
      { enumerable: true, get() { getterCalls += 1; return fixture.context; } },
    );
    expectCode(
      () => buildValidationAttestationV0("accessor", accessor as typeof fixture.authority),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    expect(getterCalls).toBe(0);

    const largeResult = clone(fixture.results[0]);
    largeResult.payload.valid = false;
    largeResult.payload.blockingViolations = Array.from({ length: 100 }, (_, index) => ({
      code: `BLOCK-${index}`,
      evidenceSpans: [`span-${index}`],
      overridePolicy: "NEVER" as const,
    }));
    largeResult.resultPayloadHash = sha256CanonicalJson(largeResult.payload);
    expectCode(
      () => buildValidationAttestationV0("aggregate", {
        ...fixture.authority,
        results: Array.from({ length: 1_000 }, () => clone(largeResult)),
      }),
      "INCOMPLETE_CONTEXT_CONTRACT",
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

  it("rejects every A completion/result reused as authority for a revised B draft", () => {
    const fixture = validationFixture();
    const revisedIdentity = {
      ...fixture.identity,
      draftContentHash: HASH_C,
      producerContextHash: HASH_C,
    };
    expectCode(
      () => buildValidationAttestationV0("revised-b-with-a-completions", {
        ...fixture.authority,
        boundDraftIdentity: revisedIdentity,
        completions: fixture.completions,
        results: fixture.results,
      }),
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
      () => buildContext(accessor, registry),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    const repaired = validationContext();
    repaired.schemaVersion = " m1-v0 ";
    expectCode(
      () => buildContext(repaired, registry),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    const wide = validationContext();
    wide.safeHints = new Array(10_001).fill(null);
    expectCode(
      () => buildContext(wide, registry),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    const longKey = validationContext() as ValidationContextPayload & Record<string, unknown>;
    longKey["k".repeat(20_000)] = true;
    expectCode(
      () => buildContext(longKey, registry),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
  });
});

function disclosureFixture(state: "UNREVEALED" | "HINTED" | "EXPLICIT" = "UNREVEALED") {
  const manuscriptSnapshotRevision = revision("snapshot-1");
  const readerStatePayload = {
    manuscriptSnapshotRevision,
    factId: "fact-1",
    state,
    evidenceSpanRefs: [],
  };
  const context = validationContext();
  context.canonicalAtoms = [{
    factId: "fact-1",
    entityId: "entity-1",
    predicateSchemaId: "predicate.scalar",
    predicateSchemaVersion: 0,
    value: true,
    editorialRevision: 0,
    enforcement: "CONSTRAINT",
    sourceSpanId: "source-1",
  }];
  context.disclosurePolicies = [{
    factId: "fact-1",
    preRevealModes: ["HINT"],
    allowedHintRefs: [],
    forbiddenAliases: [],
    authorityRevision: revision("disclosure-policy-fact-1"),
  }];
  context.readerDisclosureStates = [readerStatePayload];
  const validation = validationFixture(false, context);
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
  return { validation, context, candidates, evidence, payload, deltaSet, readerStateRevision };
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

  it("requires the frozen candidate universe to match validated policy and reader authorities", () => {
    const fixture = disclosureFixture();
    for (const field of ["disclosurePolicies", "readerDisclosureStates"] as const) {
      const context = clone(fixture.context);
      context[field] = [];
      const validation = validationFixture(false, context);
      expectCode(
        () => buildDisclosureDeltaAttestationV0({
          validationAttestation: validation.attestation,
          validationAuthority: validation.authority,
          deltaSet: fixture.deltaSet!,
          candidateSet: fixture.candidates,
          evidenceSet: fixture.evidence,
          expectedCandidateFactSetHash: fixture.candidates.candidateFactSetHash,
          expectedEvidenceSetHash: fixture.evidence.evidenceSetHash,
          executionContextId: validation.identity.executionContextId,
          expectedExtractorVersion: "extractor-v1",
          expectedDisclosureReducerVersion: "reducer-v1",
        }),
        "DISCLOSURE_COVERAGE_UNAVAILABLE",
      );
    }

    const executionB = clone(fixture.validation.authority);
    executionB.boundDraftIdentity.executionContextId = HASH_B;
    expectCode(
      () => buildValidationAttestationV0("execution-b", executionB),
      "VALIDATOR_COMPLETION_MISMATCH",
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
