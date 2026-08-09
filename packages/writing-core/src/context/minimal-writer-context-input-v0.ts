import {
  CODE_OWNED_COMPILER_POLICY_PINS_V0,
  CompileContextInputV0Schema,
  FrozenCandidateSetV0Schema,
  type AgentBundleProjectionAuditSnapshotV0,
  type AgentMachineTokenRegistryV0,
  type ChapterSpecArtifactV2,
  type CompileContextInputV0,
  type FrozenCandidateSetV0,
  type RevisionRef,
  type Sha256,
  type SurfaceProjectionAuthorityV0,
  type UnboundMentionReportV0,
  type ValidationSupportRegistryEnvelopeV0,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";

const hash = (value: unknown): Sha256 => sha256CanonicalJson(value as JsonValue);

function revision(authority: string, artifactId: string, payload: unknown): RevisionRef {
  const contentHash = hash(payload);
  return { authority, artifactId, revision: contentHash, contentHash };
}

function emptySurfaceAuthority(
  audience: "PROSE_GENERATOR" | "AUDITOR",
  validationSupportRegistry: ValidationSupportRegistryEnvelopeV0,
  eventOrder: { readonly revision: RevisionRef; readonly orderedEvents: readonly [] },
): { readonly authority: SurfaceProjectionAuthorityV0; readonly authorityHash: Sha256; readonly policyHash: Sha256 } {
  const registry = surfaceProjectionRegistrySnapshotV0();
  const policyPayload = { policyVersion: "projection-policy-v0", audience };
  const policyHash = hash(policyPayload);
  const empty: readonly [] = Object.freeze([]);
  const authorAccess = { authorityRevision: revision("writer-context", `author-access:${audience}`, empty), grants: empty };
  const derivationPayload = { registryVersion: "safe-hint-derivations-v0", derivationIds: empty };
  const safeHintDerivations = { authorityHash: hash(derivationPayload), ...derivationPayload };
  const authority = {
    expectedRequestSetHash: hash({ schemaVersion: "surface-projector-v0", requests: empty }),
    registry,
    expectedRegistryHash: registry.registryHash,
    projectionPolicy: { policyHash, payload: policyPayload },
    expectedProjectionPolicyHash: policyHash,
    sourceSpans: { authorityHash: hash(empty), spans: empty },
    expectedSourceSpanAuthorityHash: hash(empty),
    entityLabels: { authorityHash: hash(empty), labels: empty },
    expectedEntityLabelAuthorityHash: hash(empty),
    eventOrder,
    expectedEventOrderRevision: eventOrder.revision,
    validationSupportRegistry,
    expectedValidationSupportRegistryHash: validationSupportRegistry.registryHash,
    authorAccess,
    expectedAuthorAccessHash: hash(authorAccess),
    disclosurePolicies: empty,
    expectedDisclosureAuthorityHash: hash(empty),
    readerDisclosureStates: empty,
    expectedReaderStateAuthorityHash: hash(empty),
    characterKnowledge: empty,
    expectedKnowledgeAuthorityHash: hash(empty),
    beliefEvidence: empty,
    expectedBeliefEvidenceAuthorityHash: hash(empty),
    safeHints: empty,
    expectedSafeHintAuthorityHash: hash(empty),
    safeHintDerivations,
    expectedSafeHintDerivationAuthorityHash: safeHintDerivations.authorityHash,
    ruleBindings: empty,
    expectedRuleBindingAuthorityHash: hash(empty),
    profileClosures: empty,
    expectedProfileClosureAuthorityHash: hash(empty),
  } as unknown as SurfaceProjectionAuthorityV0;
  return { authority, authorityHash: hash(authority), policyHash };
}

export interface MinimalWriterContextInputV0 {
  readonly compileInput: CompileContextInputV0;
  readonly frozenCandidateSet: FrozenCandidateSetV0;
  readonly projectionAuditSnapshot: AgentBundleProjectionAuditSnapshotV0;
  readonly machineTokenAuthorityHash: Sha256;
}

/**
 * Production-supported M1 canary: accepted ChapterSpec fields only. Nonempty
 * canonical Codex use is rejected rather than translated from legacy prose.
 */
export function buildMinimalWriterContextInputV0(input: {
  readonly artifact: ChapterSpecArtifactV2;
  readonly unboundMentionReport: UnboundMentionReportV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
  readonly bundleId: string;
  readonly promptTemplateVersion: string;
  readonly modelRoute: string;
}): MinimalWriterContextInputV0 {
  if (input.artifact.spec.codexUses.length !== 0 || input.artifact.spec.beats.length !== 0) {
    throw Object.assign(new TypeError("UNSUPPORTED_CANON_CONSTRAINT: typed canonical atom authority is unavailable"), {
      code: "UNSUPPORTED_CANON_CONSTRAINT",
    });
  }
  const emptyEvents: readonly [] = Object.freeze([]);
  const eventOrder = {
    revision: revision("writer-context", `event-order:${input.artifact.artifactId}`, emptyEvents),
    orderedEvents: emptyEvents,
  };
  const prose = emptySurfaceAuthority("PROSE_GENERATOR", input.validationSupportRegistry, eventOrder);
  const auditor = emptySurfaceAuthority("AUDITOR", input.validationSupportRegistry, eventOrder);
  const objectiveSpan = `chapter-field:${input.artifact.artifactId}:objective`;
  const focalizationSpan = `chapter-field:${input.artifact.artifactId}:focalization`;
  const derivationId = "muses-chapter-field-projector-v0";
  const projected = (text: string, span: string) => ({
    text,
    sourceSpanIds: [span],
    projectionPolicyHash: prose.policyHash,
    targetAudience: "PROSE_GENERATOR" as const,
    derivationId,
  });
  const sourceHandle = {
    stableId: input.artifact.artifactId,
    authority: input.artifact.revision.authority,
    revision: input.artifact.revision.revision,
    contentHash: input.artifact.revision.contentHash,
  };
  const focalizationText = `Use ${input.artifact.spec.focalization.mode} focalization${
    input.artifact.spec.focalization.scopeIds.length === 0 ? "" : ` for ${input.artifact.spec.focalization.scopeIds.join(", ")}`
  }`;
  const records = [
    {
      projectionId: `objective:${input.artifact.artifactId}`,
      fieldKind: "OBJECTIVE" as const,
      fieldId: input.artifact.spec.chapterId,
      sourceHandle,
      sourcePath: ["spec", "objective"] as const,
      sourceTextHash: sha256Utf8(input.artifact.spec.objective),
      proseProjection: projected(input.artifact.spec.objective, objectiveSpan),
    },
    {
      projectionId: `focalization:${input.artifact.artifactId}`,
      fieldKind: "FOCALIZATION_INSTRUCTION" as const,
      fieldId: input.artifact.spec.chapterId,
      sourceHandle,
      sourcePath: ["spec", "focalization"] as const,
      sourceTextHash: sha256Utf8(focalizationText),
      proseProjection: projected(focalizationText, focalizationSpan),
    },
  ].sort((left, right) => `${left.fieldKind}:${left.fieldId}`.localeCompare(`${right.fieldKind}:${right.fieldId}`));
  const fieldPayload = {
    authorityId: `chapter-fields:${input.artifact.artifactId}`,
    revision: input.artifact.revision.revision,
    projectorVersion: CODE_OWNED_COMPILER_POLICY_PINS_V0.chapterFieldProjectorVersion,
    projectionPolicyHash: prose.policyHash,
    records,
  };
  const chapterFieldProjectionAuthority = { ...fieldPayload, contentHash: hash(fieldPayload) };
  const closurePayload = {
    schemaVersion: "codex-use-closure-authority-v0" as const,
    authorityId: `codex-closure:${input.artifact.artifactId}`,
    revision: input.artifact.revision.revision,
    chapterSpecRevision: input.artifact.revision,
    bindings: [],
  };
  const codexUseClosureAuthority = { contentHash: hash(closurePayload), payload: closurePayload };
  const compileInput = CompileContextInputV0Schema.parse({
    schemaVersion: "compile-context-input-v0",
    chapterSpec: input.artifact,
    expectedChapterSpecRevision: input.artifact.revision,
    unboundMentionReport: input.unboundMentionReport,
    expectedUnboundMentionReportHash: input.unboundMentionReport.resultHash,
    proseProjectionAuthority: prose.authority,
    expectedProseProjectionAuthorityHash: prose.authorityHash,
    auditorProjectionAuthority: auditor.authority,
    expectedAuditorProjectionAuthorityHash: auditor.authorityHash,
    codexUseClosureAuthority,
    expectedCodexUseClosureAuthorityHash: codexUseClosureAuthority.contentHash,
    canonicalAtomSources: [],
    chapterFieldProjectionAuthority,
    expectedChapterFieldProjectionAuthorityHash: chapterFieldProjectionAuthority.contentHash,
    validationSupportRegistry: input.validationSupportRegistry,
    expectedValidationSupportRegistryHash: input.validationSupportRegistry.registryHash,
    eventOrder,
    disclosurePolicies: [], readerDisclosureStates: [], characterKnowledge: [], ruleBindings: [],
    policyPins: CODE_OWNED_COMPILER_POLICY_PINS_V0,
  });
  const candidatePayload = {
    schemaVersion: "frozen-candidate-set-v0" as const,
    candidateSetId: `candidate-set:${input.artifact.artifactId}`,
    revision: input.artifact.revision.revision,
    candidates: [],
  };
  const frozenCandidateSet = FrozenCandidateSetV0Schema.parse({
    ...candidatePayload,
    contentHash: hash(candidatePayload),
  });
  const tokensByField: AgentMachineTokenRegistryV0 = {
    schemaVersion: ["m1-v0", "prose-context-v0"], issueId: [], entityId: [], beatId: [],
    artifactId: [], taskId: [], evidenceSpanId: [], sourceSpanId: [objectiveSpan, focalizationSpan],
    derivationId: [derivationId], scopeId: [...input.artifact.spec.focalization.scopeIds],
    stateAtomId: [], anchorId: [], referenceId: [], requirementId: [], atomId: [],
    claimSchemaId: [], hintId: [], storyEventId: [],
    countingPolicyVersion: [input.artifact.spec.length.countingPolicyVersion],
    taskProjectorVersion: [], bundleId: [input.bundleId],
    promptTemplateVersion: [input.promptTemplateVersion], modelRoute: [input.modelRoute],
  };
  const machineTokenAuthorityHash = hash(tokensByField);
  return {
    compileInput,
    frozenCandidateSet,
    projectionAuditSnapshot: {
      projectionPolicyHash: prose.policyHash,
      machineTokenAuthority: { authorityHash: machineTokenAuthorityHash, tokensByField },
      registeredDerivationIds: [derivationId],
      registeredSourceSpanIds: [objectiveSpan, focalizationSpan],
    },
    machineTokenAuthorityHash,
  };
}
