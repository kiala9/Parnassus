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
  options: { audience?: "PROSE_GENERATOR" | "AUDITOR"; readerState?: "UNREVEALED" | "HINTED" | "EXPLICIT"; knowledgeState?: "KNOWS" | "BELIEVES_FALSE"; believedValue?: FactAtom["value"]; withHint?: boolean } = {},
) {
  const registry = surfaceProjectionRegistrySnapshotV0();
  const audience = requests[0]?.audience ?? options.audience;
  if (audience === undefined) throw new Error("empty authority fixture requires an audience");
  const audienceKey = audience.toLowerCase();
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
    hintId: `hint-${audienceKey}-1`, factId: hintFact.factId, revision: hintFact.editorialRevision,
    modelText: { ...projected("A shadow suggests a hidden constraint.", policyHash, audience, "span-hint"), derivationId: "safe-hint-v0" },
    forbiddenClaims: [{ ...projected("Do not state the hidden canonical value.", policyHash, audience, "span-hint"), derivationId: "safe-hint-v0" }],
  } : undefined;
  const safeHints = hintPayload === undefined ? [] : [{ revisionRef: revision(`hint-${audienceKey}-1`, hash(hintPayload)), payload: hintPayload }];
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
    authorityRevision: revision(`disclosure-${audienceKey}-${item.factId}`),
  }));
  const readerDisclosureStates = atoms.map((item) => {
    const payload = {
      manuscriptSnapshotRevision: revision("manuscript"),
      factId: item.factId,
      state: options.readerState ?? "EXPLICIT" as const,
      evidenceSpanRefs: [],
    };
    return { readerStateRevision: revision(`reader-${audienceKey}-${item.factId}`, hash(payload)), payload };
  });
  const characterKnowledge = requests.flatMap((item) => {
    const fact = item.atom.atom as FactAtom;
    if (item.focalizerId === undefined) return [];
    const state = options.knowledgeState ?? "KNOWS";
    return [{
      focalizerId: item.focalizerId, factId: fact.factId, beatIds: [item.beatId], state,
      ...(state === "BELIEVES_FALSE" ? { believedValue: options.believedValue } : {}),
      authorityRevision: revision(`knowledge-${audienceKey}-${fact.factId}-${item.focalizerId}`),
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
      proofCriteria: [{ criterionId: "criterion-1", claimSchemaId: "claim.m1.enum.status", claimSchemaVersion: 0, expected: true }],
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
    expectedChapterFieldProjectionAuthorityHash: chapterFieldProjectionAuthority.contentHash,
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
  input.chapterSpec.spec.beats[0]!.focalizationScopeId = "character-1";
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
  input.expectedChapterFieldProjectionAuthorityHash = input.chapterFieldProjectionAuthority.contentHash;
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
  input.chapterSpec.spec.beats[0]!.proofCriteria[0] = {
    criterionId: "criterion-1",
    claimSchemaId: "claim.m1.ownership",
    claimSchemaVersion: 0,
    expected: { ownerEntityId: "owner-secret" },
  };
  rehashChapterAndClosure(input);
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

function forceRequiredObjectiveOverBudget(input: CompileContextInputV0): void {
  const record = input.chapterFieldProjectionAuthority.records.find((item) => item.fieldKind === "OBJECTIVE")!;
  const text = "required-objective ".repeat(5_000);
  record.sourceTextHash = sha256Utf8(text);
  record.proseProjection = projected(text, input.chapterFieldProjectionAuthority.projectionPolicyHash);
  input.chapterFieldProjectionAuthority.contentHash = hash({
    authorityId: input.chapterFieldProjectionAuthority.authorityId,
    revision: input.chapterFieldProjectionAuthority.revision,
    projectorVersion: input.chapterFieldProjectionAuthority.projectorVersion,
    projectionPolicyHash: input.chapterFieldProjectionAuthority.projectionPolicyHash,
    records: input.chapterFieldProjectionAuthority.records,
  });
  input.expectedChapterFieldProjectionAuthorityHash = input.chapterFieldProjectionAuthority.contentHash;
}

describe("compileContextV0", () => {
  it("returns READY for the spec-authorized empty Codex/beat universe", () => {
    const { input, candidates } = fixture();
    input.chapterSpec.spec.beats = [];
    input.chapterSpec.spec.codexUses = [];
    input.chapterSpec.spec.expectedStateDeltas = [];
    input.codexUseClosureAuthority.payload.bindings = [];
    input.canonicalAtomSources = [];
    candidates.candidates = [];
    const prose = authorityFor([], "Public", { audience: "PROSE_GENERATOR" });
    const auditor = authorityFor([], "Public", { audience: "AUDITOR" });
    input.proseProjectionAuthority = prose.authority;
    input.expectedProseProjectionAuthorityHash = prose.authorityHash;
    input.auditorProjectionAuthority = auditor.authority;
    input.expectedAuditorProjectionAuthorityHash = auditor.authorityHash;
    input.validationSupportRegistry = prose.validationSupportRegistry;
    input.expectedValidationSupportRegistryHash = prose.validationSupportRegistry.registryHash;
    input.eventOrder = prose.eventOrder;
    input.disclosurePolicies = [];
    input.readerDisclosureStates = [];
    input.characterKnowledge = [];
    rehashChapterAndClosure(input);
    input.chapterFieldProjectionAuthority.records = input.chapterFieldProjectionAuthority.records
      .filter((record) => record.fieldKind !== "BEAT_INTENT")
      .map((record) => ({
        ...record,
        sourceHandle: { ...record.sourceHandle, contentHash: input.chapterSpec.revision.contentHash },
      }));
    input.chapterFieldProjectionAuthority.contentHash = hash({
      authorityId: input.chapterFieldProjectionAuthority.authorityId,
      revision: input.chapterFieldProjectionAuthority.revision,
      projectorVersion: input.chapterFieldProjectionAuthority.projectorVersion,
      projectionPolicyHash: input.chapterFieldProjectionAuthority.projectionPolicyHash,
      records: input.chapterFieldProjectionAuthority.records,
    });
    input.expectedChapterFieldProjectionAuthorityHash = input.chapterFieldProjectionAuthority.contentHash;
    rehashCandidateSet(candidates);

    expect(deriveRequiredPlan(input)).toMatchObject({ requirements: [], blockers: [] });
    const result = compileContextV0(input, candidates);
    expect(result.status, JSON.stringify(result)).toBe("READY");
    if (result.status === "READY") {
      expect(result.contexts.proseContext.chapter.writerBeats).toEqual([]);
      expect(result.contexts.proseContext.canonicalConstraints).toEqual([]);
    }
    expect(verifyCompileContextV0(result, input, candidates)).toEqual(result);
  });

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
      expect(result.validation.beatProofValidationObligations).toEqual([
        expect.objectContaining({ beatId: "beat-1", criterionId: "criterion-1", expected: true }),
      ]);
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

  it("preserves exact compile-stage codes for revision, hash, closure, and reference failures", () => {
    const base = fixture();
    const stale = clone(base.input);
    stale.chapterSpec.revision.contentHash = hash({ stale: true });
    stale.expectedChapterSpecRevision = stale.chapterSpec.revision;
    stale.codexUseClosureAuthority.payload.chapterSpecRevision = stale.chapterSpec.revision;
    stale.codexUseClosureAuthority.contentHash = hash(stale.codexUseClosureAuthority.payload);
    stale.expectedCodexUseClosureAuthorityHash = stale.codexUseClosureAuthority.contentHash;
    expect(compileContextV0(stale, base.candidates)).toMatchObject({
      status: "BLOCKED", blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" })]),
    });

    const revisionDrift = clone(base.input);
    revisionDrift.eventOrder.revision.revision = "r2";
    const revisionDriftResult = compileContextV0(revisionDrift, base.candidates);
    expect(revisionDriftResult.status).toBe("BLOCKED");
    expect(revisionDriftResult.blockers.map((item) => item.code)).toEqual(["STALE_CONTEXT"]);

    const eventDeclaredHashDrift = clone(base.input);
    eventDeclaredHashDrift.eventOrder.revision.contentHash = hash({ forged: "event-content-hash" });
    const eventDeclaredHashResult = compileContextV0(eventDeclaredHashDrift, base.candidates);
    expect(eventDeclaredHashResult.status).toBe("BLOCKED");
    expect(eventDeclaredHashResult.blockers.map((item) => item.code)).toEqual(["CONTEXT_HASH_MISMATCH"]);

    const eventPayloadDrift = clone(base.input);
    eventPayloadDrift.eventOrder.orderedEvents[0]!.eventId = "event-forged";
    const eventPayloadResult = compileContextV0(eventPayloadDrift, base.candidates);
    expect(eventPayloadResult.status).toBe("BLOCKED");
    expect(eventPayloadResult.blockers.map((item) => item.code)).toEqual(["CONTEXT_HASH_MISMATCH"]);

    const hashDrift = clone(base.input);
    hashDrift.codexUseClosureAuthority.payload.authorityId = "drifted";
    expect(compileContextV0(hashDrift, base.candidates)).toMatchObject({
      status: "BLOCKED", blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" })]),
    });

    const closureProofHashDrift = clone(base.input);
    closureProofHashDrift.proseProjectionAuthority.profileClosures[0]!.closureHash = hash({ forged: "closure-proof" });
    closureProofHashDrift.auditorProjectionAuthority.profileClosures[0]!.closureHash = closureProofHashDrift.proseProjectionAuthority.profileClosures[0]!.closureHash;
    closureProofHashDrift.expectedProseProjectionAuthorityHash = hash(closureProofHashDrift.proseProjectionAuthority);
    closureProofHashDrift.expectedAuditorProjectionAuthorityHash = hash(closureProofHashDrift.auditorProjectionAuthority);
    expect(compileContextV0(closureProofHashDrift, base.candidates)).toMatchObject({
      status: "BLOCKED", blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" })]),
    });

    const unsupportedClosure = clone(base.input);
    const unsupportedAtom = unsupportedClosure.canonicalAtomSources[0]!.atom.atom as FactAtom;
    unsupportedAtom.predicateSchemaId = "m1.unsupported";
    const unsupportedHash = hash(unsupportedAtom);
    unsupportedClosure.canonicalAtomSources[0]!.atom.atomHash = unsupportedHash;
    unsupportedClosure.canonicalAtomSources[0]!.sourceHandle.contentHash = unsupportedHash;
    const unsupportedCandidates = clone(base.candidates);
    if (unsupportedCandidates.candidates[0]!.kind !== "CANONICAL_ATOM") throw new Error("fixture invariant");
    unsupportedCandidates.candidates[0]!.atom = clone(unsupportedClosure.canonicalAtomSources[0]!.atom);
    unsupportedCandidates.candidates[0]!.sourceHandle.contentHash = unsupportedHash;
    rehashCandidateSet(unsupportedCandidates);
    expect(compileContextV0(unsupportedClosure, unsupportedCandidates)).toMatchObject({
      status: "BLOCKED", blockers: expect.arrayContaining([expect.objectContaining({ code: "UNSUPPORTED_CANON_CONSTRAINT" })]),
    });

    const missing = clone(base.input);
    missing.canonicalAtomSources = [];
    expect(() => compileContextV0(missing, base.candidates)).toThrow(/UNRESOLVED_REF/);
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
      expect(result.validation.claimValidationObligations).toHaveLength(2);
      expect(result.validation.surfaceEvidence).toHaveLength(2);
      expect(result.contexts.proseContext.finalChecklist).toHaveLength(2);
      expect(new Set(result.validation.surfaceEvidence.map((item) => item.requirementId))).toEqual(new Set([
        "obligation:requirement:use-1:beat-1:fact:fact-1",
        "obligation:requirement:use-2:beat-1:fact:fact-1",
      ]));
      expect(new Set(result.validation.claimValidationObligations.map((item) => item.projectionRequestId))).toEqual(new Set([
        "request:prose_generator:use-1:fact:fact-1:1:beat-1",
        "request:prose_generator:use-2:fact:fact-1:1:beat-1",
      ]));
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

  it("validates beat DAG edges, per-beat shifting focalizers, proof support, and exact delta coverage", () => {
    const valid = fixture().input;
    valid.chapterSpec.spec.focalization = { mode: "SHIFTING", scopeIds: ["character-1", "character-2"] };
    valid.chapterSpec.spec.beats[0]!.focalizationScopeId = "character-1";
    valid.chapterSpec.spec.beats.push({
      ...clone(valid.chapterSpec.spec.beats[0]!), beatId: "beat-2", focalizationScopeId: "character-2",
      orderAfter: ["beat-1"], proofCriteria: [{ ...valid.chapterSpec.spec.beats[0]!.proofCriteria[0]!, criterionId: "criterion-2" }],
    });
    rehashChapterAndClosure(valid);
    expect(deriveRequiredPlan(valid).blockers).toEqual([]);

    const cycle = clone(valid);
    cycle.chapterSpec.spec.beats[0]!.orderAfter = ["beat-2"];
    rehashChapterAndClosure(cycle);
    expect(deriveRequiredPlan(cycle).blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: "CONTRACT_EDGE_MISMATCH" })]));

    const dangling = clone(valid);
    dangling.chapterSpec.spec.beats[1]!.orderAfter = ["missing-beat"];
    rehashChapterAndClosure(dangling);
    expect(deriveRequiredPlan(dangling).blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: "UNRESOLVED_REF" })]));

    const unknownProof = clone(valid);
    unknownProof.chapterSpec.spec.beats[0]!.proofCriteria[0]!.claimSchemaId = "claim.unknown";
    rehashChapterAndClosure(unknownProof);
    expect(deriveRequiredPlan(unknownProof).blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: "UNVALIDATED_HARD_CLAIM" })]));

    const delta = clone(valid);
    delta.chapterSpec.spec.expectedStateDeltas.push({ deltaId: "delta-1", schemaId: "delta.unknown", schemaVersion: 0, payload: {} });
    rehashChapterAndClosure(delta);
    expect(deriveRequiredPlan(delta).blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "CONTRACT_EDGE_MISMATCH" }),
      expect.objectContaining({ code: "UNSUPPORTED_CANON_CONSTRAINT" }),
    ]));

    const invalidSingle = clone(valid);
    invalidSingle.chapterSpec.spec.focalization = { mode: "SINGLE", scopeIds: ["character-1", "character-2"] };
    expect(() => deriveRequiredPlan(invalidSingle)).toThrow(/POV_COVERAGE_UNAVAILABLE/);
  });

  it("authenticates validation/disclosure authorities and records every load-bearing evidence class", () => {
    const base = fixture();
    const ready = compileContextV0(base.input, base.candidates);
    expect(ready.status).toBe("READY");
    if (ready.status === "READY") {
      const categories = new Set(ready.evidence.entries.map((entry) => entry.category));
      for (const category of [
        "AUTHOR_ACCESS", "DISCLOSURE_POLICY", "READER_DISCLOSURE", "CLAIM_MATCHER_REGISTRY",
        "VALIDATION_REGISTRY", "CANONICAL_ATOM", "CHAPTER_FIELD_PROJECTOR", "PROJECTION_REGISTRY",
      ]) expect(categories.has(category as never), category).toBe(true);
    }

    const forgedRegistry = clone(base.input);
    forgedRegistry.validationSupportRegistry = clone(forgedRegistry.validationSupportRegistry);
    forgedRegistry.validationSupportRegistry.payload.registryVersion = "validation-support-forged";
    forgedRegistry.validationSupportRegistry.registryHash = hash(forgedRegistry.validationSupportRegistry.payload);
    forgedRegistry.expectedValidationSupportRegistryHash = forgedRegistry.validationSupportRegistry.registryHash;
    expect(compileContextV0(forgedRegistry, base.candidates)).toMatchObject({
      status: "BLOCKED", blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" })]),
    });

    const divergentDisclosure = clone(base.input);
    divergentDisclosure.disclosurePolicies[0]!.forbiddenAliases.push("forged-alias");
    expect(compileContextV0(divergentDisclosure, base.candidates)).toMatchObject({
      status: "BLOCKED", blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" })]),
    });

    const changedAuthority = clone(base.input);
    changedAuthority.proseProjectionAuthority.disclosurePolicies[0]!.forbiddenAliases.push("authenticated-alias");
    changedAuthority.proseProjectionAuthority.expectedDisclosureAuthorityHash = hash(changedAuthority.proseProjectionAuthority.disclosurePolicies);
    changedAuthority.disclosurePolicies = clone(changedAuthority.proseProjectionAuthority.disclosurePolicies);
    changedAuthority.expectedProseProjectionAuthorityHash = hash(changedAuthority.proseProjectionAuthority);
    const changed = compileContextV0(changedAuthority, base.candidates);
    expect(changed.status, JSON.stringify(changed)).toBe("READY");
    if (ready.status === "READY" && changed.status === "READY") {
      expect(changed.evidence.entries.find((entry) => entry.category === "DISCLOSURE_POLICY")?.dependencySetHash)
        .not.toBe(ready.evidence.entries.find((entry) => entry.category === "DISCLOSURE_POLICY")?.dependencySetHash);
    }

    const changedAuditor = clone(base.input);
    changedAuditor.auditorProjectionAuthority.disclosurePolicies[0]!.forbiddenAliases.push("auditor-only-alias");
    changedAuditor.auditorProjectionAuthority.expectedDisclosureAuthorityHash = hash(changedAuditor.auditorProjectionAuthority.disclosurePolicies);
    changedAuditor.expectedAuditorProjectionAuthorityHash = hash(changedAuditor.auditorProjectionAuthority);
    const changedAuditorResult = compileContextV0(changedAuditor, base.candidates);
    expect(changedAuditorResult.status, JSON.stringify(changedAuditorResult)).toBe("READY");
    if (ready.status === "READY" && changedAuditorResult.status === "READY") {
      expect(changedAuditorResult.evidence.entries.find((entry) => entry.category === "DISCLOSURE_POLICY")?.dependencySetHash)
        .not.toBe(ready.evidence.entries.find((entry) => entry.category === "DISCLOSURE_POLICY")?.dependencySetHash);
    }

    const changedAuditorReader = clone(base.input);
    changedAuditorReader.auditorProjectionAuthority.readerDisclosureStates[0]!.readerStateRevision.revision = "r2";
    changedAuditorReader.auditorProjectionAuthority.expectedReaderStateAuthorityHash = hash(changedAuditorReader.auditorProjectionAuthority.readerDisclosureStates);
    changedAuditorReader.expectedAuditorProjectionAuthorityHash = hash(changedAuditorReader.auditorProjectionAuthority);
    const changedAuditorReaderResult = compileContextV0(changedAuditorReader, base.candidates);
    expect(changedAuditorReaderResult.status, JSON.stringify(changedAuditorReaderResult)).toBe("READY");
    if (ready.status === "READY" && changedAuditorReaderResult.status === "READY") {
      expect(changedAuditorReaderResult.evidence.entries.find((entry) => entry.category === "READER_DISCLOSURE")?.dependencySetHash)
        .not.toBe(ready.evidence.entries.find((entry) => entry.category === "READER_DISCLOSURE")?.dependencySetHash);
    }

    const focalized = focalizedFixture({ knowledgeState: "KNOWS", readerState: "EXPLICIT" });
    const focalizedReady = compileContextV0(focalized.input, focalized.candidates);
    const changedAuditorKnowledge = clone(focalized.input);
    changedAuditorKnowledge.auditorProjectionAuthority.characterKnowledge[0]!.authorityRevision.revision = "r2";
    changedAuditorKnowledge.auditorProjectionAuthority.expectedKnowledgeAuthorityHash = hash(changedAuditorKnowledge.auditorProjectionAuthority.characterKnowledge);
    changedAuditorKnowledge.expectedAuditorProjectionAuthorityHash = hash(changedAuditorKnowledge.auditorProjectionAuthority);
    const changedAuditorKnowledgeResult = compileContextV0(changedAuditorKnowledge, focalized.candidates);
    expect(changedAuditorKnowledgeResult.status, JSON.stringify(changedAuditorKnowledgeResult)).toBe("READY");
    if (focalizedReady.status === "READY" && changedAuditorKnowledgeResult.status === "READY") {
      expect(changedAuditorKnowledgeResult.evidence.entries.find((entry) => entry.category === "CHARACTER_KNOWLEDGE")?.dependencySetHash)
        .not.toBe(focalizedReady.evidence.entries.find((entry) => entry.category === "CHARACTER_KNOWLEDGE")?.dependencySetHash);
    }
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

  it("never short-renders OPAQUE, SafeHint, or BELIEVES_FALSE projections from raw canonical truth", () => {
    const opaque = focalizedFixture({ knowledgeState: "KNOWS", readerState: "UNREVEALED" });
    opaque.input.chapterSpec.spec.codexUses[0]!.surfaceIntent = "NONE";
    rehashChapterAndClosure(opaque.input);
    const opaqueFact = opaque.input.canonicalAtomSources[0]!.atom.atom as FactAtom;
    const opaqueProse = authorityFor([
      { ...requestFor("PROSE_GENERATOR", opaqueFact, "use-1", "beat-1"), focalizerId: "character-1", surface: "FORBIDDEN" },
    ], "Public", { knowledgeState: "KNOWS", readerState: "UNREVEALED" });
    const opaqueAuditor = authorityFor([
      { ...requestFor("AUDITOR", opaqueFact, "use-1", "beat-1"), focalizerId: "character-1" },
    ], "Auditor", { knowledgeState: "KNOWS", readerState: "UNREVEALED" });
    opaque.input.proseProjectionAuthority = opaqueProse.authority;
    opaque.input.expectedProseProjectionAuthorityHash = opaqueProse.authorityHash;
    opaque.input.auditorProjectionAuthority = opaqueAuditor.authority;
    opaque.input.expectedAuditorProjectionAuthorityHash = opaqueAuditor.authorityHash;
    opaque.input.disclosurePolicies = opaqueProse.authority.disclosurePolicies;
    opaque.input.readerDisclosureStates = opaqueProse.authority.readerDisclosureStates;
    opaque.input.characterKnowledge = opaqueProse.authority.characterKnowledge;
    const cases = [
      { fixture: futureHintFixture(true), forbidden: "owner-secret" },
      { fixture: focalizedFixture({ knowledgeState: "BELIEVES_FALSE", believedValue: "INACTIVE", readerState: "EXPLICIT" }), forbidden: "ACTIVE" },
      { fixture: opaque, forbidden: "ACTIVE" },
    ];
    for (const item of cases) {
      forceRequiredObjectiveOverBudget(item.fixture.input);
      const result = compileContextV0(item.fixture.input, item.fixture.candidates);
      expect(result).toMatchObject({
        status: "BLOCKED",
        blockers: expect.arrayContaining([expect.objectContaining({ code: "CORE_OVER_BUDGET" })]),
      });
      expect(JSON.stringify(result)).not.toContain("USE_REGISTERED_SHORT_RENDERING");
      expect(JSON.stringify(result)).not.toContain(item.forbidden);
      expect(JSON.stringify(result)).not.toContain('"contexts"');
    }

    const missingHint = futureHintFixture(false);
    forceRequiredObjectiveOverBudget(missingHint.input);
    expect(compileContextV0(missingHint.input, missingHint.candidates)).toMatchObject({
      status: "BLOCKED",
      blockers: expect.arrayContaining([expect.objectContaining({ code: "UNSUPPORTED_PROJECTION" })]),
    });

    const twoFocalizers = focalizedFixture({ knowledgeState: "BELIEVES_FALSE", believedValue: "INACTIVE", readerState: "EXPLICIT" });
    twoFocalizers.input.chapterSpec.spec.focalization = { mode: "SHIFTING", scopeIds: ["character-1", "character-2"] };
    twoFocalizers.input.chapterSpec.spec.beats.push({
      ...clone(twoFocalizers.input.chapterSpec.spec.beats[0]!),
      beatId: "beat-2",
      orderAfter: ["beat-1"],
      focalizationScopeId: "character-2",
      proofCriteria: [{ ...clone(twoFocalizers.input.chapterSpec.spec.beats[0]!.proofCriteria[0]!), criterionId: "criterion-2" }],
    });
    if (twoFocalizers.candidates.candidates[0]!.kind !== "CANONICAL_ATOM") throw new Error("fixture invariant");
    twoFocalizers.candidates.candidates[0]!.beatIds = ["beat-1", "beat-2"];
    rehashChapterAndClosure(twoFocalizers.input);
    const sharedFact = twoFocalizers.input.canonicalAtomSources[0]!.atom.atom as FactAtom;
    const proseRequests = ["character-1", "character-2"].map((focalizerId, index) => ({
      ...requestFor("PROSE_GENERATOR", sharedFact, "use-1", `beat-${index + 1}`), focalizerId,
    }));
    const auditorRequests = ["character-1", "character-2"].map((focalizerId, index) => ({
      ...requestFor("AUDITOR", sharedFact, "use-1", `beat-${index + 1}`), focalizerId,
    }));
    const twoFocalizerProse = authorityFor(proseRequests, "Public", { knowledgeState: "BELIEVES_FALSE", believedValue: "INACTIVE", readerState: "EXPLICIT" });
    const twoFocalizerAuditor = authorityFor(auditorRequests, "Auditor", { knowledgeState: "BELIEVES_FALSE", believedValue: "INACTIVE", readerState: "EXPLICIT" });
    twoFocalizers.input.proseProjectionAuthority = twoFocalizerProse.authority;
    twoFocalizers.input.expectedProseProjectionAuthorityHash = twoFocalizerProse.authorityHash;
    twoFocalizers.input.auditorProjectionAuthority = twoFocalizerAuditor.authority;
    twoFocalizers.input.expectedAuditorProjectionAuthorityHash = twoFocalizerAuditor.authorityHash;
    twoFocalizers.input.validationSupportRegistry = twoFocalizerProse.validationSupportRegistry;
    twoFocalizers.input.expectedValidationSupportRegistryHash = twoFocalizerProse.validationSupportRegistry.registryHash;
    twoFocalizers.input.eventOrder = twoFocalizerProse.eventOrder;
    twoFocalizers.input.disclosurePolicies = twoFocalizerProse.authority.disclosurePolicies;
    twoFocalizers.input.readerDisclosureStates = twoFocalizerProse.authority.readerDisclosureStates;
    twoFocalizers.input.characterKnowledge = twoFocalizerProse.authority.characterKnowledge;
    const beatOneRecord = twoFocalizers.input.chapterFieldProjectionAuthority.records.find((item) =>
      item.fieldKind === "BEAT_INTENT" && item.fieldId === "beat-1")!;
    twoFocalizers.input.chapterFieldProjectionAuthority.records.push({
      ...clone(beatOneRecord),
      projectionId: "projection-beat-2",
      fieldId: "beat-2",
      sourceHandle: { ...clone(beatOneRecord.sourceHandle), stableId: "beat-2" },
      sourcePath: ["chapterSpec", "spec", "beats", 1, "intent"],
    });
    twoFocalizers.input.chapterFieldProjectionAuthority.records.sort((left, right) =>
      `${left.fieldKind}:${left.fieldId}`.localeCompare(`${right.fieldKind}:${right.fieldId}`));
    rehashCandidateSet(twoFocalizers.candidates);
    forceRequiredObjectiveOverBudget(twoFocalizers.input);
    const twoFocalizerResult = compileContextV0(twoFocalizers.input, twoFocalizers.candidates);
    expect(twoFocalizerResult).toMatchObject({
      status: "BLOCKED",
      blockers: expect.arrayContaining([expect.objectContaining({ code: "CORE_OVER_BUDGET" })]),
    });
    expect(JSON.stringify(twoFocalizerResult)).not.toContain("ACTIVE");
    expect(JSON.stringify(twoFocalizerResult)).not.toContain('"contexts"');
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
    const corruptUnread = { ...unusedFact, value: "INACTIVE" } satisfies FactAtom;
    withUnread.canonicalAtomSources.push({ atomRef: atomRef("fact-9"), sourceHandle: { stableId: "fact-9", authority: "codex", revision: "r1", contentHash: unusedHash }, atom: { atomHash: unusedHash, atom: corruptUnread } });
    const result = compileContextV0(withUnread, widened);
    const validUnread = clone(withUnread);
    validUnread.canonicalAtomSources[1]!.atom.atom = unusedFact;
    const withoutUnreadCorruption = compileContextV0(validUnread, widened);
    expect(result.status).toBe("READY");
    expect(canonicalJsonStringify(result as unknown as JsonValue)).toBe(canonicalJsonStringify(withoutUnreadCorruption as unknown as JsonValue));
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
    const withoutOptional = compileContextV0(input, candidates);
    const result = compileContextV0(input, merged);
    expect(result.status).toBe("READY");
    if (result.status === "READY") {
      expect(result.packTrace.entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ candidateId: "candidate-2", action: "MERGE_OPTIONAL_PROVENANCE", relatedCandidateId: "candidate-1" }),
      ]));
      expect(result.stats.token.admittedOptionalTokens).toBe(0);
      if (withoutOptional.status === "READY") expect(result.requiredCoreHash).toBe(withoutOptional.requiredCoreHash);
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
      const sourceHandle = { stableId, authority: "fixture-projected", revision: "r1", contentHash: hash({ stableId, text }) };
      const proseProjection = projected(text, input.proseProjectionAuthority.expectedProjectionPolicyHash);
      candidates.candidates.push({
        kind, candidateId, provenance, source: provenance === "REQUIRED" ? "OUTLINE" : "CONTEXT_SCOUT",
        sourceHandle,
        provenanceIds: [`source:${stableId}`], projectedText: proseProjection,
        ...(kind === "REFERENCE_TEXT" ? { nonCanonicalFlavor: true } : {}),
      });
      input.chapterFieldProjectionAuthority.records.push({
        projectionId: `projection-${stableId}`, fieldKind: kind, fieldId: stableId, sourceHandle,
        sourcePath: ["materialized", kind.toLowerCase(), stableId], sourceTextHash: sha256Utf8(text), proseProjection,
      });
    };
    addProjected("CONTINUITY", "candidate-2", "continuity-1", "REQUIRED", "Continuity state");
    addProjected("ANCHOR", "candidate-3", "anchor-1", "REQUIRED", "Anchor text");
    addProjected("STYLE", "candidate-4", "style-1", "REQUIRED", "Style rule");
    addProjected("REFERENCE_TEXT", "candidate-5", "reference-core", "REQUIRED", "r".repeat(4_000));
    addProjected("REFERENCE_TEXT", "candidate-6", "reference-optional", "OPTIONAL", "Optional flavor");
    input.chapterFieldProjectionAuthority.records.sort((left, right) =>
      `${left.fieldKind}:${left.fieldId}`.localeCompare(`${right.fieldKind}:${right.fieldId}`));
    input.chapterFieldProjectionAuthority.contentHash = hash({
      authorityId: input.chapterFieldProjectionAuthority.authorityId,
      revision: input.chapterFieldProjectionAuthority.revision,
      projectorVersion: input.chapterFieldProjectionAuthority.projectorVersion,
      projectionPolicyHash: input.chapterFieldProjectionAuthority.projectionPolicyHash,
      records: input.chapterFieldProjectionAuthority.records,
    });
    input.expectedChapterFieldProjectionAuthorityHash = input.chapterFieldProjectionAuthority.contentHash;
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
    for (const candidateId of ["candidate-2", "candidate-4", "candidate-5"]) {
      const forged = clone(candidates);
      const candidate = forged.candidates.find((item) => item.candidateId === candidateId)!;
      if (candidate.kind === "CANONICAL_ATOM") throw new Error("fixture invariant");
      candidate.projectedText.text = `forged-${candidate.kind}`;
      rehashCandidateSet(forged);
      expect(compileContextV0(input, forged)).toMatchObject({
        status: "BLOCKED",
        blockers: expect.arrayContaining([expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" })]),
      });
    }
    const optionalForgery = clone(candidates);
    const optional = optionalForgery.candidates.find((item) => item.candidateId === "candidate-6")!;
    if (optional.kind !== "REFERENCE_TEXT") throw new Error("fixture invariant");
    optional.projectedText.text = "forged optional reference";
    rehashCandidateSet(optionalForgery);
    const optionalResult = compileContextV0(input, optionalForgery);
    expect(optionalResult.status).toBe("READY");
    if (optionalResult.status === "READY") {
      expect(optionalResult.packTrace.entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ candidateId: "candidate-6", action: "DROP_OPTIONAL_CONFLICT", reasonCode: "OPTIONAL_SOURCE_CONFLICT" }),
      ]));
      expect(optionalResult.contexts.proseContext.optionalEnrichment.map((item) => item.referenceId)).not.toContain("reference-optional");
    }
  });

  it("fails closed instead of reconstructing raw atoms when required projections exceed budget", () => {
    const { input, candidates } = fixture();
    const facts = [input.canonicalAtomSources[0]!.atom.atom as FactAtom];
    for (let index = 2; index <= 8; index += 1) {
      const fact = atom(`fact-${index}`, `entity-${index}`);
      const ref = atomRef(fact.factId);
      const atomHash = hash(fact);
      const sourceHandle = { stableId: fact.factId, authority: "codex", revision: "r1", contentHash: atomHash };
      facts.push(fact);
      input.chapterSpec.spec.codexUses.push({ useId: `use-${index}`, entityId: fact.entityId, profile: "CONSTRAIN", surfaceIntent: "EXPLICIT", required: false });
      const beat = input.chapterSpec.spec.beats[0]!;
      if (beat.dependency.kind !== "BOUND") throw new Error("fixture invariant");
      beat.dependency.codexUseIds.push(`use-${index}`);
      input.codexUseClosureAuthority.payload.bindings.push({ codexUseId: `use-${index}`, entityId: fact.entityId, profile: "CONSTRAIN", targetAtomRefs: [ref] });
      input.canonicalAtomSources.push({ atomRef: ref, sourceHandle, atom: { atomHash, atom: fact } });
      candidates.candidates.push({
        ...clone(candidates.candidates[0]!), candidateId: `candidate-${index}`, sourceHandle,
        provenanceIds: [`use:use-${index}`], codexUseId: `use-${index}`, atom: { atomHash, atom: fact }, profileClosure: closure(fact.factId),
      });
    }
    rehashChapterAndClosure(input);
    const prose = authorityFor(facts.map((fact, index) => requestFor("PROSE_GENERATOR", fact, `use-${index + 1}`, "beat-1")), "Public");
    const auditor = authorityFor(facts.map((fact, index) => requestFor("AUDITOR", fact, `use-${index + 1}`, "beat-1")), "Public");
    for (const label of prose.authority.entityLabels.labels) label.label = "L".repeat(4_096);
    prose.authority.entityLabels.authorityHash = hash(prose.authority.entityLabels.labels);
    prose.authority.expectedEntityLabelAuthorityHash = prose.authority.entityLabels.authorityHash;
    input.proseProjectionAuthority = prose.authority;
    input.expectedProseProjectionAuthorityHash = hash(prose.authority);
    input.auditorProjectionAuthority = auditor.authority;
    input.expectedAuditorProjectionAuthorityHash = auditor.authorityHash;
    input.validationSupportRegistry = prose.validationSupportRegistry;
    input.expectedValidationSupportRegistryHash = prose.validationSupportRegistry.registryHash;
    input.eventOrder = prose.eventOrder;
    input.disclosurePolicies = prose.authority.disclosurePolicies;
    input.readerDisclosureStates = prose.authority.readerDisclosureStates;
    rehashCandidateSet(candidates);
    const result = compileContextV0(input, candidates);
    expect(result).toMatchObject({
      status: "BLOCKED",
      blockers: expect.arrayContaining([expect.objectContaining({ code: "CORE_OVER_BUDGET" })]),
    });
    expect(JSON.stringify(result)).not.toContain("USE_REGISTERED_SHORT_RENDERING");
    expect(JSON.stringify(result)).not.toContain('"contexts"');
  });

  it("never registers chapter-field or optional prose candidates for required shortening", () => {
    const { input, candidates } = fixture();
    const text = `Keep${" ".repeat(60_000)}distance`;
    const sourceHandle = { stableId: "style-not-registered", authority: "outline", revision: "r1", contentHash: hash({ text }) };
    const proseProjection = projected(text, input.proseProjectionAuthority.expectedProjectionPolicyHash);
    candidates.candidates.push({
      kind: "STYLE", candidateId: "candidate-2", provenance: "REQUIRED", source: "OUTLINE",
      sourceHandle, provenanceIds: ["outline:style-not-registered"], projectedText: proseProjection,
    });
    input.chapterFieldProjectionAuthority.records.push({
      projectionId: "projection-style-not-registered", fieldKind: "STYLE", fieldId: "style-not-registered", sourceHandle,
      sourcePath: ["materialized", "style", "style-not-registered"], sourceTextHash: sha256Utf8(text), proseProjection,
    });
    input.chapterFieldProjectionAuthority.records.sort((left, right) =>
      `${left.fieldKind}:${left.fieldId}`.localeCompare(`${right.fieldKind}:${right.fieldId}`));
    input.chapterFieldProjectionAuthority.contentHash = hash({
      authorityId: input.chapterFieldProjectionAuthority.authorityId,
      revision: input.chapterFieldProjectionAuthority.revision,
      projectorVersion: input.chapterFieldProjectionAuthority.projectorVersion,
      projectionPolicyHash: input.chapterFieldProjectionAuthority.projectionPolicyHash,
      records: input.chapterFieldProjectionAuthority.records,
    });
    input.expectedChapterFieldProjectionAuthorityHash = input.chapterFieldProjectionAuthority.contentHash;
    rehashCandidateSet(candidates);
    const result = compileContextV0(input, candidates);
    expect(result).toMatchObject({
      status: "BLOCKED",
      blockers: expect.arrayContaining([expect.objectContaining({ code: "CORE_OVER_BUDGET" })]),
    });
    if (result.status === "BLOCKED") expect(JSON.stringify(result)).not.toContain("USE_REGISTERED_SHORT_RENDERING");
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
      const sourceHandle = { stableId: "reference-1", authority: "outline", revision: "r1", contentHash: hash({ text }) };
      const proseProjection = projected(text, base.input.proseProjectionAuthority.expectedProjectionPolicyHash);
      base.candidates.candidates.push({
        kind: "REFERENCE_TEXT", candidateId: "candidate-2", provenance: "REQUIRED", source: "OUTLINE",
        sourceHandle,
        provenanceIds: ["outline:reference-1"], projectedText: proseProjection,
        nonCanonicalFlavor: false,
      });
      base.input.chapterFieldProjectionAuthority.records.push({
        projectionId: "projection-reference-1", fieldKind: "REFERENCE_TEXT", fieldId: "reference-1", sourceHandle,
        sourcePath: ["materialized", "reference", "reference-1"], sourceTextHash: sha256Utf8(text), proseProjection,
      });
      base.input.chapterFieldProjectionAuthority.contentHash = hash({
        authorityId: base.input.chapterFieldProjectionAuthority.authorityId,
        revision: base.input.chapterFieldProjectionAuthority.revision,
        projectorVersion: base.input.chapterFieldProjectionAuthority.projectorVersion,
        projectionPolicyHash: base.input.chapterFieldProjectionAuthority.projectionPolicyHash,
        records: base.input.chapterFieldProjectionAuthority.records,
      });
      base.input.expectedChapterFieldProjectionAuthorityHash = base.input.chapterFieldProjectionAuthority.contentHash;
      rehashCandidateSet(base.candidates);
      return base;
    };
    let low = 0;
    let high = 65_536;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (compileContextV0(make(mid).input, make(mid).candidates).status === "READY") low = mid + 1;
      else high = mid;
    }
    const atCap = make(low - 1);
    const ready = compileContextV0(atCap.input, atCap.candidates);
    expect(ready.status, JSON.stringify(ready)).toBe("READY");
    if (ready.status === "READY") expect(ready.stats.token.totalPackedTokens).toBe(14_000);

    const above = make(low);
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
    expect(() => compileContextV0(accessor, candidates)).toThrow(/CONTEXT_WORK_LIMIT/);
    expect(getterCalls).toBe(0);

    const cyclic = clone(input) as unknown as Record<string, unknown>;
    cyclic.cycle = cyclic;
    expect(() => compileContextV0(cyclic as unknown as CompileContextInputV0, candidates)).toThrow(/CONTEXT_WORK_LIMIT/);

    const sparse = clone(candidates) as unknown as { candidates: unknown[] };
    sparse.candidates = Array(1);
    expect(() => compileContextV0(input, sparse as unknown as FrozenCandidateSetV0)).toThrow(/CONTEXT_WORK_LIMIT/);
  });

  it("is a static synchronous pure module with no runtime owners", () => {
    const source = readFileSync(new URL("./compile-context-v0.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/node:fs|fetch\(|Router|Scout|EventBus|Date\.now|new Date|setTimeout|Promise</);
  });
});
