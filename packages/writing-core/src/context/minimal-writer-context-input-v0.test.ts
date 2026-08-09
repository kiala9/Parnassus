import { describe, expect, it } from "vitest";
import { CodexEntrySchema, validateAgentMachineTokensV0, type ChapterSpecArtifactV2 } from "@muses/writing-contracts";
import {
  buildValidationContextEnvelopeV0,
  buildValidationPlanEnvelopeV0,
  buildValidationSupportRegistryEnvelopeV0,
  executeImmutableValidatorV0,
  validationImmutableInputHashV0,
} from "./validation-v0.js";
import { sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import { compileContextV0, deriveRequiredPlan, verifyCompileContextV0 } from "./compile-context-v0.js";
import { buildMinimalWriterContextInputV0 } from "./minimal-writer-context-input-v0.js";

const hash = (value: unknown) => sha256CanonicalJson(value as JsonValue);

function accepted() {
  const spec = {
    schemaVersion: 2 as const, chapterId: "chapter-empty", chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-empty", objective: "Write the empty-universe canary",
    narrativeFunctions: ["SETUP" as const], riskFlags: [], beats: [], codexUses: [],
    focalization: { mode: "OMNISCIENT" as const, scopeIds: ["narrator"] },
    length: { target: 2000, minAcceptable: 1700, metric: "CJK_CONTENT_CHARS" as const, includePunctuation: false, countingPolicyVersion: "count-v0" },
    expectedStateDeltas: [],
  };
  const planningInputSnapshot = { authority: "test", artifactId: "planning-input", revision: "r1", contentHash: hash({ planning: 1 }) };
  const base = { artifactId: "chapter-spec:book-test:chapter-empty", spec, planningInputSnapshot, runtimeStampedAt: "2026-08-09T00:00:00.000Z" };
  const artifact: ChapterSpecArtifactV2 = {
    ...base,
    revision: { authority: "test", artifactId: base.artifactId, revision: "r1", contentHash: hash(base) },
  };
  const reportPayload = {
    candidateHash: hash({ candidate: "empty" }), memoUtf8Hash: sha256Utf8("memo"), memoByteLength: 4,
    planningCatalogSnapshotId: spec.planningCatalogSnapshotId,
    planningCatalogRevision: { authority: "test", artifactId: "catalog-empty", revision: "r1", contentHash: hash({ catalog: 1 }) },
    detectorId: "detector-v0", detectorVersion: "0", normalizationPolicyVersion: "normalization-v0", mentions: [],
  };
  const registry = surfaceProjectionRegistrySnapshotV0();
  const support = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: registry.registryVersion,
    claimSchemas: registry.entries.map((entry) => ({ claimSchemaId: entry.claimSchemaId, claimSchemaVersion: entry.claimSchemaVersion })),
    claimMatchers: registry.entries.map((entry) => ({ claimSchemaId: entry.claimSchemaId, claimSchemaVersion: entry.claimSchemaVersion, matcherVersion: entry.matcherVersion, matcherKinds: [entry.matcherKind] })),
    expectedStateDeltaSchemas: registry.entries.map((entry) => ({ schemaId: entry.deltaSchemaId, schemaVersion: entry.deltaSchemaVersion })),
  });
  return { artifact, unboundMentionReport: { ...reportPayload, resultHash: hash(reportPayload) }, support };
}

