import {
  CODE_OWNED_COMPILER_POLICY_PINS_V0,
  CodexEntrySchema,
  CompileContextInputV0Schema,
  FrozenCandidateSetV0Schema,
  type AgentBundleProjectionAuditSnapshotV0,
  type AgentMachineTokenRegistryV0,
  type ChapterSpecArtifactV2,
  type CompileContextInputV0,
  type FactAtom,
  type FrozenCandidateSetV0,
  type ProfileClosureProofV0,
  PinnedReaderDisclosureStateV0Schema,
  type RevisionRef,
  type Sha256,
  type SurfaceProjectionAuthorityV0,
  type SurfaceProjectionRequestV0,
  type UnboundMentionReportV0,
  type ValidationSupportRegistryEnvelopeV0,
} from "@muses/writing-contracts";
import { canonicalJsonStringify, sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import { deriveRequiredPlan, deriveSurfaceProjectionRequestSetV0, finalChecklistRequirementIdV0 } from "./compile-context-v0.js";

const hash = (value: unknown): Sha256 => sha256CanonicalJson(value as JsonValue);
const uniqueMachineTokens = (tokens: readonly string[]): string[] =>
  [...new Set(tokens)].sort((left, right) => left.localeCompare(right));

export const FORMAL_AUDIT_ISSUE_ID_V0 = "formal-audit-issue-v0-0000";
export const FORMAL_AUDIT_EVIDENCE_SPAN_ID_V0 = "formal-draft-evidence-v0-0000";
export const FORMAL_REVISER_TASK_ID_V0 = "formal-reviser-task-v0-0000";
export const FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0 = "formal-bound-draft-source-v0";
export const FORMAL_REVISER_TASK_SOURCE_SPAN_ID_V0 = "formal-reviser-task-template-source-v0";
export const FORMAL_BOUND_DRAFT_DERIVATION_ID_V0 = "formal-bound-draft-projector-v0";
export const FORMAL_AUDIT_DETAIL_DERIVATION_ID_V0 = "formal-audit-detail-projector-v0";
export const FORMAL_REVISER_TASK_DERIVATION_ID_V0 = "reviser-task-projector-v0";

function revision(authority: string, artifactId: string, payload: unknown): RevisionRef {
  const contentHash = hash(payload);
  return { authority, artifactId, revision: contentHash, contentHash };
}

function emptySurfaceAuthority(
  audience: "PROSE_GENERATOR" | "AUDITOR",
  validationSupportRegistry: ValidationSupportRegistryEnvelopeV0,
  eventOrder: { readonly revision: RevisionRef; readonly orderedEvents: readonly [] },
): { readonly authority: SurfaceProjectionAuthorityV0; readonly authorityHash: Sha256; readonly policyHash: Sha256 } {
  const registry = JSON.parse(canonicalJsonStringify(surfaceProjectionRegistrySnapshotV0() as unknown as JsonValue)) as SurfaceProjectionAuthorityV0["registry"];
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
  readonly validators: readonly {
    readonly validatorId: string;
    readonly validatorVersion: string;
  }[];
  readonly codexEntryPin?: {
    readonly entryId: string;
    readonly version: number;
    readonly entryHash: Sha256;
  };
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
  readonly auditorBundleId: string;
  readonly reviserBundleId: string;
  readonly auditorPromptTemplateVersion: string;
  readonly reviserPromptTemplateVersion: string;
  readonly auditorModelRoute: string;
  readonly reviserModelRoute: string;
  readonly codexEntry?: unknown;
  readonly readerDisclosureState?: unknown;
}): MinimalWriterContextInputV0 {
  if (input.artifact.spec.codexUses.length !== 0 || input.artifact.spec.beats.length !== 0) {
    return buildScalarWriterContextInputV0(input);
  }
  if (input.codexEntry !== undefined && input.codexEntry !== null) unsupported("Empty ChapterSpec cannot carry a Codex entry pin");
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
  const formalSourceSpans = [FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0, FORMAL_REVISER_TASK_SOURCE_SPAN_ID_V0];
  const formalDerivations = [FORMAL_BOUND_DRAFT_DERIVATION_ID_V0, FORMAL_AUDIT_DETAIL_DERIVATION_ID_V0, FORMAL_REVISER_TASK_DERIVATION_ID_V0];
  const tokensByField: AgentMachineTokenRegistryV0 = {
    schemaVersion: ["m1-v0", "prose-context-v0"], issueId: [FORMAL_AUDIT_ISSUE_ID_V0], entityId: [], beatId: [],
    artifactId: [], taskId: [FORMAL_REVISER_TASK_ID_V0], evidenceSpanId: [FORMAL_AUDIT_EVIDENCE_SPAN_ID_V0], sourceSpanId: [objectiveSpan, focalizationSpan, ...formalSourceSpans],
    derivationId: [derivationId, ...formalDerivations], scopeId: [...input.artifact.spec.focalization.scopeIds],
    stateAtomId: [], anchorId: [], referenceId: [], requirementId: [], atomId: [],
    claimSchemaId: [], hintId: [], storyEventId: [],
    countingPolicyVersion: [input.artifact.spec.length.countingPolicyVersion],
    taskProjectorVersion: ["reviser-task-projector-v0"],
    bundleId: uniqueMachineTokens([input.bundleId, input.auditorBundleId, input.reviserBundleId]),
    promptTemplateVersion: uniqueMachineTokens([input.promptTemplateVersion, input.auditorPromptTemplateVersion, input.reviserPromptTemplateVersion]),
    modelRoute: uniqueMachineTokens([input.modelRoute, input.auditorModelRoute, input.reviserModelRoute]),
  };
  const machineTokenAuthorityHash = hash(tokensByField);
  return {
    compileInput,
    frozenCandidateSet,
    projectionAuditSnapshot: {
      projectionPolicyHash: prose.policyHash,
      machineTokenAuthority: { authorityHash: machineTokenAuthorityHash, tokensByField },
      registeredDerivationIds: [derivationId, ...formalDerivations].sort(),
      registeredSourceSpanIds: [objectiveSpan, focalizationSpan, ...formalSourceSpans].sort(),
    },
    machineTokenAuthorityHash,
    validators: [{ validatorId: "length", validatorVersion: "v0" }],
  };
}

