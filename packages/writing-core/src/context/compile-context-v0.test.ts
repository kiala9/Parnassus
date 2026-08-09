import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import type {
  CompileContextInputV0,
  FactAtom,
  FrozenCandidateSetV0,
  ProjectedText,
  Sha256,
  SurfaceProjectionRequestV0,
} from "@muses/writing-contracts";

import { canonicalJsonStringify, sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import {
  compileContextV0,
  compileUnboundAgentContexts,
  deriveRequiredPlan,
  verifyCompileContextV0,
} from "./compile-context-v0.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";

const hash = (value: unknown): Sha256 => sha256CanonicalJson(value as JsonValue);
const clone = <T>(value: T): T => structuredClone(value);
const revision = (artifactId: string, contentHash = hash({ artifactId })) => ({
  authority: "test",
  artifactId,
  revision: "r1",
  contentHash,
});

function atom(factId = "fact-1", entityId = "entity-1"): FactAtom {
  return {
    factId,
    entityId,
    predicateSchemaId: "m1.enum.status",
    predicateSchemaVersion: 0,
    value: "ACTIVE",
    editorialRevision: 1,
    validFromEventId: "event-0",
    validToEventId: "event-2",
    enforcement: "CONSTRAINT",
    sourceSpanId: `span-${factId}`,
  };
}

function atomRef(factId = "fact-1") {
  return { kind: "FACT" as const, factId, revision: 1 };
}

const PROFILE_COMPONENTS = {
  MENTION: ["IDENTITY", "ALIASES"],
  PARTICIPATE: ["IDENTITY", "CURRENT_STATE", "LOCATION", "POV_RELATION", "BEHAVIOR", "VOICE"],
  OPERATE: ["PRECONDITIONS", "COST", "EFFECT", "DURATION", "EXCEPTIONS", "FAILURE", "CURRENT_AVAILABILITY"],
  CONSTRAIN: ["CANON_RULE"],
  FORESHADOW: ["APPROVED_HINTS", "FORBIDDEN_NAMES", "CERTAINTY"],
  REVEAL: ["EXPLICIT_TRUTH", "DISCLOSURE_DELTA"],
} as const;

function closure(factId = "fact-1", profile: keyof typeof PROFILE_COMPONENTS = "CONSTRAIN") {
  const payload = {
    targetAtomRef: atomRef(factId),
    profile,
    closureVersion: "profile-closure-v0" as const,
    coverage: PROFILE_COMPONENTS[profile].map((component) => ({ component, atomRefs: [atomRef(factId)] })),
  };
  return { closureHash: hash(payload), payload };
}

function projected(
  text: string,
  policy: Sha256,
  audience: "PROSE_GENERATOR" | "AUDITOR" = "PROSE_GENERATOR",
  span = "span-chapter",
): ProjectedText {
  return {
    text,
    sourceSpanIds: [span],
    projectionPolicyHash: policy,
    targetAudience: audience,
    derivationId: "fixture-projection-v0",
  };
}

function requestFor(
  audience: "PROSE_GENERATOR" | "AUDITOR",
  fact: FactAtom,
  useId: string,
  beatId: string,
): SurfaceProjectionRequestV0 {
  return {
    requestId: `request:${audience.toLowerCase()}:${useId}:fact:${fact.factId}:1:${beatId}`,
    atom: { atomHash: hash(fact), atom: fact },
    profile: "CONSTRAIN",
    semanticRole: "STATUS",
    principal: audience === "PROSE_GENERATOR" ? "WRITER" : "AUDITOR",
    audience,
    usage: "MUST_CONSTRAIN",
    surface: "EXPLICIT_ALLOWED",
    beatId,
    atStoryEventId: "event-2",
    chapterNumber: 1,
    provenanceIds: [`beat:${beatId}`, `requirement:requirement:${useId}`],
  };
}

function authorityFor(
  requests: readonly SurfaceProjectionRequestV0[],
  labelPrefix: string,
  options: { readerState?: "UNREVEALED" | "HINTED" | "EXPLICIT"; knowledgeState?: "KNOWS" | "BELIEVES_FALSE"; believedValue?: FactAtom["value"]; withHint?: boolean } = {},
) {
  const registry = surfaceProjectionRegistrySnapshotV0();
  const audience = requests[0]!.audience;
  const policyPayload = { policyVersion: "projection-policy-v0", audience };
  const policyHash = hash(policyPayload);
  const atoms = [...new Map(requests.map((item) => {
    const fact = item.atom.atom as FactAtom;
    return [fact.factId, fact] as const;
  })).values()];
  const labelEntityIds = atoms.flatMap((item) => [
    item.entityId,
    ...(typeof item.value === "object" && item.value !== null && "ownerEntityId" in item.value
      ? [String(item.value.ownerEntityId)] : []),
  ]);
  const labels = [...new Set(labelEntityIds)].sort().map((entityId) => ({
    entityId,
    label: `${labelPrefix} ${entityId}`,
    sourceSpanId: `span-label-${audience.toLowerCase()}-${entityId}`,
  }));
  const hintFact = atoms[0];
  const hintPayload = options.withHint && hintFact !== undefined ? {
    hintId: "hint-1", factId: hintFact.factId, revision: hintFact.editorialRevision,
    modelText: { ...projected("A shadow suggests a hidden constraint.", policyHash, audience, "span-hint"), derivationId: "safe-hint-v0" },
    forbiddenClaims: [{ ...projected("Do not state the hidden canonical value.", policyHash, audience, "span-hint"), derivationId: "safe-hint-v0" }],
  } : undefined;
  const safeHints = hintPayload === undefined ? [] : [{ revisionRef: revision("hint-1", hash(hintPayload)), payload: hintPayload }];
  const beliefEvidence = options.knowledgeState === "BELIEVES_FALSE" ? requests.flatMap((item) => {
    const fact = item.atom.atom as FactAtom;
    if (item.focalizerId === undefined) return [];
    const registryEntry = registry.entries.find((entry) => entry.predicateSchemaId === fact.predicateSchemaId)!;
    const evidenceId = `belief-evidence-${fact.factId}-${item.focalizerId}-${item.beatId}`;
    const payload = {
      evidenceId, focalizerId: item.focalizerId, factId: fact.factId, beatId: item.beatId,
      atStoryEventId: item.atStoryEventId, predicateSchemaId: fact.predicateSchemaId, predicateSchemaVersion: fact.predicateSchemaVersion,
      believedValueHash: hash(options.believedValue),
      modelText: {
        text: String(options.believedValue), sourceSpanIds: [`span-${evidenceId}`], projectionPolicyHash: policyHash,
        targetAudience: item.audience, derivationId: registryEntry.derivationId,
      },
    };
    return [{ revisionRef: revision(evidenceId, hash(payload)), payload }];
  }) : [];
  const spans = [...new Set([
    ...atoms.map((item) => item.sourceSpanId),
    ...labels.map((item) => item.sourceSpanId),
    ...beliefEvidence.flatMap((item) => item.payload.modelText.sourceSpanIds),
    ...(safeHints.length === 0 ? [] : ["span-hint"]),
  ])].sort().map((sourceSpanId) => ({ sourceSpanId, contentHash: hash({ sourceSpanId }) }));
  const orderedEvents = ["event-0", "event-1", "event-2"].map((eventId, index) => ({ eventId, index }));
  const eventOrder = { revision: revision("event-order", hash(orderedEvents)), orderedEvents };
  const supportPayload = {
    registryVersion: "validation-support-v0",
    claimSchemas: registry.entries.map((entry) => ({ claimSchemaId: entry.claimSchemaId, claimSchemaVersion: 0 })),
    claimMatchers: registry.entries.map((entry) => ({
      claimSchemaId: entry.claimSchemaId,
      claimSchemaVersion: 0,
      matcherVersion: entry.matcherVersion,
      matcherKinds: ["TYPED_COMPARATOR" as const],
    })),
    expectedStateDeltaSchemas: registry.entries.map((entry) => ({ schemaId: entry.deltaSchemaId, schemaVersion: 0 })),
    supportedBindingSchemaVersions: ["binding-v1"],
    supportedRuleSubjectKinds: ["ENTITY", "ROLE"] as const,
  };
  const validationSupportRegistry = { registryHash: hash(supportPayload), payload: supportPayload };
  const grantKeys = new Set<string>();
  const grants = requests.flatMap((item) => {
    const key = `${item.atom.atom.factId}:${item.principal}`;
    if (grantKeys.has(key)) return [];
    grantKeys.add(key);
    return [{ atomRef: atomRef(item.atom.atom.factId), principal: item.principal, readLevel: "FULL" as const }];
  });
  const authorAccess = { authorityRevision: revision(`author-access-${audience.toLowerCase()}`), grants };
  const disclosurePolicies = atoms.map((item) => ({
    factId: item.factId,
    preRevealModes: options.withHint ? ["HINT" as const] : ["NONE" as const],
    allowedHintRefs: safeHints.filter((hint) => hint.payload.factId === item.factId).map((hint) => hint.revisionRef),
    forbiddenAliases: [],
    authorityRevision: revision(`disclosure-${item.factId}`),
  }));
  const readerDisclosureStates = atoms.map((item) => {
    const payload = {
      manuscriptSnapshotRevision: revision("manuscript"),
      factId: item.factId,
      state: options.readerState ?? "EXPLICIT" as const,
      evidenceSpanRefs: [],
    };
    return { readerStateRevision: revision(`reader-${item.factId}`, hash(payload)), payload };
  });
  const characterKnowledge = requests.flatMap((item) => {
    const fact = item.atom.atom as FactAtom;
    if (item.focalizerId === undefined) return [];
    const state = options.knowledgeState ?? "KNOWS";
    return [{
      focalizerId: item.focalizerId, factId: fact.factId, beatIds: [item.beatId], state,
      ...(state === "BELIEVES_FALSE" ? { believedValue: options.believedValue } : {}),
      authorityRevision: revision(`knowledge-${fact.factId}`),
    }];
  });
  const safeHintDerivationPayload = { registryVersion: "safe-hint-derivations-v0", derivationIds: options.withHint ? ["safe-hint-v0"] : [] as string[] };
  const safeHintDerivations = { authorityHash: hash(safeHintDerivationPayload), ...safeHintDerivationPayload };
  const ruleBindings: never[] = [];
  const profileClosures = [...new Map(requests.map((item) => {
    const fact = item.atom.atom as FactAtom;
    return [`${item.profile}:${fact.factId}`, closure(fact.factId, item.profile)] as const;
  })).values()];
  const authority = {
    expectedRequestSetHash: hash({
      schemaVersion: "surface-projector-v0",
      requests: [...requests].sort((left, right) => canonicalJsonStringify(left as unknown as JsonValue).localeCompare(canonicalJsonStringify(right as unknown as JsonValue))),
    }),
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
    validationSupportRegistry,
    expectedValidationSupportRegistryHash: validationSupportRegistry.registryHash,
    authorAccess,
    expectedAuthorAccessHash: hash(authorAccess),
    disclosurePolicies,
    expectedDisclosureAuthorityHash: hash(disclosurePolicies),
    readerDisclosureStates,
    expectedReaderStateAuthorityHash: hash(readerDisclosureStates),
    characterKnowledge,
    expectedKnowledgeAuthorityHash: hash(characterKnowledge),
    beliefEvidence,
    expectedBeliefEvidenceAuthorityHash: hash(beliefEvidence),
    safeHints,
    expectedSafeHintAuthorityHash: hash(safeHints),
    safeHintDerivations,
    expectedSafeHintDerivationAuthorityHash: safeHintDerivations.authorityHash,
    ruleBindings,
    expectedRuleBindingAuthorityHash: hash(ruleBindings),
    profileClosures,
    expectedProfileClosureAuthorityHash: hash(profileClosures),
  };
  return { authority, authorityHash: hash(authority), policyHash, validationSupportRegistry, eventOrder };
}

function fixture(options: { auditorLabel?: string } = {}): { input: CompileContextInputV0; candidates: FrozenCandidateSetV0 } {
  const fact = atom();
  const proseRequest = requestFor("PROSE_GENERATOR", fact, "use-1", "beat-1");
  const auditRequest = requestFor("AUDITOR", fact, "use-1", "beat-1");
  const prose = authorityFor([proseRequest], "Public");
  const auditor = authorityFor([auditRequest], options.auditorLabel ?? "Public");
  const spec = {
    schemaVersion: 2 as const,
    chapterId: "chapter-1",
    chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-1",
    objective: "Write the objective",
    narrativeFunctions: ["SETUP" as const],
    riskFlags: [],
    beats: [{
      beatId: "beat-1",
      required: true,
      dependency: { kind: "BOUND" as const, codexUseIds: ["use-1"] as [string] },
      intent: "Advance the scene",
      orderAfter: [],
      proofCriteria: [{ criterionId: "criterion-1", claimSchemaId: "claim.status", claimSchemaVersion: 0, expected: true }],
      expectedStateDeltaIds: [],
    }],
    codexUses: [{ useId: "use-1", entityId: "entity-1", profile: "CONSTRAIN" as const, surfaceIntent: "EXPLICIT" as const, required: false }],
    focalization: { mode: "OMNISCIENT" as const, scopeIds: ["narrator"] },
    length: { target: 2500, minAcceptable: 2100, metric: "CJK_CONTENT_CHARS" as const, includePunctuation: false, countingPolicyVersion: "cjk-v1" },
    expectedStateDeltas: [],
  };
  const chapterBase = {
    artifactId: "chapter-1",
    spec,
    planningInputSnapshot: revision("planning-input"),
    runtimeStampedAt: "2026-08-09T00:00:00.000Z",
  };
  const chapterRevision = revision("chapter-1", hash(chapterBase));
  const reportPayload = {
    candidateHash: hash({ candidate: 1 }),
    memoUtf8Hash: sha256Utf8("memo"),
    memoByteLength: 4,
    planningCatalogSnapshotId: "catalog-1",
    planningCatalogRevision: revision("catalog-1"),
    detectorId: "detector-v0",
    detectorVersion: "0",
    normalizationPolicyVersion: "normalization-v0",
    mentions: [],
  };
  const report = { ...reportPayload, resultHash: hash(reportPayload) };
  const closurePayload = {
    schemaVersion: "codex-use-closure-authority-v0" as const,
    authorityId: "closure-authority",
    revision: "r1",
    chapterSpecRevision: chapterRevision,
    bindings: [{ codexUseId: "use-1", entityId: "entity-1", profile: "CONSTRAIN" as const, targetAtomRefs: [atomRef()] }],
  };
  const closureAuthority = { contentHash: hash(closurePayload), payload: closurePayload };
  const atomHash = hash(fact);
  const sourceHandle = { stableId: "fact-1", authority: "codex", revision: "r1", contentHash: atomHash };
  const atomSource = { atomRef: atomRef(), sourceHandle, atom: { atomHash, atom: fact } };
  const records = [
    { projectionId: "beat-1", fieldKind: "BEAT_INTENT" as const, fieldId: "beat-1", sourceHandle: { stableId: "beat-1", authority: "runtime", revision: "r1", contentHash: chapterRevision.contentHash }, sourcePath: ["spec", "beats", 0, "intent"], sourceTextHash: sha256Utf8(spec.beats[0].intent), proseProjection: projected(spec.beats[0].intent, prose.policyHash) },
    { projectionId: "focalization-1", fieldKind: "FOCALIZATION_INSTRUCTION" as const, fieldId: "chapter-1", sourceHandle: { stableId: "chapter-1", authority: "runtime", revision: "r1", contentHash: chapterRevision.contentHash }, sourcePath: ["spec", "focalization"], sourceTextHash: sha256Utf8("Use omniscient focalization"), proseProjection: projected("Use omniscient focalization", prose.policyHash) },
    { projectionId: "objective-1", fieldKind: "OBJECTIVE" as const, fieldId: "chapter-1", sourceHandle: { stableId: "chapter-1", authority: "runtime", revision: "r1", contentHash: chapterRevision.contentHash }, sourcePath: ["spec", "objective"], sourceTextHash: sha256Utf8(spec.objective), proseProjection: projected(spec.objective, prose.policyHash) },
  ];
  const fieldPayload = { authorityId: "field-authority", revision: "r1", projectorVersion: "muses-chapter-field-projector-v0", projectionPolicyHash: prose.policyHash, records };
  const chapterFieldProjectionAuthority = { ...fieldPayload, contentHash: hash(fieldPayload) };
  const input = {
    schemaVersion: "compile-context-input-v0" as const,
    chapterSpec: { ...chapterBase, revision: chapterRevision },
    expectedChapterSpecRevision: chapterRevision,
    unboundMentionReport: report,
    expectedUnboundMentionReportHash: report.resultHash,
    proseProjectionAuthority: prose.authority,
    expectedProseProjectionAuthorityHash: prose.authorityHash,
    auditorProjectionAuthority: auditor.authority,
    expectedAuditorProjectionAuthorityHash: auditor.authorityHash,
    codexUseClosureAuthority: closureAuthority,
    expectedCodexUseClosureAuthorityHash: closureAuthority.contentHash,
    canonicalAtomSources: [atomSource],
    chapterFieldProjectionAuthority,
    validationSupportRegistry: prose.validationSupportRegistry,
    expectedValidationSupportRegistryHash: prose.validationSupportRegistry.registryHash,
    eventOrder: prose.eventOrder,
    disclosurePolicies: prose.authority.disclosurePolicies,
    readerDisclosureStates: prose.authority.readerDisclosureStates,
    characterKnowledge: [],
    ruleBindings: [],
    policyPins: {
      compilerVersion: "muses-context-compiler-v0" as const,
      canonicalSerializationVersion: "muses-canonical-json-v0" as const,
      tokenizerId: "muses-context-tokenizer-v0" as const,
      tokenizerVersion: "0" as const,
      packerVersion: "muses-context-packer-v0" as const,
      workPolicyVersion: "muses-context-work-v0" as const,
      chapterFieldProjectorVersion: "muses-chapter-field-projector-v0" as const,
    },
  } satisfies CompileContextInputV0;
  const candidate = {
    kind: "CANONICAL_ATOM" as const,
    candidateId: "candidate-1",
    provenance: "REQUIRED" as const,
    source: "REQUIRED_PLAN" as const,
    sourceHandle,
    provenanceIds: ["use:use-1"],
    codexUseId: "use-1",
    beatIds: ["beat-1"],
    profile: "CONSTRAIN" as const,
    atom: atomSource.atom,
    profileClosure: closure(),
  };
  const candidatePayload = { schemaVersion: "frozen-candidate-set-v0" as const, candidateSetId: "candidate-set-1", revision: "r1", candidates: [candidate] };
  const candidates = { ...candidatePayload, contentHash: hash(candidatePayload) } satisfies FrozenCandidateSetV0;
  return { input, candidates };
}

function rehashChapterAndClosure(input: CompileContextInputV0): void {
  const chapterBase = {
    artifactId: input.chapterSpec.artifactId,
    spec: input.chapterSpec.spec,
    planningInputSnapshot: input.chapterSpec.planningInputSnapshot,
    runtimeStampedAt: input.chapterSpec.runtimeStampedAt,
  };
  const chapterRevision = revision(input.chapterSpec.artifactId, hash(chapterBase));
  input.chapterSpec.revision = chapterRevision;
  input.expectedChapterSpecRevision = chapterRevision;
  input.codexUseClosureAuthority.payload.chapterSpecRevision = chapterRevision;
  input.codexUseClosureAuthority.contentHash = hash(input.codexUseClosureAuthority.payload);
  input.expectedCodexUseClosureAuthorityHash = input.codexUseClosureAuthority.contentHash;
}

function rehashCandidateSet(candidates: FrozenCandidateSetV0): void {
  candidates.contentHash = hash({
    schemaVersion: candidates.schemaVersion,
    candidateSetId: candidates.candidateSetId,
    revision: candidates.revision,
    candidates: candidates.candidates,
  });
}

function sameProfileMultiUseFixture(): { input: CompileContextInputV0; candidates: FrozenCandidateSetV0 } {
  const result = fixture();
  const { input, candidates } = result;
  input.chapterSpec.spec.codexUses.push({
    useId: "use-2", entityId: "entity-1", profile: "CONSTRAIN", surfaceIntent: "EXPLICIT", required: false,
  });
  const beat = input.chapterSpec.spec.beats[0]!;
  if (beat.dependency.kind !== "BOUND") throw new Error("fixture invariant");
  beat.dependency.codexUseIds.push("use-2");
  input.codexUseClosureAuthority.payload.bindings.push({
    codexUseId: "use-2", entityId: "entity-1", profile: "CONSTRAIN", targetAtomRefs: [atomRef()],
  });
  rehashChapterAndClosure(input);

  const fact = input.canonicalAtomSources[0]!.atom.atom as FactAtom;
  const prose = authorityFor([
    requestFor("PROSE_GENERATOR", fact, "use-1", "beat-1"),
    requestFor("PROSE_GENERATOR", fact, "use-2", "beat-1"),
  ], "Public");
  const auditor = authorityFor([
    requestFor("AUDITOR", fact, "use-1", "beat-1"),
    requestFor("AUDITOR", fact, "use-2", "beat-1"),
  ], "Public");
  input.proseProjectionAuthority = prose.authority;
  input.expectedProseProjectionAuthorityHash = prose.authorityHash;
  input.auditorProjectionAuthority = auditor.authority;
  input.expectedAuditorProjectionAuthorityHash = auditor.authorityHash;
  input.validationSupportRegistry = prose.validationSupportRegistry;
  input.expectedValidationSupportRegistryHash = prose.validationSupportRegistry.registryHash;
  input.eventOrder = prose.eventOrder;
  input.disclosurePolicies = prose.authority.disclosurePolicies;
  input.readerDisclosureStates = prose.authority.readerDisclosureStates;

  candidates.candidates.push({
    ...clone(candidates.candidates[0]!), candidateId: "candidate-2", codexUseId: "use-2", provenanceIds: ["use:use-2"],
  });
  rehashCandidateSet(candidates);
  return result;
}

function focalizedFixture(options: { knowledgeState?: "KNOWS" | "BELIEVES_FALSE"; believedValue?: FactAtom["value"]; readerState?: "UNREVEALED" | "EXPLICIT" } = {}) {
  const result = fixture();
  const { input } = result;
  input.chapterSpec.spec.focalization = { mode: "SINGLE", scopeIds: ["character-1"] };
  rehashChapterAndClosure(input);
  const fact = input.canonicalAtomSources[0]!.atom.atom as FactAtom;
  const proseRequest = { ...requestFor("PROSE_GENERATOR", fact, "use-1", "beat-1"), focalizerId: "character-1" };
  const auditRequest = { ...requestFor("AUDITOR", fact, "use-1", "beat-1"), focalizerId: "character-1" };
  const authorityOptions = {
    knowledgeState: options.knowledgeState,
    believedValue: options.believedValue,
    readerState: options.readerState,
  };
  const prose = authorityFor([proseRequest], "Public", authorityOptions);
  const auditor = authorityFor([auditRequest], "Auditor", authorityOptions);
  input.proseProjectionAuthority = prose.authority;
  input.expectedProseProjectionAuthorityHash = prose.authorityHash;
  input.auditorProjectionAuthority = auditor.authority;
  input.expectedAuditorProjectionAuthorityHash = auditor.authorityHash;
  input.validationSupportRegistry = prose.validationSupportRegistry;
  input.expectedValidationSupportRegistryHash = prose.validationSupportRegistry.registryHash;
  input.eventOrder = prose.eventOrder;
  input.disclosurePolicies = prose.authority.disclosurePolicies;
  input.readerDisclosureStates = prose.authority.readerDisclosureStates;
  input.characterKnowledge = prose.authority.characterKnowledge;
  const focalRecord = input.chapterFieldProjectionAuthority.records.find((item) => item.fieldKind === "FOCALIZATION_INSTRUCTION")!;
  focalRecord.sourceTextHash = sha256Utf8("Stay within character-1 knowledge");
  focalRecord.proseProjection = projected("Stay within character-1 knowledge", prose.policyHash);
  input.chapterFieldProjectionAuthority.projectionPolicyHash = prose.policyHash;
  input.chapterFieldProjectionAuthority.contentHash = hash({
    authorityId: input.chapterFieldProjectionAuthority.authorityId,
    revision: input.chapterFieldProjectionAuthority.revision,
    projectorVersion: input.chapterFieldProjectionAuthority.projectorVersion,
    projectionPolicyHash: input.chapterFieldProjectionAuthority.projectionPolicyHash,
    records: input.chapterFieldProjectionAuthority.records,
  });
  return result;
}

function futureHintFixture(withHint: boolean) {
  const result = fixture();
  const { input, candidates } = result;
  input.chapterSpec.spec.codexUses[0]!.profile = "FORESHADOW";
  input.chapterSpec.spec.codexUses[0]!.surfaceIntent = "IMPLICIT";
  input.codexUseClosureAuthority.payload.bindings[0]!.profile = "FORESHADOW";
  rehashChapterAndClosure(input);
  const fact = {
    ...(input.canonicalAtomSources[0]!.atom.atom as FactAtom),
    predicateSchemaId: "m1.ownership",
    value: { ownerEntityId: "owner-secret" },
  } satisfies FactAtom;
  const atomHash = hash(fact);
  input.canonicalAtomSources[0]!.atom = { atomHash, atom: fact };
  input.canonicalAtomSources[0]!.sourceHandle.contentHash = atomHash;
  candidates.candidates[0]!.atom = { atomHash, atom: fact };
  candidates.candidates[0]!.sourceHandle.contentHash = atomHash;
  const proseRequest = { ...requestFor("PROSE_GENERATOR", fact, "use-1", "beat-1"), profile: "FORESHADOW" as const, semanticRole: "OWNERSHIP" as const, usage: "MUST_SURFACE" as const, surface: "HINT_ONLY" as const };
  const auditRequest = { ...requestFor("AUDITOR", fact, "use-1", "beat-1"), profile: "FORESHADOW" as const, semanticRole: "OWNERSHIP" as const, usage: "MUST_SURFACE" as const };
  const prose = authorityFor([proseRequest], "Canonical Secret", { readerState: "UNREVEALED", withHint });
  const auditor = authorityFor([auditRequest], "Auditor Truth", { readerState: "EXPLICIT" });
  input.proseProjectionAuthority = prose.authority;
  input.expectedProseProjectionAuthorityHash = prose.authorityHash;
  input.auditorProjectionAuthority = auditor.authority;
  input.expectedAuditorProjectionAuthorityHash = auditor.authorityHash;
  input.validationSupportRegistry = prose.validationSupportRegistry;
  input.expectedValidationSupportRegistryHash = prose.validationSupportRegistry.registryHash;
  input.eventOrder = prose.eventOrder;
  input.disclosurePolicies = prose.authority.disclosurePolicies;
  input.readerDisclosureStates = prose.authority.readerDisclosureStates;
  candidates.candidates[0]!.profile = "FORESHADOW";
  candidates.candidates[0]!.profileClosure = closure("fact-1", "FORESHADOW");
  rehashCandidateSet(candidates);
  return result;
}

describe("compileContextV0", () => {
  it("derives effective required closure and returns one frozen identity-free READY result", () => {
    const { input, candidates } = fixture();
    const plan = deriveRequiredPlan(input);
    expect(plan.blockers).toEqual([]);
    expect(plan.requirements[0]).toMatchObject({ effectiveRequired: true, status: "RESOLVED", atomRefs: [atomRef()] });

    const result = compileContextV0(input, candidates);
    expect(result.status, JSON.stringify(result)).toBe("READY");
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.requirements)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/executionContextId|agentContextId|bundleHash|validationPlanHash/);
    if (result.status === "READY") {
      expect(result.packTrace.candidateSet).toEqual(candidates);
      expect(result.contexts.proseContext.canonicalConstraints).toHaveLength(1);
      expect(result.validation.claimMatchers).toHaveLength(1);
      expect(result.evidence.entries.find((entry) => entry.category === "CANONICAL_ATOM")?.handles).toEqual([input.canonicalAtomSources[0]!.sourceHandle]);
    }
    expect(compileUnboundAgentContexts(input, candidates)).toEqual(result);
    expect(verifyCompileContextV0(result, input, candidates)).toEqual(result);
  });

  it("cryptographically rejects stale closure and atom payload commitments", () => {
    const { input, candidates } = fixture();
    const staleClosure = clone(input);
    staleClosure.codexUseClosureAuthority.payload.authorityId = "forged-authority";
    expect(compileContextV0(staleClosure, candidates)).toMatchObject({
      status: "BLOCKED",
      blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" })]),
    });

    const selfConsistentAtomForgery = clone(input);
    selfConsistentAtomForgery.canonicalAtomSources[0]!.atom.atom.value = "INACTIVE";
    const forgedHash = hash(selfConsistentAtomForgery.canonicalAtomSources[0]!.atom.atom);
    selfConsistentAtomForgery.canonicalAtomSources[0]!.atom.atomHash = forgedHash;
    selfConsistentAtomForgery.canonicalAtomSources[0]!.sourceHandle.contentHash = forgedHash;
    expect(compileContextV0(selfConsistentAtomForgery, candidates)).toMatchObject({
      status: "BLOCKED",
      blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" })]),
    });
  });

  it("isolates multiple same-profile uses while allowing their candidates to share one source identity", () => {
    const { input, candidates } = sameProfileMultiUseFixture();
    const plan = deriveRequiredPlan(input);
    expect(plan.blockers, JSON.stringify(plan.blockers)).toEqual([]);
    expect(plan.requirements.map((item) => item.codexUseId)).toEqual(["use-1", "use-2"]);
    expect(plan.requirements.every((item) => item.effectiveRequired && item.status === "RESOLVED")).toBe(true);
    expect(candidates.candidates[0]!.sourceHandle).toEqual(candidates.candidates[1]!.sourceHandle);
    const result = compileContextV0(input, candidates);
    expect(result.status, JSON.stringify(result)).toBe("READY");
    if (result.status === "READY") {
      expect(result.requirements).toHaveLength(2);
      expect(result.packTrace.entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ candidateId: "candidate-2", action: "DEDUPE", relatedCandidateId: "candidate-1" }),
      ]));
    }
  });

  it("rejects NONE, empty/dangling BOUND data and reports authenticated unbound mentions", () => {
    const { input, candidates } = fixture();
    const none = clone(input) as unknown as { chapterSpec: { spec: { beats: Array<{ dependency: unknown }> } } };
    none.chapterSpec.spec.beats[0]!.dependency = { kind: "NONE" };
    expect(() => compileContextV0(none as unknown as CompileContextInputV0, candidates)).toThrow(/INCOMPLETE_CONTEXT_CONTRACT/);

    const empty = clone(input);
    empty.chapterSpec.spec.beats[0]!.dependency.codexUseIds = [] as unknown as [string, ...string[]];
    expect(() => compileContextV0(empty, candidates)).toThrow(/INCOMPLETE_CONTEXT_CONTRACT/);

    const dangling = clone(input);
    dangling.chapterSpec.spec.beats[0]!.dependency.codexUseIds = ["missing-use"];
    rehashChapterAndClosure(dangling);
    expect(compileContextV0(dangling, candidates)).toMatchObject({
      status: "BLOCKED", blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTRACT_EDGE_MISMATCH" })]),
    });

    const unbound = clone(input);
    unbound.unboundMentionReport.mentions.push({ mentionId: "mention-1", detectedSurfaceHash: sha256Utf8("Unknown") });
    const reportPayload = {
      candidateHash: unbound.unboundMentionReport.candidateHash,
      memoUtf8Hash: unbound.unboundMentionReport.memoUtf8Hash,
      memoByteLength: unbound.unboundMentionReport.memoByteLength,
      planningCatalogSnapshotId: unbound.unboundMentionReport.planningCatalogSnapshotId,
      planningCatalogRevision: unbound.unboundMentionReport.planningCatalogRevision,
      detectorId: unbound.unboundMentionReport.detectorId,
      detectorVersion: unbound.unboundMentionReport.detectorVersion,
      normalizationPolicyVersion: unbound.unboundMentionReport.normalizationPolicyVersion,
      mentions: unbound.unboundMentionReport.mentions,
    };
    unbound.unboundMentionReport.resultHash = hash(reportPayload);
    unbound.expectedUnboundMentionReportHash = unbound.unboundMentionReport.resultHash;
    expect(compileContextV0(unbound, candidates)).toMatchObject({
      status: "BLOCKED", blockers: expect.arrayContaining([expect.objectContaining({ code: "UNBOUND_CODEX_MENTION" })]),
    });
  });

  it("keeps Auditor-only text out of the shared prose context", () => {
    const { input, candidates } = fixture({ auditorLabel: "AUDITOR-SECRET" });
    const result = compileContextV0(input, candidates);
    expect(result.status).toBe("READY");
    if (result.status === "READY") {
      expect(JSON.stringify(result.contexts.proseContext)).not.toContain("AUDITOR-SECRET");
      expect(JSON.stringify(result.contexts.auditorOnlyProjections)).toContain("AUDITOR-SECRET");
    }
  });

  it("projects BELIEVES_FALSE from pinned belief evidence without leaking canonical truth", () => {
    const { input, candidates } = focalizedFixture({ knowledgeState: "BELIEVES_FALSE", believedValue: "INACTIVE", readerState: "EXPLICIT" });
    const result = compileContextV0(input, candidates);
    expect(result.status, JSON.stringify(result)).toBe("READY");
    if (result.status === "READY") {
      const prose = JSON.stringify(result.contexts.proseContext);
      expect(prose).toContain("INACTIVE");
      expect(result.contexts.proseContext.canonicalConstraints[0]!.modelPayload.value).toMatchObject({
        text: "INACTIVE", sourceSpanIds: ["span-belief-evidence-fact-1-character-1-beat-1"],
      });
      expect(result.contexts.proseContext.canonicalConstraints[0]!.modelPayload.value?.sourceSpanIds).not.toContain("span-fact-1");
      expect(result.validation.characterKnowledge).toEqual(expect.arrayContaining([
        expect.objectContaining({ focalizerId: "character-1", state: "BELIEVES_FALSE", believedValue: "INACTIVE" }),
      ]));
    }
  });

  it("emits an opaque constraint for an unrevealed forbidden surface", () => {
    const { input, candidates } = focalizedFixture({ knowledgeState: "KNOWS", readerState: "UNREVEALED" });
    input.chapterSpec.spec.codexUses[0]!.surfaceIntent = "NONE";
    rehashChapterAndClosure(input);
    const fact = input.canonicalAtomSources[0]!.atom.atom as FactAtom;
    const prose = authorityFor([
      { ...requestFor("PROSE_GENERATOR", fact, "use-1", "beat-1"), focalizerId: "character-1", surface: "FORBIDDEN" },
    ], "Public", { knowledgeState: "KNOWS", readerState: "UNREVEALED" });
    const auditor = authorityFor([
      { ...requestFor("AUDITOR", fact, "use-1", "beat-1"), focalizerId: "character-1" },
    ], "Auditor", { knowledgeState: "KNOWS", readerState: "UNREVEALED" });
    input.proseProjectionAuthority = prose.authority;
    input.expectedProseProjectionAuthorityHash = prose.authorityHash;
    input.auditorProjectionAuthority = auditor.authority;
    input.expectedAuditorProjectionAuthorityHash = auditor.authorityHash;
    input.disclosurePolicies = prose.authority.disclosurePolicies;
    input.readerDisclosureStates = prose.authority.readerDisclosureStates;
    input.characterKnowledge = prose.authority.characterKnowledge;
    const result = compileContextV0(input, candidates);
    expect(result.status, JSON.stringify(result)).toBe("READY");
    if (result.status === "READY") {
      expect(result.contexts.proseContext.canonicalConstraints[0]!.writerView).toBe("OPAQUE_CONSTRAINT");
      expect(JSON.stringify(result.contexts.proseContext)).not.toContain("ACTIVE");
    }
  });

  it("surfaces an unrevealed future fact only through a pinned SafeHint and fails closed without it", () => {
    const hinted = futureHintFixture(true);
    const ready = compileContextV0(hinted.input, hinted.candidates);
    expect(ready.status, JSON.stringify(ready)).toBe("READY");
    if (ready.status === "READY") {
      const hint = ready.contexts.proseContext.hintOnly[0]!;
      expect(hint.surfaceEvidence.kind).toBe("APPROVED_HINT");
      expect(JSON.stringify(hint)).toContain("A shadow suggests a hidden constraint.");
      expect(JSON.stringify(hint)).not.toContain("Canonical Secret");
    }

    const missing = futureHintFixture(false);
    expect(compileContextV0(missing.input, missing.candidates)).toMatchObject({
      status: "BLOCKED",
      blockers: expect.arrayContaining([expect.objectContaining({ code: "UNSUPPORTED_PROJECTION" })]),
    });
  });

  it("drops optional widening and ignores unread atom sources in evidence", () => {
    const { input, candidates } = fixture();
    const widened = clone(candidates);
    widened.candidates.push({
      ...clone(widened.candidates[0]!),
      candidateId: "candidate-2",
      provenance: "OPTIONAL",
      source: "CONTEXT_SCOUT",
      provenanceIds: ["scout:2"],
      profileClosure: { ...clone(widened.candidates[0]!.profileClosure), closureHash: hash({ widened: true }) },
    });
    const widenedPayload = { schemaVersion: widened.schemaVersion, candidateSetId: widened.candidateSetId, revision: widened.revision, candidates: widened.candidates };
    widened.contentHash = hash(widenedPayload);
    const unusedFact = atom("fact-9", "entity-9");
    const unusedHash = hash(unusedFact);
    const withUnread = clone(input);
    withUnread.canonicalAtomSources.push({ atomRef: atomRef("fact-9"), sourceHandle: { stableId: "fact-9", authority: "codex", revision: "r1", contentHash: unusedHash }, atom: { atomHash: unusedHash, atom: unusedFact } });
    const result = compileContextV0(withUnread, widened);
    expect(result.status).toBe("READY");
    if (result.status === "READY") {
      expect(result.packTrace.entries).toEqual(expect.arrayContaining([expect.objectContaining({ candidateId: "candidate-2", action: "DROP_OPTIONAL_CONFLICT" })]));
      expect(result.evidence.entries.find((entry) => entry.category === "CANONICAL_ATOM")?.handles).toHaveLength(1);
    }
  });

  it("merges an exact optional duplicate into its required representative", () => {
    const { input, candidates } = fixture();
    const merged = clone(candidates);
    merged.candidates.push({
      ...clone(merged.candidates[0]!), candidateId: "candidate-2", provenance: "OPTIONAL", source: "CONTEXT_SCOUT", provenanceIds: ["scout:2"],
    });
    rehashCandidateSet(merged);
    const result = compileContextV0(input, merged);
    expect(result.status).toBe("READY");
    if (result.status === "READY") {
      expect(result.packTrace.entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ candidateId: "candidate-2", action: "MERGE_OPTIONAL_PROVENANCE", relatedCandidateId: "candidate-1" }),
      ]));
      expect(result.stats.token.admittedOptionalTokens).toBe(0);
    }
  });

  it("routes every admitted projected candidate kind into its formal prose section and read evidence", () => {
    const { input, candidates } = fixture();
    const addProjected = (
      kind: "CONTINUITY" | "ANCHOR" | "STYLE" | "REFERENCE_TEXT",
      candidateId: string,
      stableId: string,
      provenance: "REQUIRED" | "OPTIONAL",
      text: string,
    ) => {
      candidates.candidates.push({
        kind, candidateId, provenance, source: provenance === "REQUIRED" ? "OUTLINE" : "CONTEXT_SCOUT",
        sourceHandle: { stableId, authority: "fixture-projected", revision: "r1", contentHash: hash({ stableId, text }) },
        provenanceIds: [`source:${stableId}`], projectedText: projected(text, input.proseProjectionAuthority.expectedProjectionPolicyHash),
        ...(kind === "REFERENCE_TEXT" ? { nonCanonicalFlavor: true } : {}),
      });
    };
    addProjected("CONTINUITY", "candidate-2", "continuity-1", "REQUIRED", "Continuity state");
    addProjected("ANCHOR", "candidate-3", "anchor-1", "REQUIRED", "Anchor text");
    addProjected("STYLE", "candidate-4", "style-1", "REQUIRED", "Style rule");
    addProjected("REFERENCE_TEXT", "candidate-5", "reference-core", "REQUIRED", "r".repeat(4_000));
    addProjected("REFERENCE_TEXT", "candidate-6", "reference-optional", "OPTIONAL", "Optional flavor");
    rehashCandidateSet(candidates);
    const result = compileContextV0(input, candidates);
    expect(result.status, JSON.stringify(result)).toBe("READY");
    if (result.status === "READY") {
      expect(result.packTrace.entries).toEqual(expect.arrayContaining([expect.objectContaining({ candidateId: "candidate-6", action: "ADMIT_OPTIONAL" })]));
      expect(result.contexts.proseContext.continuity.stateAtoms[0]).toMatchObject({ stateAtomId: "continuity-1", renderedText: { text: "Continuity state" } });
      expect(result.contexts.proseContext.proseAnchors[0]).toMatchObject({ anchorId: "anchor-1", text: { text: "Anchor text" } });
      expect(result.contexts.proseContext.styleRules[0]).toMatchObject({ text: "Style rule" });
      expect(result.contexts.proseContext.optionalEnrichment.map((item) => item.referenceId)).toEqual(["reference-core", "reference-optional"]);
      expect(result.evidence.entries.find((item) => item.category === "REFERENCE_TEXT")?.handles.map((item) => item.stableId)).toEqual(["reference-core", "reference-optional"]);
    }
  });

  it("uses the code-owned typed registered-short renderer and remeasures its exact token delta", () => {
    const { input, candidates } = fixture();
    candidates.candidates[0]!.provenanceIds = Array.from(
      { length: 900 },
      (_, index) => `p-${String(index).padStart(4, "0")}-${"x".repeat(72)}`,
    );
    rehashCandidateSet(candidates);
    const result = compileContextV0(input, candidates);
    expect(result.status, JSON.stringify(result)).toBe("READY");
    if (result.status === "READY") {
      const accounting = result.packTrace.candidateTokens[0]!;
      const compression = result.packTrace.entries.find((item) => item.action === "USE_REGISTERED_SHORT_RENDERING")!;
      expect(accounting.fullTokens).toBeGreaterThan(14_000);
      expect(accounting.registeredShortTokens).toBeLessThan(accounting.fullTokens);
      expect(compression.beforeTokens - compression.afterTokens).toBe(accounting.fullTokens - accounting.registeredShortTokens!);
      expect(result.stats.token.requiredCoreTokens).toBe(accounting.registeredShortTokens);
      expect(result.stats.token.requiredShortRenderingCount).toBe(1);
    }
  });

  it("is byte-stable across property-order permutations and returns fresh recursively frozen values", () => {
    const { input, candidates } = fixture();
    const permutedCandidate = { ...clone(candidates.candidates[0]!) };
    const permuted = { ...clone(candidates), candidates: [permutedCandidate] };
    const first = compileContextV0(input, candidates);
    const second = compileContextV0(clone(input), permuted);
    expect(canonicalJsonStringify(first as unknown as JsonValue)).toBe(canonicalJsonStringify(second as unknown as JsonValue));
    expect(first).not.toBe(second);
    expect(Object.isFrozen(second)).toBe(true);
    if (second.status === "READY") {
      expect(Object.isFrozen(second.contexts.proseContext.chapter.writerBeats[0]!.instruction)).toBe(true);
      expect(Object.isFrozen(second.packTrace.candidateSet.candidates[0])).toBe(true);
    }
  });

  it("packs exactly at the code-owned cap and blocks required core at cap plus one with no usable contexts", () => {
    const make = (textLength: number) => {
      const base = fixture();
      const text = "x".repeat(textLength);
      base.candidates.candidates.push({
        kind: "REFERENCE_TEXT", candidateId: "candidate-2", provenance: "REQUIRED", source: "OUTLINE",
        sourceHandle: { stableId: "reference-1", authority: "outline", revision: "r1", contentHash: hash({ text }) },
        provenanceIds: ["outline:reference-1"], projectedText: projected(text, base.input.proseProjectionAuthority.expectedProjectionPolicyHash),
        nonCanonicalFlavor: false,
      });
      rehashCandidateSet(base.candidates);
      return base;
    };
    const tokenCountOf = (candidate: FrozenCandidateSetV0["candidates"][number]) =>
      Math.max(1, Math.ceil(Buffer.byteLength(canonicalJsonStringify(candidate as unknown as JsonValue), "utf8") / 4));
    const base = fixture();
    const baseTokens = tokenCountOf(base.candidates.candidates[0]!);
    const canonical = base.candidates.candidates[0]!;
    if (canonical.kind !== "CANONICAL_ATOM") throw new Error("fixture invariant");
    const baseShortTokens = Math.ceil(Buffer.byteLength(canonicalJsonStringify({
      schemaVersion: "registered-short-canonical-atom-v0",
      candidateId: canonical.candidateId,
      codexUseId: canonical.codexUseId,
      beatIds: canonical.beatIds,
      profile: canonical.profile,
      atom: canonical.atom,
    } as JsonValue), "utf8") / 4);
    const baseShortSaving = baseTokens - baseShortTokens;
    const findLength = (targetTokens: number) => {
      let low = 0;
      let high = 65_536;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        const candidate = make(mid).candidates.candidates[1]!;
        if (tokenCountOf(candidate) < targetTokens) low = mid + 1;
        else high = mid;
      }
      return low;
    };
    const atCap = make(findLength(14_000 - baseTokens));
    const ready = compileContextV0(atCap.input, atCap.candidates);
    expect(ready.status, JSON.stringify(ready)).toBe("READY");
    if (ready.status === "READY") expect(ready.stats.token.totalPackedTokens).toBe(14_000);

    const above = make(findLength(14_001 + baseShortSaving - baseTokens));
    const blocked = compileContextV0(above.input, above.candidates);
    expect(blocked).toMatchObject({
      status: "BLOCKED", stats: { token: { requiredCoreTokens: 14_001 } },
      blockers: expect.arrayContaining([expect.objectContaining({ code: "CORE_OVER_BUDGET" })]),
    });
    expect("contexts" in blocked).toBe(false);
  });

  it("verifier rejects omitted/replaced candidate universes despite unchanged opaque set hashes", () => {
    const { input, candidates } = fixture();
    const result = compileContextV0(input, candidates);
    expect(result.status).toBe("READY");
    if (result.status !== "READY") return;
    const omitted = clone(result);
    omitted.packTrace.candidateSet.candidates = [];
    omitted.packTrace.candidateTokens = [];
    omitted.packTrace.entries = [];
    expect(() => verifyCompileContextV0(omitted, input, candidates)).toThrow(/CONTEXT_HASH_MISMATCH/);

    const replaced = clone(result);
    replaced.packTrace.candidateSet.candidates[0]!.sourceHandle.stableId = "replacement";
    expect(replaced.packTrace.candidateSet.contentHash).toBe(result.packTrace.candidateSet.contentHash);
    expect(() => verifyCompileContextV0(replaced, input, candidates)).toThrow(/CONTEXT_HASH_MISMATCH/);

    const receiptTamper = clone(result);
    receiptTamper.requiredCoreHash = hash({ forged: true });
    expect(() => verifyCompileContextV0(receiptTamper, input, candidates)).toThrow(/CONTEXT_HASH_MISMATCH/);
  });

  it("rejects accessors, cycles, and sparse arrays without evaluating attacker code", () => {
    const { input, candidates } = fixture();
    let getterCalls = 0;
    const accessor = clone(input) as CompileContextInputV0;
    Object.defineProperty(accessor, "expectedChapterSpecRevision", {
      enumerable: true,
      get() { getterCalls += 1; return input.expectedChapterSpecRevision; },
    });
    expect(() => compileContextV0(accessor, candidates)).toThrow(/INCOMPLETE_CONTEXT_CONTRACT/);
    expect(getterCalls).toBe(0);

    const cyclic = clone(input) as unknown as Record<string, unknown>;
    cyclic.cycle = cyclic;
    expect(() => compileContextV0(cyclic as unknown as CompileContextInputV0, candidates)).toThrow(/INCOMPLETE_CONTEXT_CONTRACT/);

    const sparse = clone(candidates) as unknown as { candidates: unknown[] };
    sparse.candidates = Array(1);
    expect(() => compileContextV0(input, sparse as unknown as FrozenCandidateSetV0)).toThrow(/INCOMPLETE_CONTEXT_CONTRACT/);
  });

  it("is a static synchronous pure module with no runtime owners", () => {
    const source = readFileSync(new URL("./compile-context-v0.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/node:fs|fetch\(|Router|Scout|EventBus|Date\.now|new Date|setTimeout|Promise</);
  });
});