function scalarAccepted() {
  const value = accepted();
  value.artifact.spec.beats.push({
    beatId: "beat-scalar",
    required: true,
    dependency: { kind: "BOUND", codexUseIds: ["use-scalar"] },
    intent: "Establish the exact cheat ceiling",
    orderAfter: [],
    proofCriteria: [{
      criterionId: "proof-scalar",
      claimSchemaId: "claim.m1.scalar.number",
      claimSchemaVersion: 0,
      expected: 10,
    }],
    expectedStateDeltaIds: [],
  });
  value.artifact.spec.codexUses.push({
    useId: "use-scalar",
    entityId: "codex:cheat:scalar",
    profile: "CONSTRAIN",
    surfaceIntent: "EXPLICIT",
    required: true,
  });
  value.artifact.revision.contentHash = hash({
    artifactId: value.artifact.artifactId,
    spec: value.artifact.spec,
    planningInputSnapshot: value.artifact.planningInputSnapshot,
    runtimeStampedAt: value.artifact.runtimeStampedAt,
  });
  const codexEntry = CodexEntrySchema.parse({
    id: "codex:cheat:scalar",
    name: "天演外挂",
    version: 3,
    createdAt: "2026-08-09T00:00:00.000Z",
    updatedAt: "2026-08-09T00:00:00.000Z",
    kind: "cheat",
    data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
  });
  return { ...value, codexEntry };
}