function unsupported(message: string): never {
  throw Object.assign(new TypeError(`UNSUPPORTED_CANON_CONSTRAINT: ${message}`), {
    code: "UNSUPPORTED_CANON_CONSTRAINT",
  });
}

function unresolved(message: string): never {
  throw Object.assign(new TypeError(`UNRESOLVED_REF: ${message}`), {
    code: "UNRESOLVED_REF",
  });
}

function canonicalSort<T>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => Buffer.compare(
    Buffer.from(canonicalJsonStringify(left as JsonValue), "utf8"),
    Buffer.from(canonicalJsonStringify(right as JsonValue), "utf8"),
  ));
}

function buildScalarWriterContextInputV0(input: {
  readonly artifact: ChapterSpecArtifactV2;
  readonly unboundMentionReport: UnboundMentionReportV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
  readonly bundleId: string;
  readonly promptTemplateVersion: string;
  readonly modelRoute: string;
  readonly auditorBundleId: string;
  readonly reviserBundleId: string;
  readonly auditorPromptTemplateVersion: string;
  readonly reviserPromptTemplateVersion: string;
  readonly auditorModelRoute: string;
  readonly reviserModelRoute: string;
  readonly codexEntry?: unknown;
  readonly readerDisclosureState?: unknown;
}): MinimalWriterContextInputV0 {
  const spec = input.artifact.spec;
  if (spec.beats.length !== 1 || spec.codexUses.length !== 1 || spec.expectedStateDeltas.length !== 0) {
    unsupported("V0 requires exactly one beat, one CodexUse, and no expected-state deltas");
  }
  const beat = spec.beats[0]!;
  const use = spec.codexUses[0]!;
  if (
    !beat.required || use.profile !== "CONSTRAIN" || use.surfaceIntent !== "EXPLICIT" ||
    beat.dependency.kind !== "BOUND" || beat.dependency.codexUseIds.length !== 1 ||
    beat.dependency.codexUseIds[0] !== use.useId || beat.proofCriteria.length !== 1 ||
    beat.orderAfter.length !== 0
  ) unsupported("Only one BOUND CONSTRAIN+EXPLICIT scalar beat is executable");
  if (input.codexEntry === undefined || input.codexEntry === null) {
    unresolved("The sole bound CodexUse has no current Codex entry");
  }
  const parsedEntry = CodexEntrySchema.safeParse(input.codexEntry);
  if (!parsedEntry.success || parsedEntry.data.id !== use.entityId) {
    unresolved("CodexUse does not resolve to its exact current entry");
  }
  if (parsedEntry.data.status === "archived") {
    unresolved("The sole bound CodexUse resolves only to an archived entry");
  }
  if (parsedEntry.data.status !== "active") {
    unsupported("CodexUse must resolve to one current active structured cheat entry");
  }
  if (parsedEntry.data.kind !== "cheat") {
    unsupported("CodexUse must resolve to one current active structured cheat entry");
  }
  const entry = parsedEntry.data;
  if (
    entry.revealChapter !== undefined
    || entry.visibilityRange !== undefined
    || entry.data.currentLevel !== undefined
    || entry.data.progress !== undefined
    || entry.data.abilities.length !== 0
    || entry.data.usageConstraints.length !== 0
    || (entry.data.sideEffects !== undefined && entry.data.sideEffects.length !== 0)
  ) unsupported("The maxLevel adapter rejects every populated Codex semantic outside its exact closed-world slice");
  const registry = JSON.parse(canonicalJsonStringify(surfaceProjectionRegistrySnapshotV0() as unknown as JsonValue)) as SurfaceProjectionAuthorityV0["registry"];
  const scalarRegistry = registry.entries.find((candidate) =>
    candidate.predicateSchemaId === "m1.scalar.number" && candidate.predicateSchemaVersion === 0);
  if (scalarRegistry === undefined) unsupported("The code-owned scalar registry entry is unavailable");
  if (beat.proofCriteria.some((criterion) =>
    criterion.claimSchemaId !== scalarRegistry.claimSchemaId ||
    criterion.claimSchemaVersion !== scalarRegistry.claimSchemaVersion ||
    criterion.expected !== entry.data.maxLevel
  )) unsupported("Every beat proof criterion must equal the exact maxLevel scalar claim");

  const factId = `fact:${entry.id}:data.maxLevel`;
  const atomRef = { kind: "FACT" as const, factId, revision: entry.version };
  const valueSpan = `codex:${entry.id}:data.maxLevel:v${entry.version}`;
  const labelSpan = `codex:${entry.id}:name:v${entry.version}`;
  const fact: FactAtom = {
    factId,
    entityId: entry.id,
    predicateSchemaId: "m1.scalar.number",
    predicateSchemaVersion: 0,
    value: entry.data.maxLevel,
    editorialRevision: entry.version,
    enforcement: "CONSTRAINT",
    sourceSpanId: valueSpan,
  };
  const atomHash = hash(fact);
  const codexEntryHash = hash(entry);
  const atomEnvelope = { atomHash, atom: fact };
  const sourceHandle = {
    stableId: factId,
    authority: `codex-store:${entry.id}`,
    revision: `v${entry.version}`,
    contentHash: atomHash,
  };
  const closurePayload = {
    targetAtomRef: atomRef,
    profile: "CONSTRAIN" as const,
    closureVersion: "profile-closure-v0" as const,
    coverage: [{ component: "CANON_RULE" as const, atomRefs: [atomRef] }],
  };
  const profileClosure: ProfileClosureProofV0 = {
    closureHash: hash(closurePayload),
    payload: closurePayload,
  };
  const eventId = `chapter-event:${input.artifact.artifactId}:${beat.beatId}`;
  const orderedEvents = [{ eventId, index: 0 }];
  const eventOrder = {
    revision: revision("writer-context", `event-order:${input.artifact.artifactId}`, orderedEvents),
    orderedEvents,
  };
  const disclosurePolicyAuthorityRevision = revision(
    "writer-context-public-disclosure-v0",
    `disclosure-policy:${factId}`,
    {
      factId,
      atomHash,
      sourceHandle,
      eventOrderRevision: eventOrder.revision,
      manuscriptSnapshotRevision: input.artifact.planningInputSnapshot,
    },
  );
  const disclosurePolicies = [{
    factId,
    earliestExplicitAt: { kind: "CHAPTER" as const, chapterNumber: spec.chapterNumber },
    preRevealModes: ["NONE" as const],
    allowedHintRefs: [],
    forbiddenAliases: [],
    authorityRevision: disclosurePolicyAuthorityRevision,
  }];
  const retainedReader = input.readerDisclosureState === undefined
    ? undefined
    : PinnedReaderDisclosureStateV0Schema.safeParse(input.readerDisclosureState);
  if (retainedReader !== undefined && (!retainedReader.success || retainedReader.data.payload.factId !== factId)) {
    unsupported("Retained reader disclosure state is not the exact scalar fact authority");
  }
  const readerPayload = retainedReader?.success ? retainedReader.data.payload : {
    manuscriptSnapshotRevision: input.artifact.planningInputSnapshot,
    factId,
    state: "UNREVEALED" as const,
    evidenceSpanRefs: [],
  };
  const readerDisclosureStates = retainedReader?.success ? [retainedReader.data] : [{
    readerStateRevision: {
      authority: "writer-context-scalar-genesis-v0",
      artifactId: `reader-disclosure:${factId}`,
      revision: `source:${sourceHandle.revision}:${codexEntryHash}`,
      contentHash: hash(readerPayload),
    },
    payload: readerPayload,
  }];
  const focalizerId = spec.focalization.mode === "OMNISCIENT"
    ? undefined
    : spec.focalization.mode === "SHIFTING"
      ? beat.focalizationScopeId
      : spec.focalization.scopeIds[0];
  if (spec.focalization.mode !== "OMNISCIENT" && focalizerId === undefined) {
    unsupported("The scalar beat lacks exact focalizer authority");
  }

  const authorityFor = (
    audience: "PROSE_GENERATOR" | "AUDITOR",
    expectedRequestSetHash: Sha256,
  ) => {
    const policyPayload = { policyVersion: "projection-policy-v0", audience };
    const policyHash = hash(policyPayload);
    const spans = canonicalSort([
      { sourceSpanId: valueSpan, contentHash: hash({ entryId: entry.id, version: entry.version, path: "data.maxLevel", value: entry.data.maxLevel }) },
      { sourceSpanId: labelSpan, contentHash: hash({ entryId: entry.id, version: entry.version, path: "name", value: entry.name }) },
    ]);
    const labels = [{ entityId: entry.id, label: entry.name, sourceSpanId: labelSpan }];
    const authorAccess = {
      authorityRevision: revision("codex-store", `author-access:${audience}:${factId}`, { entryId: entry.id, version: entry.version }),
      grants: [{ atomRef, principal: audience === "PROSE_GENERATOR" ? "WRITER" as const : "AUDITOR" as const, readLevel: "FULL" as const }],
    };
    const safeHintDerivationPayload = { registryVersion: "safe-hint-derivations-v0", derivationIds: [] as string[] };
    const safeHintDerivations = { authorityHash: hash(safeHintDerivationPayload), ...safeHintDerivationPayload };
    const authority = {
      expectedRequestSetHash,
      registry,
      expectedRegistryHash: registry.registryHash,
      projectionPolicy: { policyHash, payload: policyPayload },
      expectedProjectionPolicyHash: policyHash,
      sourceSpans: { authorityHash: hash(spans), spans },
      expectedSourceSpanAuthorityHash: hash(spans),
      entityLabels: { authorityHash: hash(labels), labels },
      expectedEntityLabelAuthorityHash: hash(labels),
      eventOrder,
      expectedEventOrderRevision: eventOrder.revision,
      validationSupportRegistry: input.validationSupportRegistry,
      expectedValidationSupportRegistryHash: input.validationSupportRegistry.registryHash,
      authorAccess,
      expectedAuthorAccessHash: hash(authorAccess),
      disclosurePolicies,
      expectedDisclosureAuthorityHash: hash(disclosurePolicies),
      readerDisclosureStates,
      expectedReaderStateAuthorityHash: hash(readerDisclosureStates),
      characterKnowledge: [],
      expectedKnowledgeAuthorityHash: hash([]),
      beliefEvidence: [],
      expectedBeliefEvidenceAuthorityHash: hash([]),
      safeHints: [],
      expectedSafeHintAuthorityHash: hash([]),
      safeHintDerivations,
      expectedSafeHintDerivationAuthorityHash: safeHintDerivations.authorityHash,
      ruleBindings: [],
      expectedRuleBindingAuthorityHash: hash([]),
      profileClosures: [profileClosure],
      expectedProfileClosureAuthorityHash: hash([profileClosure]),
    } satisfies SurfaceProjectionAuthorityV0;
    return { authority, authorityHash: hash(authority), policyHash };
  };
  const provisionalRequestSetHash = hash({ schemaVersion: "surface-projector-v0", requests: [] });
  let prose = authorityFor("PROSE_GENERATOR", provisionalRequestSetHash);
  let auditor = authorityFor("AUDITOR", provisionalRequestSetHash);

  const derivationId = "muses-chapter-field-projector-v0";
  const projected = (text: string, span: string) => ({
    text,
    sourceSpanIds: [span],
    projectionPolicyHash: prose.policyHash,
    targetAudience: "PROSE_GENERATOR" as const,
    derivationId,
  });
  const sourceHandleChapter = {
    stableId: input.artifact.artifactId,
    authority: input.artifact.revision.authority,
    revision: input.artifact.revision.revision,
    contentHash: input.artifact.revision.contentHash,
  };
  const objectiveSpan = `chapter-field:${input.artifact.artifactId}:objective`;
  const focalizationSpan = `chapter-field:${input.artifact.artifactId}:focalization`;
  const beatSpan = `chapter-field:${input.artifact.artifactId}:beat:${beat.beatId}:intent`;
  const focalizationText = `Use ${spec.focalization.mode} focalization${
    spec.focalization.scopeIds.length === 0 ? "" : ` for ${spec.focalization.scopeIds.join(", ")}`
  }`;
  const records = canonicalSort([
    {
      projectionId: `objective:${input.artifact.artifactId}`,
      fieldKind: "OBJECTIVE" as const,
      fieldId: spec.chapterId,
      sourceHandle: sourceHandleChapter,
      sourcePath: ["spec", "objective"] as const,
      sourceTextHash: sha256Utf8(spec.objective),
      proseProjection: projected(spec.objective, objectiveSpan),
    },
    {
      projectionId: `focalization:${input.artifact.artifactId}`,
      fieldKind: "FOCALIZATION_INSTRUCTION" as const,
      fieldId: spec.chapterId,
      sourceHandle: sourceHandleChapter,
      sourcePath: ["spec", "focalization"] as const,
      sourceTextHash: sha256Utf8(focalizationText),
      proseProjection: projected(focalizationText, focalizationSpan),
    },
    {
      projectionId: `beat:${input.artifact.artifactId}:${beat.beatId}`,
      fieldKind: "BEAT_INTENT" as const,
      fieldId: beat.beatId,
      sourceHandle: { ...sourceHandleChapter, stableId: beat.beatId },
      sourcePath: ["spec", "beats", 0, "intent"] as const,
      sourceTextHash: sha256Utf8(beat.intent),
      proseProjection: projected(beat.intent, beatSpan),
    },
  ]);
  const fieldPayload = {
    authorityId: `chapter-fields:${input.artifact.artifactId}`,
    revision: input.artifact.revision.revision,
    projectorVersion: CODE_OWNED_COMPILER_POLICY_PINS_V0.chapterFieldProjectorVersion,
    projectionPolicyHash: prose.policyHash,
    records,
  };
  const chapterFieldProjectionAuthority = { ...fieldPayload, contentHash: hash(fieldPayload) };
  const closureAuthorityPayload = {
    schemaVersion: "codex-use-closure-authority-v0" as const,
    authorityId: `codex-closure:${input.artifact.artifactId}`,
    revision: `${input.artifact.revision.revision}:codex-v${entry.version}:${codexEntryHash}`,
    chapterSpecRevision: input.artifact.revision,
    bindings: [{ codexUseId: use.useId, entityId: entry.id, profile: "CONSTRAIN" as const, targetAtomRefs: [atomRef] }],
  };
  const codexUseClosureAuthority = { contentHash: hash(closureAuthorityPayload), payload: closureAuthorityPayload };
  const atomSource = { atomRef, sourceHandle, atom: atomEnvelope };
  const compileInputFor = () => CompileContextInputV0Schema.parse({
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
    canonicalAtomSources: [atomSource],
    chapterFieldProjectionAuthority,
    expectedChapterFieldProjectionAuthorityHash: chapterFieldProjectionAuthority.contentHash,
    validationSupportRegistry: input.validationSupportRegistry,
    expectedValidationSupportRegistryHash: input.validationSupportRegistry.registryHash,
    eventOrder,
    disclosurePolicies,
    readerDisclosureStates,
    characterKnowledge: [],
    ruleBindings: [],
    policyPins: CODE_OWNED_COMPILER_POLICY_PINS_V0,
  });
  const provisionalCompileInput = compileInputFor();
  const requiredPlan = deriveRequiredPlan(provisionalCompileInput);
  if (
    requiredPlan.requirements.length !== 1
    || requiredPlan.requirements[0]!.codexUseId !== use.useId
    || !requiredPlan.requirements[0]!.effectiveRequired
    || requiredPlan.requirements[0]!.status !== "RESOLVED"
  ) unsupported("The sole BOUND scalar use is not one effective required resolved requirement");
  const proseRequestSet = deriveSurfaceProjectionRequestSetV0(provisionalCompileInput, requiredPlan, "PROSE_GENERATOR");
  const auditorRequestSet = deriveSurfaceProjectionRequestSetV0(provisionalCompileInput, requiredPlan, "AUDITOR");
  prose = authorityFor("PROSE_GENERATOR", hash(proseRequestSet));
  auditor = authorityFor("AUDITOR", hash(auditorRequestSet));
  const compileInput = compileInputFor();
  const candidatePayload = {
    schemaVersion: "frozen-candidate-set-v0" as const,
    candidateSetId: `candidate-set:${input.artifact.artifactId}`,
    revision: `${input.artifact.revision.revision}:codex-v${entry.version}:${codexEntryHash}`,
    candidates: [{
      kind: "CANONICAL_ATOM" as const,
      candidateId: `candidate:${use.useId}:${factId}:v${entry.version}`,
      provenance: "REQUIRED" as const,
      source: "REQUIRED_PLAN" as const,
      sourceHandle,
      provenanceIds: [`beat:${beat.beatId}`, `use:${use.useId}`],
      codexUseId: use.useId,
      beatIds: [beat.beatId],
      profile: "CONSTRAIN" as const,
      atom: atomEnvelope,
      profileClosure,
    }],
  };
  const frozenCandidateSet = FrozenCandidateSetV0Schema.parse({
    ...candidatePayload,
    contentHash: hash(candidatePayload),
  });
  const finalRequirementIds = requiredPlan.requirements.flatMap((requirement) =>
    requirement.atomRefs.map((ref) => finalChecklistRequirementIdV0(requirement.requirementId, ref)));
  const registeredSourceSpanIds = [
    objectiveSpan, focalizationSpan, beatSpan, valueSpan, labelSpan,
    FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0, FORMAL_REVISER_TASK_SOURCE_SPAN_ID_V0,
  ].sort();
  const registeredDerivationIds = [
    derivationId, scalarRegistry.derivationId,
    FORMAL_BOUND_DRAFT_DERIVATION_ID_V0,
    FORMAL_AUDIT_DETAIL_DERIVATION_ID_V0,
    FORMAL_REVISER_TASK_DERIVATION_ID_V0,
  ].sort();
  const tokensByField: AgentMachineTokenRegistryV0 = {
    schemaVersion: ["m1-v0", "prose-context-v0"], issueId: [FORMAL_AUDIT_ISSUE_ID_V0], entityId: [entry.id], beatId: [beat.beatId],
    artifactId: [], taskId: [FORMAL_REVISER_TASK_ID_V0], evidenceSpanId: [FORMAL_AUDIT_EVIDENCE_SPAN_ID_V0], sourceSpanId: registeredSourceSpanIds,
    derivationId: registeredDerivationIds, scopeId: [...spec.focalization.scopeIds],
    stateAtomId: [], anchorId: [], referenceId: [], requirementId: finalRequirementIds, atomId: [factId],
    claimSchemaId: [scalarRegistry.claimSchemaId], hintId: [], storyEventId: [eventId],
    countingPolicyVersion: [spec.length.countingPolicyVersion], taskProjectorVersion: ["reviser-task-projector-v0"],
    bundleId: uniqueMachineTokens([input.bundleId, input.auditorBundleId, input.reviserBundleId]),
    promptTemplateVersion: uniqueMachineTokens([input.promptTemplateVersion, input.auditorPromptTemplateVersion, input.reviserPromptTemplateVersion]),
    modelRoute: uniqueMachineTokens([input.modelRoute, input.auditorModelRoute, input.reviserModelRoute]),
  };
  const machineTokenAuthorityHash = hash(tokensByField);
  return {
    compileInput,
    frozenCandidateSet,
    projectionAuditSnapshot: {
      projectionPolicyHash: prose.policyHash,
      machineTokenAuthority: { authorityHash: machineTokenAuthorityHash, tokensByField },
      registeredDerivationIds,
      registeredSourceSpanIds,
    },
    machineTokenAuthorityHash,
    validators: [
      { validatorId: "length", validatorVersion: "v0" },
      { validatorId: "required-surface", validatorVersion: "v0" },
      { validatorId: "scalar-canon", validatorVersion: "v0" },
      { validatorId: "beat-proof", validatorVersion: "v0" },
    ],
    codexEntryPin: { entryId: entry.id, version: entry.version, entryHash: codexEntryHash },
  };
}