describe("minimal production Writer context input", () => {
  it("builds a real deterministic empty-universe compiler READY input", () => {
    const value = accepted();
    const built = buildMinimalWriterContextInputV0({
      artifact: value.artifact,
      unboundMentionReport: value.unboundMentionReport,
      validationSupportRegistry: value.support,
      bundleId: "writer-bundle-v0", promptTemplateVersion: "writer-template-v0", modelRoute: "mock/model",
    });
    expect(deriveRequiredPlan(built.compileInput)).toMatchObject({ requirements: [], blockers: [] });
    const compiled = compileContextV0(built.compileInput, built.frozenCandidateSet);
    expect(compiled.status, JSON.stringify(compiled)).toBe("READY");
    if (compiled.status === "READY") {
      expect(
        validateAgentMachineTokensV0(
          { targetAgent: "WRITER", payload: compiled.contexts.proseContext },
          built.projectionAuditSnapshot.machineTokenAuthority.tokensByField,
        ),
        JSON.stringify(compiled.contexts.proseContext),
      ).toBe(true);
    }
    expect(verifyCompileContextV0(compiled, built.compileInput, built.frozenCandidateSet)).toEqual(compiled);
  });

  it("blocks instead of inventing typed atoms for nonempty legacy Codex", () => {
    const value = accepted();
    value.artifact.spec.codexUses.push({
      useId: "use-legacy", entityId: "legacy-entry", profile: "MENTION", surfaceIntent: "EXPLICIT", required: true,
    });
    expect(() => buildMinimalWriterContextInputV0({
      artifact: value.artifact, unboundMentionReport: value.unboundMentionReport,
      validationSupportRegistry: value.support, bundleId: "b", promptTemplateVersion: "p", modelRoute: "r",
    })).toThrow(/UNSUPPORTED_CANON_CONSTRAINT/);
  });

  it("builds the exact one-beat typed scalar bridge from active cheat.maxLevel", () => {
    const value = scalarAccepted();
    const built = buildMinimalWriterContextInputV0({
      artifact: value.artifact,
      unboundMentionReport: value.unboundMentionReport,
      validationSupportRegistry: value.support,
      codexEntry: value.codexEntry,
      bundleId: "writer-bundle-v0", promptTemplateVersion: "writer-template-v0", modelRoute: "mock/model",
    });
    expect(built.frozenCandidateSet.candidates).toHaveLength(1);
    expect(built.validators.map((validator) => validator.validatorId)).toEqual([
      "length", "required-surface", "scalar-canon", "beat-proof",
    ]);
    expect(built.compileInput.disclosurePolicies).toEqual([]);
    expect(built.compileInput.readerDisclosureStates).toEqual([]);
    expect(built.compileInput.characterKnowledge).toEqual([]);
    const compiled = verifyCompileContextV0(
      compileContextV0(built.compileInput, built.frozenCandidateSet),
      built.compileInput,
      built.frozenCandidateSet,
    );
    expect(compiled.status, JSON.stringify(compiled)).toBe("READY");
    if (compiled.status === "READY") {
      expect(compiled.validation.beatProofValidationObligations).toHaveLength(1);
      expect(compiled.validation.beatProofValidationObligations[0]?.atomRef).toEqual({
        kind: "FACT", factId: "fact:codex:cheat:scalar:data.maxLevel", revision: 3,
      });
      expect(compiled.contexts.proseContext.canonicalConstraints).toHaveLength(1);
      const tokenRegistry = built.projectionAuditSnapshot.machineTokenAuthority.tokensByField;
      expect(validateAgentMachineTokensV0(compiled.contexts.proseContext.chapter, tokenRegistry), "chapter").toBe(true);
      expect(validateAgentMachineTokensV0(compiled.contexts.proseContext.canonicalConstraints, tokenRegistry), "constraints").toBe(true);
      expect(validateAgentMachineTokensV0(compiled.contexts.proseContext.finalChecklist, tokenRegistry), JSON.stringify({ checklist: compiled.contexts.proseContext.finalChecklist, tokens: tokenRegistry })).toBe(true);
      expect(validateAgentMachineTokensV0(
        { targetAgent: "WRITER", payload: compiled.contexts.proseContext },
        tokenRegistry,
      ), JSON.stringify({ payload: compiled.contexts.proseContext, tokens: built.projectionAuditSnapshot.machineTokenAuthority.tokensByField })).toBe(true);
      const context = {
        schemaVersion: "validation-context-v0",
        executionContextId: hash({ execution: "scalar" }),
        beats: compiled.validation.beats,
        canonicalAtoms: built.compileInput.canonicalAtomSources.map((source) => source.atom.atom),
        ruleEvaluationBindings: [],
        effectiveProseConstraints: compiled.contexts.proseContext.canonicalConstraints,
        safeHints: [],
        claimValidationObligations: compiled.validation.claimValidationObligations.map((obligation) => ({
          obligationId: obligation.obligationId,
          atomRef: obligation.atomRef,
          usage: obligation.usage,
          surface: obligation.surface,
          allowedHintIds: obligation.allowedHintIds,
          forbiddenClaims: obligation.forbiddenClaims,
          claimMatcherRefs: obligation.claimMatcherRefs,
        })),
        beatProofValidationObligations: compiled.validation.beatProofValidationObligations,
        claimMatcherRegistry: compiled.validation.claimMatchers,
        surfaceEvidence: compiled.validation.surfaceEvidence.map((evidence) => ({
          requirementId: evidence.requirementId, atomRef: evidence.atomRef, requirement: evidence.requirement,
        })),
        expectedStateDeltas: [],
        lengthContract: compiled.validation.lengthContract,
        characterKnowledgeInputs: [],
        disclosurePolicies: [],
        readerDisclosureStates: [],
        eventOrderSnapshotRevision: built.compileInput.eventOrder.revision,
      };
      expect(executeImmutableValidatorV0(
        { validatorId: "required-surface", validatorVersion: "v0" }, context, "天演外挂的最高等级是10。",
      ).valid).toBe(true);
      expect(executeImmutableValidatorV0(
        { validatorId: "scalar-canon", validatorVersion: "v0" }, context, "天演外挂的最高等级是9。",
      ).blockingViolations[0]?.code).toBe("CANON_CONFLICT");
      for (const unrelated of [
        "别人的最高等级是10。",
        "天演外挂二的最高等级是10。",
        `天演外挂的${"界".repeat(129)}10。`,
      ]) expect(executeImmutableValidatorV0(
        { validatorId: "required-surface", validatorVersion: "v0" }, context, unrelated,
      ).blockingViolations[0]?.code).toBe("BEAT_MISSING");
      const tampered = structuredClone(context);
      tampered.claimMatcherRegistry[0]!.matcherPayload = { forged: true };
      expect(() => executeImmutableValidatorV0(
        { validatorId: "required-surface", validatorVersion: "v0" }, tampered, "天演外挂的最高等级是10。",
      )).toThrow(/UNVALIDATED_HARD_CLAIM/);
      const beatProofValidator = { validatorId: "beat-proof", validatorVersion: "v0" };
      const immutableHash = validationImmutableInputHashV0(beatProofValidator, context);
      const atomTamper = structuredClone(context);
      atomTamper.canonicalAtoms[0]!.value = 11;
      expect(() => validationImmutableInputHashV0(beatProofValidator, atomTamper)).toThrow(/UNVALIDATED_HARD_CLAIM/);
      const labelTamper = structuredClone(context);
      labelTamper.effectiveProseConstraints[0]!.modelPayload.entityLabel.text = "伪造外挂";
      expect(validationImmutableInputHashV0(beatProofValidator, labelTamper)).not.toBe(immutableHash);
      expect(() => validationImmutableInputHashV0(beatProofValidator, tampered)).toThrow(/UNVALIDATED_HARD_CLAIM/);
      const unsupportedPredicate = structuredClone(context);
      unsupportedPredicate.canonicalAtoms[0]!.predicateSchemaId = "m1.duration";
      expect(() => validationImmutableInputHashV0(beatProofValidator, unsupportedPredicate))
        .toThrow(/UNSUPPORTED_CANON_CONSTRAINT/);
      const unsupportedProfile = structuredClone(context);
      unsupportedProfile.effectiveProseConstraints[0]!.usage = "MAY_ENRICH";
      expect(() => validationImmutableInputHashV0(beatProofValidator, unsupportedProfile))
        .toThrow(/UNSUPPORTED_CANON_CONSTRAINT/);
      const contextEnvelope = buildValidationContextEnvelopeV0(
        context, value.support, value.support.registryHash,
        built.compileInput.eventOrder, built.compileInput.eventOrder.revision,
      );
      const descriptors = built.validators.map((validator) => ({
        ...validator,
        policyVersion: "policy-v0",
        immutableInputHash: validationImmutableInputHashV0(validator, contextEnvelope.payload),
      }));
      const planPayload = {
        validatorSetVersion: "validators-v0",
        validationSubjectHash: contextEnvelope.validationSubjectHash,
        beatProofValidationObligations: contextEnvelope.payload.beatProofValidationObligations,
        requiredValidators: descriptors,
      };
      expect(buildValidationPlanEnvelopeV0(planPayload, contextEnvelope).payload.requiredValidators).toHaveLength(4);
      for (const invalid of [
        { ...planPayload, requiredValidators: descriptors.slice(0, -1) },
        { ...planPayload, requiredValidators: [...descriptors, { ...descriptors[0]!, validatorId: "extra" }] },
        { ...planPayload, requiredValidators: [descriptors[1]!, descriptors[0]!, ...descriptors.slice(2)] },
        { ...planPayload, requiredValidators: descriptors.map((descriptor, index) => index === 2 ? { ...descriptor, immutableInputHash: hash("wrong") } : descriptor) },
      ]) expect(() => buildValidationPlanEnvelopeV0(invalid, contextEnvelope)).toThrow(/VALIDATION_PLAN_INCOMPLETE/);
    }
  });

  it("rejects multiple beats, uses, criteria, or free-text/non-cheat substitutions", () => {
    const value = scalarAccepted();
    value.artifact.spec.beats[0]!.proofCriteria.push({
      criterionId: "second", claimSchemaId: "claim.m1.scalar.number", claimSchemaVersion: 0, expected: 10,
    });
    expect(() => buildMinimalWriterContextInputV0({
      artifact: value.artifact, unboundMentionReport: value.unboundMentionReport,
      validationSupportRegistry: value.support, codexEntry: value.codexEntry,
      bundleId: "b", promptTemplateVersion: "p", modelRoute: "r",
    })).toThrow(/UNSUPPORTED_CANON_CONSTRAINT/);
    const wrongKind = { ...value.codexEntry, kind: "glossary", data: { fields: { maxLevel: "10" } } };
    value.artifact.spec.beats[0]!.proofCriteria.pop();
    expect(() => buildMinimalWriterContextInputV0({
      artifact: value.artifact, unboundMentionReport: value.unboundMentionReport,
      validationSupportRegistry: value.support, codexEntry: wrongKind,
      bundleId: "b", promptTemplateVersion: "p", modelRoute: "r",
    })).toThrow(/UNSUPPORTED_CANON_CONSTRAINT/);
  });
});
