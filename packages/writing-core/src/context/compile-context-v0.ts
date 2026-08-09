import {
  BlockedUnboundCompileResultV0Schema,
  CODE_OWNED_COMPILE_POLICY_V0,
  CompileContextInputV0Schema,
  FrozenCandidateSetV0Schema,
  ReadyUnboundCompileResultV0Schema,
  RequiredPlanV0Schema,
  UnboundCompileResultV0Schema,
  compareCanonicalUtf8V0,
  selectCodexUseClosureAuthorityHashPayloadV0,
  selectPinnedCanonicalAtomHashPayloadV0,
  type CanonicalAtomRef,
  type CompileContextInputV0,
  type CompileDependencyCategoryV0,
  type CompileErrorV0,
  type CompileStageErrorCodeV0,
  type CompileStatsV0,
  type FrozenCandidateSetV0,
  type FrozenCandidateV0,
  type PinnedCanonicalAtomSourceV0,
  type ReadyUnboundCompileResultV0,
  type RequiredPlanV0,
  type RequirementResultV0,
  type StableReadHandleV0,
  type SurfaceProjectionRequestV0,
  type UnboundCompileResultV0,
} from "@muses/writing-contracts";

import {
  canonicalJsonStringify,
  measureCanonicalJsonUtf8V0,
  sha256CanonicalJson,
  type JsonValue,
} from "./canonical-json.js";
import {
  SurfaceProjectorV0Error,
  surfaceProjectionRegistrySnapshotV0,
  surfaceProjectorV0,
} from "./surface-projector-v0.js";

type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

type CompileFailure = Readonly<{
  code: CompileStageErrorCodeV0;
  detailKey: string;
  requirementId?: string;
  path?: ReadonlyArray<string | number>;
  requiredCoreTokens?: number;
  proseTargetTokens?: number;
  auditorTargetTokens?: number;
}>;
type FrozenProjectedCandidateV0 = Extract<FrozenCandidateV0, { kind: "CONTINUITY" | "ANCHOR" | "STYLE" | "REFERENCE_TEXT" }>;

const PROFILE_USAGE = {
  MENTION: "MUST_SURFACE",
  PARTICIPATE: "MUST_CONSTRAIN",
  OPERATE: "MUST_CONSTRAIN",
  CONSTRAIN: "MUST_CONSTRAIN",
  FORESHADOW: "MUST_SURFACE",
  REVEAL: "MUST_SURFACE",
} as const;

const COMPILE_STAGE_CODES = new Set<CompileStageErrorCodeV0>([
  "INCOMPLETE_CONTEXT_CONTRACT", "CONTRACT_EDGE_MISMATCH", "UNBOUND_CODEX_MENTION", "UNRESOLVED_REF",
  "UNSUPPORTED_PROJECTION", "UNSUPPORTED_CANON_CONSTRAINT", "UNVALIDATED_HARD_CLAIM", "AMBIGUOUS_FACT",
  "POLICY_CONFLICT", "DISCLOSURE_CONFLICT", "DISCLOSURE_COVERAGE_UNAVAILABLE", "POV_POLICY_CONFLICT",
  "POV_COVERAGE_UNAVAILABLE", "AMBIGUOUS_KNOWLEDGE", "STALE_CONTEXT", "CONTEXT_HASH_MISMATCH",
  "PROJECTION_PERIMETER_VIOLATION", "CONTEXT_WORK_LIMIT", "CORE_OVER_BUDGET", "OPTIONAL_SOURCE_CONFLICT",
]);

function compileStageCode(value: unknown): CompileStageErrorCodeV0 {
  return typeof value === "string" && COMPILE_STAGE_CODES.has(value as CompileStageErrorCodeV0)
    ? value as CompileStageErrorCodeV0
    : "INCOMPLETE_CONTEXT_CONTRACT";
}

function asJson(value: unknown): JsonValue {
  return value as JsonValue;
}

function sameCanonical(left: unknown, right: unknown): boolean {
  try {
    return canonicalJsonStringify(asJson(left)) === canonicalJsonStringify(asJson(right));
  } catch {
    return false;
  }
}

function refKey(ref: CanonicalAtomRef): string {
  return ref.kind === "FACT"
    ? JSON.stringify(["FACT", ref.factId, ref.revision])
    : JSON.stringify(["RULE", ref.ruleId, ref.revision]);
}

export function finalChecklistRequirementIdV0(requirementId: string, atomRef: CanonicalAtomRef): string {
  return `${requirementId}:${atomRef.kind.toLowerCase()}:${atomRef.kind === "FACT" ? atomRef.factId : atomRef.ruleId}:${atomRef.revision}`;
}

function claimObligationIdV0(requirementId: string, beatId: string, atomRef: CanonicalAtomRef): string {
  return `obligation:${requirementId}:${beatId}:${atomRef.kind.toLowerCase()}:${atomRef.kind === "FACT" ? atomRef.factId : atomRef.ruleId}`;
}

function candidateAtomRef(candidate: FrozenCandidateV0): CanonicalAtomRef | undefined {
  if (candidate.kind !== "CANONICAL_ATOM") return undefined;
  const atom = candidate.atom.atom;
  return "factId" in atom
    ? { kind: "FACT", factId: atom.factId, revision: atom.editorialRevision }
    : { kind: "RULE", ruleId: atom.ruleId, revision: atom.editorialRevision };
}

function failure(
  code: CompileStageErrorCodeV0,
  detailKey: string,
  extras: Omit<CompileFailure, "code" | "detailKey"> = {},
): CompileFailure {
  return { code, detailKey, ...extras };
}

function compileErrors(failures: readonly CompileFailure[]): CompileErrorV0[] {
  return failures
    .map((item, index) => ({
      errorId: `compile-error-${String(index).padStart(4, "0")}`,
      code: item.code,
      ...(item.requirementId === undefined ? {} : { requirementId: item.requirementId }),
      path: [...(item.path ?? [])],
      detailKey: item.detailKey,
    }))
    .sort((left, right) => compareCanonicalUtf8V0(left.errorId, right.errorId));
}

function firstIssueFailure(error: { issues: ReadonlyArray<{ path: readonly PropertyKey[]; params?: Record<string, unknown> | undefined }> }): CompileFailure {
  const issue = error.issues[0];
  const candidate = issue?.params?.contractCode;
  const code = compileStageCode(candidate);
  return failure(code, "invalid-compile-input", {
    path: issue?.path.filter((part): part is string | number => typeof part === "string" || typeof part === "number") ?? [],
  });
}

function unboundReportPayload(report: CompileContextInputV0["unboundMentionReport"]): JsonValue {
  return {
    candidateHash: report.candidateHash,
    memoUtf8Hash: report.memoUtf8Hash,
    memoByteLength: report.memoByteLength,
    planningCatalogSnapshotId: report.planningCatalogSnapshotId,
    planningCatalogRevision: report.planningCatalogRevision,
    detectorId: report.detectorId,
    detectorVersion: report.detectorVersion,
    normalizationPolicyVersion: report.normalizationPolicyVersion,
    mentions: report.mentions,
  } as JsonValue;
}

function validateInputPins(input: CompileContextInputV0): CompileFailure[] {
  const failures: CompileFailure[] = [];
  const authorityPayload = selectCodexUseClosureAuthorityHashPayloadV0(input.codexUseClosureAuthority);
  const authorityHash = sha256CanonicalJson(asJson(authorityPayload));
  if (
    authorityHash !== input.codexUseClosureAuthority.contentHash
    || authorityHash !== input.expectedCodexUseClosureAuthorityHash
  ) failures.push(failure("CONTEXT_HASH_MISMATCH", "closure-authority-hash"));

  const chapterBase = {
    artifactId: input.chapterSpec.artifactId,
    spec: input.chapterSpec.spec,
    planningInputSnapshot: input.chapterSpec.planningInputSnapshot,
    runtimeStampedAt: input.chapterSpec.runtimeStampedAt,
  };
  if (!sameCanonical(input.chapterSpec.revision, input.expectedChapterSpecRevision)) {
    failures.push(failure("STALE_CONTEXT", "chapter-spec-revision"));
  }
  if (input.chapterSpec.revision.contentHash !== sha256CanonicalJson(asJson(chapterBase))) {
    failures.push(failure("CONTEXT_HASH_MISMATCH", "chapter-spec-content-hash"));
  }
  const reportHash = sha256CanonicalJson(unboundReportPayload(input.unboundMentionReport));
  if (reportHash !== input.unboundMentionReport.resultHash || reportHash !== input.expectedUnboundMentionReportHash) {
    failures.push(failure("CONTEXT_HASH_MISMATCH", "unbound-mention-hash"));
  }
  if (input.unboundMentionReport.mentions.length > 0) {
    failures.push(failure("UNBOUND_CODEX_MENTION", "unbound-codex-mention"));
  }

  const fieldAuthorityPayload = {
    authorityId: input.chapterFieldProjectionAuthority.authorityId,
    revision: input.chapterFieldProjectionAuthority.revision,
    projectorVersion: input.chapterFieldProjectionAuthority.projectorVersion,
    projectionPolicyHash: input.chapterFieldProjectionAuthority.projectionPolicyHash,
    records: input.chapterFieldProjectionAuthority.records,
  };
  if (
    sha256CanonicalJson(asJson(fieldAuthorityPayload)) !== input.chapterFieldProjectionAuthority.contentHash
    || input.chapterFieldProjectionAuthority.contentHash !== input.expectedChapterFieldProjectionAuthorityHash
    || input.chapterFieldProjectionAuthority.projectionPolicyHash !== input.proseProjectionAuthority.expectedProjectionPolicyHash
  ) failures.push(failure("CONTEXT_HASH_MISMATCH", "chapter-field-projection-authority"));
  const validationHash = sha256CanonicalJson(asJson(input.validationSupportRegistry.payload));
  if (
    validationHash !== input.validationSupportRegistry.registryHash
    || validationHash !== input.expectedValidationSupportRegistryHash
    || !sameCanonical(input.validationSupportRegistry, input.proseProjectionAuthority.validationSupportRegistry)
  ) failures.push(failure("CONTEXT_HASH_MISMATCH", "validation-support-registry"));
  const eventPayloadMismatch = input.eventOrder.revision.contentHash !== sha256CanonicalJson(asJson(input.eventOrder.orderedEvents))
    || !sameCanonical(input.eventOrder.orderedEvents, input.proseProjectionAuthority.eventOrder.orderedEvents);
  const eventRevisionMismatch = !sameCanonical(input.eventOrder.revision, input.proseProjectionAuthority.eventOrder.revision)
    || !sameCanonical(input.eventOrder.revision, input.proseProjectionAuthority.expectedEventOrderRevision);
  if (eventPayloadMismatch) failures.push(failure("CONTEXT_HASH_MISMATCH", "event-order-content-hash"));
  else if (eventRevisionMismatch) failures.push(failure("STALE_CONTEXT", "event-order-revision"));
  for (const [detailKey, actual, authorityValue, expectedHash] of [
    ["disclosure-authority", input.disclosurePolicies, input.proseProjectionAuthority.disclosurePolicies, input.proseProjectionAuthority.expectedDisclosureAuthorityHash],
    ["reader-state-authority", input.readerDisclosureStates, input.proseProjectionAuthority.readerDisclosureStates, input.proseProjectionAuthority.expectedReaderStateAuthorityHash],
    ["knowledge-authority", input.characterKnowledge, input.proseProjectionAuthority.characterKnowledge, input.proseProjectionAuthority.expectedKnowledgeAuthorityHash],
    ["rule-binding-authority", input.ruleBindings, input.proseProjectionAuthority.ruleBindings, input.proseProjectionAuthority.expectedRuleBindingAuthorityHash],
  ] as const) {
    if (!sameCanonical(actual, authorityValue) || sha256CanonicalJson(asJson(authorityValue)) !== expectedHash) {
      failures.push(failure("CONTEXT_HASH_MISMATCH", detailKey));
    }
  }
  return failures;
}

function useSurface(intent: CompileContextInputV0["chapterSpec"]["spec"]["codexUses"][number]["surfaceIntent"]) {
  if (intent === "EXPLICIT") return "EXPLICIT_ALLOWED" as const;
  if (intent === "IMPLICIT") return "HINT_ONLY" as const;
  return "FORBIDDEN" as const;
}

function derivePlanFromParsed(input: CompileContextInputV0): { plan: RequiredPlanV0; failures: CompileFailure[] } {
  const failures = validateInputPins(input);
  const focalization = input.chapterSpec.spec.focalization;
  const duplicateBeatIds = input.chapterSpec.spec.beats.filter((beat, index, all) => all.findIndex((item) => item.beatId === beat.beatId) !== index);
  const duplicateDeltaIds = input.chapterSpec.spec.expectedStateDeltas.filter((delta, index, all) => all.findIndex((item) => item.deltaId === delta.deltaId) !== index);
  if (duplicateBeatIds.length > 0) failures.push(failure("INCOMPLETE_CONTEXT_CONTRACT", "duplicate-beat-id"));
  if (duplicateDeltaIds.length > 0) failures.push(failure("UNSUPPORTED_CANON_CONSTRAINT", "duplicate-delta-id"));
  if (focalization.mode === "SINGLE" && focalization.scopeIds.length !== 1) {
    failures.push(failure("POV_COVERAGE_UNAVAILABLE", "single-focalization-scope-count"));
  }
  const deltaById = new Map(input.chapterSpec.spec.expectedStateDeltas.map((delta) => [delta.deltaId, delta]));
  const referencedDeltaIds = new Set<string>();
  const beatsById = new Map(input.chapterSpec.spec.beats.map((beat) => [beat.beatId, beat]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visitBeat = (beatId: string): void => {
    if (visiting.has(beatId)) {
      failures.push(failure("CONTRACT_EDGE_MISMATCH", `beat-order-cycle-${beatId}`));
      return;
    }
    if (visited.has(beatId)) return;
    const beat = beatsById.get(beatId);
    if (beat === undefined) return;
    visiting.add(beatId);
    for (const priorId of beat.orderAfter) {
      if (!beatsById.has(priorId)) failures.push(failure("UNRESOLVED_REF", `beat-order-dangling-${beatId}-${priorId}`));
      else visitBeat(priorId);
    }
    visiting.delete(beatId);
    visited.add(beatId);
  };
  for (const beat of input.chapterSpec.spec.beats) visitBeat(beat.beatId);
  for (const beat of input.chapterSpec.spec.beats) {
    const expectedScope = focalization.mode === "OMNISCIENT"
      ? undefined
      : focalization.mode === "SINGLE" ? focalization.scopeIds[0] : beat.focalizationScopeId;
    if (
      (focalization.mode === "SHIFTING" && (expectedScope === undefined || !focalization.scopeIds.includes(expectedScope)))
      || (focalization.mode === "OMNISCIENT" && beat.focalizationScopeId !== undefined)
      || (focalization.mode !== "OMNISCIENT" && beat.focalizationScopeId !== expectedScope)
    ) failures.push(failure("POV_COVERAGE_UNAVAILABLE", `beat-focalization-${beat.beatId}`));
    for (const criterion of beat.proofCriteria) {
      const claim = input.validationSupportRegistry.payload.claimSchemas.some((item) =>
        item.claimSchemaId === criterion.claimSchemaId && item.claimSchemaVersion === criterion.claimSchemaVersion);
      const matcher = input.validationSupportRegistry.payload.claimMatchers.some((item) =>
        item.claimSchemaId === criterion.claimSchemaId && item.claimSchemaVersion === criterion.claimSchemaVersion
        && item.matcherKinds.includes("TYPED_COMPARATOR"));
      if (!claim || !matcher) failures.push(failure("UNVALIDATED_HARD_CLAIM", `beat-proof-${beat.beatId}-${criterion.criterionId}`));
    }
    for (const deltaId of beat.expectedStateDeltaIds) {
      referencedDeltaIds.add(deltaId);
      if (!deltaById.has(deltaId)) failures.push(failure("UNRESOLVED_REF", `beat-delta-${beat.beatId}-${deltaId}`));
    }
  }
  for (const delta of input.chapterSpec.spec.expectedStateDeltas) {
    if (!referencedDeltaIds.has(delta.deltaId)) failures.push(failure("CONTRACT_EDGE_MISMATCH", `unreferenced-delta-${delta.deltaId}`));
    if (!input.validationSupportRegistry.payload.expectedStateDeltaSchemas.some((item) =>
      item.schemaId === delta.schemaId && item.schemaVersion === delta.schemaVersion)) {
      failures.push(failure("UNSUPPORTED_CANON_CONSTRAINT", `unsupported-delta-${delta.deltaId}`));
    }
  }
  const uses = new Map(input.chapterSpec.spec.codexUses.map((use) => [use.useId, use]));
  const beatsByUse = new Map<string, string[]>();
  const requiredUseIds = new Set<string>();
  for (const beat of input.chapterSpec.spec.beats) {
    if (beat.dependency.kind !== "BOUND" || beat.dependency.codexUseIds.length === 0) {
      failures.push(failure("INCOMPLETE_CONTEXT_CONTRACT", `beat-unbound-${beat.beatId}`));
      continue;
    }
    for (const useId of beat.dependency.codexUseIds) {
      if (!uses.has(useId)) {
        failures.push(failure("CONTRACT_EDGE_MISMATCH", `dangling-use-${useId}`));
        continue;
      }
      const ids = beatsByUse.get(useId) ?? [];
      ids.push(beat.beatId);
      beatsByUse.set(useId, ids);
      if (beat.required) requiredUseIds.add(useId);
    }
  }
  const bindings = new Map(input.codexUseClosureAuthority.payload.bindings.map((binding) => [binding.codexUseId, binding]));
  if (!sameCanonical(input.codexUseClosureAuthority.payload.chapterSpecRevision, input.chapterSpec.revision)) {
    failures.push(failure("STALE_CONTEXT", "closure-authority-chapter-revision"));
  }
  for (const binding of input.codexUseClosureAuthority.payload.bindings) {
    const use = uses.get(binding.codexUseId);
    if (use === undefined || use.entityId !== binding.entityId || use.profile !== binding.profile) {
      failures.push(failure("CONTRACT_EDGE_MISMATCH", `closure-binding-${binding.codexUseId}`));
    }
  }
  const requirements: Mutable<RequirementResultV0>[] = [];
  for (const use of input.chapterSpec.spec.codexUses) {
    const beatIds = [...new Set(beatsByUse.get(use.useId) ?? [])].sort(compareCanonicalUtf8V0);
    if (beatIds.length === 0) {
      failures.push(failure("CONTRACT_EDGE_MISMATCH", `unused-use-${use.useId}`));
      continue;
    }
    const binding = bindings.get(use.useId);
    const effectiveRequired = use.required || requiredUseIds.has(use.useId);
    const requirementId = `requirement:${use.useId}`;
    if (binding === undefined) {
      requirements.push({
        requirementId, codexUseId: use.useId, entityId: use.entityId, profile: use.profile,
        effectiveRequired, usage: effectiveRequired ? PROFILE_USAGE[use.profile] : "MAY_ENRICH",
        surface: useSurface(use.surfaceIntent), beatIds, atomRefs: [], provenanceIds: [`use:${use.useId}`], status: "MISSING",
      });
      if (effectiveRequired) failures.push(failure("UNRESOLVED_REF", `missing-binding-${use.useId}`, { requirementId }));
      continue;
    }
    const refs = new Map<string, CanonicalAtomRef>();
    let closureUnavailable = binding.entityId !== use.entityId || binding.profile !== use.profile;
    let closureHashMismatch = false;
    for (const target of binding.targetAtomRefs) {
      refs.set(refKey(target), target);
      const proof = input.proseProjectionAuthority.profileClosures.find((item) =>
        item.payload.profile === use.profile && refKey(item.payload.targetAtomRef) === refKey(target));
      const auditProof = input.auditorProjectionAuthority.profileClosures.find((item) =>
        item.payload.profile === use.profile && refKey(item.payload.targetAtomRef) === refKey(target));
      if (proof === undefined || auditProof === undefined) {
        closureUnavailable = true;
        continue;
      }
      if (proof.closureHash !== sha256CanonicalJson(asJson(proof.payload))
          || auditProof.closureHash !== sha256CanonicalJson(asJson(auditProof.payload))
          || !sameCanonical(proof, auditProof)) {
        closureHashMismatch = true;
        continue;
      }
      for (const ref of proof?.payload.coverage.flatMap((coverage) => coverage.atomRefs) ?? []) refs.set(refKey(ref), ref);
    }
    const atomRefs = [...refs.entries()].sort(([left], [right]) => compareCanonicalUtf8V0(left, right)).map(([, ref]) => ref);
    const resolvedSources = atomRefs.map((ref) => input.canonicalAtomSources.find((source) => refKey(source.atomRef) === refKey(ref)));
    const corruptSource = resolvedSources.find((source) => source !== undefined && (
      sha256CanonicalJson(asJson(selectPinnedCanonicalAtomHashPayloadV0(source))) !== source.atom.atomHash
      || source.atom.atomHash !== source.sourceHandle.contentHash));
    const missing = closureUnavailable || closureHashMismatch || resolvedSources.some((source) => source === undefined) || corruptSource !== undefined;
    requirements.push({
      requirementId, codexUseId: use.useId, entityId: use.entityId, profile: use.profile,
      effectiveRequired, usage: effectiveRequired ? PROFILE_USAGE[use.profile] : "MAY_ENRICH",
      surface: useSurface(use.surfaceIntent), beatIds, atomRefs: missing ? [] : atomRefs,
      provenanceIds: [`use:${use.useId}`, ...beatIds.map((id) => `beat:${id}`)].sort(compareCanonicalUtf8V0),
      status: missing ? "MISSING" : "RESOLVED",
    });
    if (missing && effectiveRequired) failures.push(failure(
      closureHashMismatch ? "CONTEXT_HASH_MISMATCH" : closureUnavailable ? "UNSUPPORTED_CANON_CONSTRAINT" : corruptSource === undefined ? "UNRESOLVED_REF" : "CONTEXT_HASH_MISMATCH",
      closureHashMismatch ? `closure-proof-hash-${use.useId}` : closureUnavailable ? `missing-closure-${use.useId}` : corruptSource === undefined ? `missing-atom-${use.useId}` : `atom-hash-${corruptSource.sourceHandle.stableId}`,
      { requirementId },
    ));
  }
  requirements.sort((left, right) => compareCanonicalUtf8V0(left.requirementId, right.requirementId));
  const blockers = compileErrors(failures.filter((item) => item.code !== "OPTIONAL_SOURCE_CONFLICT"));
  const planCandidate = {
    schemaVersion: "required-plan-v0" as const,
    chapterSpecRevision: input.chapterSpec.revision,
    requirements,
    requiredRequirementIds: requirements.filter((item) => item.effectiveRequired).map((item) => item.requirementId),
    optionalRequirementIds: requirements.filter((item) => !item.effectiveRequired).map((item) => item.requirementId),
    blockers,
  };
  return { plan: RequiredPlanV0Schema.parse(planCandidate), failures };
}

export function deriveRequiredPlan(input: CompileContextInputV0): RequiredPlanV0 {
  const parsed = CompileContextInputV0Schema.safeParse(input);
  if (!parsed.success) {
    const issue = firstIssueFailure(parsed.error);
    throw new TypeError(`${issue.code}: compile input is structurally invalid at ${issue.path?.join(".") ?? "root"}`);
  }
  return derivePlanFromParsed(parsed.data).plan;
}

function structuralStats(input: CompileContextInputV0, candidates: FrozenCandidateSetV0): CompileStatsV0["work"] {
  const measured = measureCanonicalJsonUtf8V0(asJson({ input, candidates }), {
    maxBytes: Number.MAX_SAFE_INTEGER,
    maxNodes: Number.MAX_SAFE_INTEGER,
    maxWidth: Number.MAX_SAFE_INTEGER,
    maxStringBytes: Number.MAX_SAFE_INTEGER,
  });
  let maxDepth = 0;
  let maxFanOut = 0;
  let edges = 0;
  const stack: Array<{ value: unknown; depth: number }> = [{ value: { input, candidates }, depth: 0 }];
  while (stack.length > 0) {
    const { value, depth } = stack.pop()!;
    maxDepth = Math.max(maxDepth, depth);
    if (value === null || typeof value !== "object") continue;
    const children = Array.isArray(value)
      ? value
      : Object.keys(value).map((key) => (value as Record<string, unknown>)[key]);
    maxFanOut = Math.max(maxFanOut, children.length);
    edges += children.length;
    for (const child of children) stack.push({ value: child, depth: depth + 1 });
  }
  const candidateBytes = candidates.candidates.reduce((sum, candidate) =>
    sum + Buffer.byteLength(canonicalJsonStringify(asJson(candidate)), "utf8"), 0);
  return {
    nodesVisited: measured.nodes,
    edgesVisited: edges,
    maxDepthObserved: maxDepth,
    maxFanOutObserved: maxFanOut,
    candidatesVisited: candidates.candidates.length,
    candidateBytesVisited: candidateBytes,
    workUnits: measured.nodes + edges + Math.ceil(measured.bytes / 1024),
  };
}

function emptyStats(work: CompileStatsV0["work"], requiredCoreTokens = 0, proseTargetTokens = requiredCoreTokens, auditorTargetTokens = requiredCoreTokens): CompileStatsV0 {
  return {
    token: {
      hardTokenCap: CODE_OWNED_COMPILE_POLICY_V0.packer.hardTokenCap,
      proseTargetTokens,
      auditorTargetTokens,
      requiredCoreTokens,
      optionalCandidateTokens: 0,
      admittedOptionalTokens: 0,
      admittedOptionalCount: 0,
      totalPackedTokens: requiredCoreTokens,
      droppedOptionalCount: 0,
      requiredShortRenderingCount: 0,
    },
    work,
  };
}

function sourceIdentity(candidate: FrozenCandidateV0): string {
  return JSON.stringify([candidate.kind, candidate.sourceHandle.authority, candidate.sourceHandle.stableId, candidate.sourceHandle.revision]);
}

function semanticCandidate(candidate: FrozenCandidateV0): JsonValue {
  if (candidate.kind === "CANONICAL_ATOM") {
    return { kind: candidate.kind, profile: candidate.profile, atom: candidate.atom, profileClosure: candidate.profileClosure } as JsonValue;
  }
  return { kind: candidate.kind, projectedText: candidate.projectedText, nonCanonicalFlavor: candidate.nonCanonicalFlavor ?? null } as JsonValue;
}

function optionalMayMergeInto(candidate: FrozenCandidateV0, representative: FrozenCandidateV0): boolean {
  if (!sameCanonical(semanticCandidate(candidate), semanticCandidate(representative))) return false;
  if (candidate.kind !== "CANONICAL_ATOM" || representative.kind !== "CANONICAL_ATOM") return true;
  const representativeBeats = new Set(representative.beatIds);
  return candidate.beatIds.every((beatId) => representativeBeats.has(beatId));
}

function tokenCount(value: unknown): number {
  const bytes = Buffer.byteLength(canonicalJsonStringify(asJson(value)), "utf8");
  return Math.max(1, Math.ceil(bytes / 4));
}

function candidatePayload(candidates: FrozenCandidateSetV0): JsonValue {
  return {
    schemaVersion: candidates.schemaVersion,
    candidateSetId: candidates.candidateSetId,
    revision: candidates.revision,
    candidates: candidates.candidates,
  } as JsonValue;
}

function validateCandidates(
  input: CompileContextInputV0,
  candidates: FrozenCandidateSetV0,
  plan: RequiredPlanV0,
): { failures: CompileFailure[]; optionalSourceConflicts: Set<string> } {
  const failures: CompileFailure[] = [];
  const optionalSourceConflicts = new Set<string>();
  if (sha256CanonicalJson(candidatePayload(candidates)) !== candidates.contentHash) {
    failures.push(failure("CONTEXT_HASH_MISMATCH", "candidate-set-hash"));
  }
  const sources = new Map(input.canonicalAtomSources.map((source) => [refKey(source.atomRef), source]));
  for (const candidate of candidates.candidates) {
    if (candidate.kind !== "CANONICAL_ATOM") {
      const matches = input.chapterFieldProjectionAuthority.records.filter((record) =>
        record.fieldKind === candidate.kind
        && sameCanonical(record.sourceHandle, candidate.sourceHandle)
        && sameCanonical(record.proseProjection, candidate.projectedText));
      if (matches.length !== 1) {
        if (candidate.provenance === "OPTIONAL") optionalSourceConflicts.add(candidate.candidateId);
        else failures.push(failure("CONTEXT_HASH_MISMATCH", `projected-candidate-${candidate.candidateId}`));
      }
      continue;
    }
    const ref = candidateAtomRef(candidate)!;
    const source = sources.get(refKey(ref));
    if (
      source === undefined
      || !sameCanonical(candidate.atom, source.atom)
      || !sameCanonical(candidate.sourceHandle, source.sourceHandle)
      || candidate.atom.atomHash !== sha256CanonicalJson(asJson(candidate.atom.atom))
    ) failures.push(failure("CONTEXT_HASH_MISMATCH", `candidate-atom-${candidate.candidateId}`));
    const requirement = plan.requirements.find((item) => item.codexUseId === candidate.codexUseId);
    const pinnedProof = input.proseProjectionAuthority.profileClosures.find((item) =>
      item.payload.profile === candidate.profile && refKey(item.payload.targetAtomRef) === refKey(candidate.profileClosure.payload.targetAtomRef));
    if (
      requirement === undefined
      || candidate.profile !== requirement.profile
      || !requirement.atomRefs.some((item) => refKey(item) === refKey(ref))
      || (candidate.provenance === "REQUIRED" && !sameCanonical(candidate.beatIds, requirement.beatIds))
      || (candidate.provenance === "REQUIRED" && (pinnedProof === undefined || !sameCanonical(candidate.profileClosure, pinnedProof)))
    ) {
      failures.push(failure("CONTRACT_EDGE_MISMATCH", `candidate-use-${candidate.candidateId}`));
    }
  }
  for (const requirement of plan.requirements.filter((item) => item.effectiveRequired)) {
    for (const atomRef of requirement.atomRefs) {
      if (!candidates.candidates.some((candidate) => candidate.kind === "CANONICAL_ATOM"
        && candidate.provenance === "REQUIRED"
        && candidate.codexUseId === requirement.codexUseId
        && refKey(candidateAtomRef(candidate)!) === refKey(atomRef))) {
        failures.push(failure("UNRESOLVED_REF", `candidate-missing-${requirement.codexUseId}`, { requirementId: requirement.requirementId }));
      }
    }
  }
  return { failures, optionalSourceConflicts };
}

function predicateForSource(source: PinnedCanonicalAtomSourceV0) {
  const atom = source.atom.atom;
  if ("factId" in atom) return { id: atom.predicateSchemaId, version: atom.predicateSchemaVersion };
  if (atom.expression.kind !== "TEST") throw failure("UNSUPPORTED_CANON_CONSTRAINT", "composite-rule");
  return { id: atom.expression.test.predicateSchemaId, version: atom.expression.test.predicateSchemaVersion };
}

export function deriveSurfaceProjectionRequestSetV0(
  input: CompileContextInputV0,
  plan: RequiredPlanV0,
  audience: "PROSE_GENERATOR" | "AUDITOR",
): { schemaVersion: "surface-projector-v0"; requests: SurfaceProjectionRequestV0[] } {
  const registry = surfaceProjectionRegistrySnapshotV0();
  const sources = new Map(input.canonicalAtomSources.map((source) => [refKey(source.atomRef), source]));
  const requests: SurfaceProjectionRequestV0[] = [];
  const fallbackEvent = input.eventOrder.orderedEvents.at(-1)?.eventId;
  for (const requirement of plan.requirements.filter((item) => item.effectiveRequired && item.status === "RESOLVED")) {
    for (const atomRef of requirement.atomRefs) {
      const source = sources.get(refKey(atomRef));
      if (source === undefined) throw failure("UNRESOLVED_REF", "request-atom-missing", { requirementId: requirement.requirementId });
      const predicate = predicateForSource(source);
      const entry = registry.entries.find((item) => item.predicateSchemaId === predicate.id && item.predicateSchemaVersion === predicate.version);
      if (entry === undefined) throw failure("UNSUPPORTED_CANON_CONSTRAINT", "request-predicate-unsupported", { requirementId: requirement.requirementId });
      for (const beatId of requirement.beatIds) {
        const beat = input.chapterSpec.spec.beats.find((item) => item.beatId === beatId)!;
        const boundEvent = atomRef.kind === "RULE"
          ? input.ruleBindings.find((binding) => binding.ruleRef.ruleId === atomRef.ruleId && binding.ruleRef.revision === atomRef.revision && binding.beatId === beatId)?.atStoryEventId
          : undefined;
        const atStoryEventId = boundEvent ?? fallbackEvent;
        if (atStoryEventId === undefined) throw failure("UNRESOLVED_REF", "story-event-missing", { requirementId: requirement.requirementId });
        requests.push({
          requestId: `request:${audience.toLowerCase()}:${requirement.codexUseId}:${atomRef.kind.toLowerCase()}:${atomRef.kind === "FACT" ? atomRef.factId : atomRef.ruleId}:${atomRef.revision}:${beatId}`,
          atom: JSON.parse(canonicalJsonStringify(asJson(source.atom))) as SurfaceProjectionRequestV0["atom"],
          profile: requirement.profile,
          semanticRole: entry.semanticRole,
          principal: audience === "PROSE_GENERATOR" ? "WRITER" : "AUDITOR",
          audience,
          usage: requirement.usage,
          surface: audience === "AUDITOR" ? "EXPLICIT_ALLOWED" : requirement.surface,
          beatId,
          atStoryEventId,
          chapterNumber: input.chapterSpec.spec.chapterNumber,
          ...(input.chapterSpec.spec.focalization.mode === "OMNISCIENT" ? {} : {
            focalizerId: input.chapterSpec.spec.focalization.mode === "SHIFTING"
              ? beat.focalizationScopeId!
              : input.chapterSpec.spec.focalization.scopeIds[0]!,
          }),
          provenanceIds: [`requirement:${requirement.requirementId}`, `beat:${beatId}`].sort(compareCanonicalUtf8V0),
        });
      }
    }
  }
  requests.sort((left, right) => compareCanonicalUtf8V0(canonicalJsonStringify(asJson(left)), canonicalJsonStringify(asJson(right))));
  return { schemaVersion: "surface-projector-v0", requests };
}

function fieldRecord(input: CompileContextInputV0, kind: string, id: string) {
  const record = input.chapterFieldProjectionAuthority.records.find((item) => item.fieldKind === kind && item.fieldId === id);
  if (record === undefined) throw failure("UNRESOLVED_REF", `field-${kind.toLowerCase()}-${id}`);
  return record;
}

function compileReady(
  input: CompileContextInputV0,
  candidates: FrozenCandidateSetV0,
  plan: RequiredPlanV0,
  work: CompileStatsV0["work"],
  optionalSourceConflicts: ReadonlySet<string>,
): ReadyUnboundCompileResultV0 {
  const proseRequests = deriveSurfaceProjectionRequestSetV0(input, plan, "PROSE_GENERATOR");
  const auditorRequests = deriveSurfaceProjectionRequestSetV0(input, plan, "AUDITOR");
  const proseResult = surfaceProjectorV0(proseRequests, input.proseProjectionAuthority, input.expectedProseProjectionAuthorityHash);
  const auditorResult = surfaceProjectorV0(auditorRequests, input.auditorProjectionAuthority, input.expectedAuditorProjectionAuthorityHash);
  const proseProjections = proseResult.payload.projections.map((item) => item.projection).filter((item) => item.projectionAudience === "PROSE_GENERATOR");
  const auditorProjections = auditorResult.payload.projections.map((item) => item.projection).filter((item) => item.projectionAudience === "AUDITOR");
  const objective = fieldRecord(input, "OBJECTIVE", input.chapterSpec.spec.chapterId).proseProjection;
  const focalization = fieldRecord(input, "FOCALIZATION_INSTRUCTION", input.chapterSpec.spec.chapterId).proseProjection;
  const writerBeats = input.chapterSpec.spec.beats.map((beat) => ({
    beatId: beat.beatId,
    instruction: fieldRecord(input, "BEAT_INTENT", beat.beatId).proseProjection,
    required: beat.required,
    ...(beat.orderAfter.length === 0 ? {} : { orderAfter: beat.orderAfter }),
    ...(input.chapterSpec.spec.focalization.mode === "OMNISCIENT" ? {} : {
      focalizationScopeId: input.chapterSpec.spec.focalization.mode === "SHIFTING"
        ? beat.focalizationScopeId!
        : input.chapterSpec.spec.focalization.scopeIds[0]!,
    }),
  }));
  const canonicalConstraints = proseProjections.filter((item) => item.usage === "MUST_CONSTRAIN");
  const allowedToState = proseProjections.filter((item) => item.usage === "MUST_SURFACE" && item.surface === "EXPLICIT_ALLOWED");
  const hintOnly = proseProjections.filter((item) => item.surface === "HINT_ONLY");
  const forbiddenSurfaceClaims = proseProjections.flatMap((item) => item.forbiddenClaims ?? []);
  const materialize = (admittedCandidateIds: ReadonlySet<string>) => {
    const admittedProjected = candidates.candidates
      .filter((candidate): candidate is FrozenProjectedCandidateV0 =>
        candidate.kind !== "CANONICAL_ATOM" && admittedCandidateIds.has(candidate.candidateId));
    const contexts = {
      proseContext: {
      schemaVersion: "prose-context-v0",
      projectionPolicyHash: input.proseProjectionAuthority.expectedProjectionPolicyHash,
      chapter: {
        writerObjective: objective,
        writerBeats,
        narrativeFunctions: input.chapterSpec.spec.narrativeFunctions,
        focalization: { ...input.chapterSpec.spec.focalization, instruction: focalization },
        length: input.chapterSpec.spec.length,
      },
      canonicalConstraints,
      allowedToState,
      hintOnly,
      forbiddenSurfaceClaims,
      continuity: { stateAtoms: admittedProjected.filter((item) => item.kind === "CONTINUITY").map((item) => ({ stateAtomId: item.sourceHandle.stableId, canonicalValueHash: item.sourceHandle.contentHash, renderedText: item.projectedText })) },
      proseAnchors: admittedProjected.filter((item) => item.kind === "ANCHOR").map((item) => ({ anchorId: item.sourceHandle.stableId, text: item.projectedText })),
      styleRules: admittedProjected.filter((item) => item.kind === "STYLE").map((item) => item.projectedText),
      optionalEnrichment: admittedProjected.filter((item) => item.kind === "REFERENCE_TEXT").map((item) => ({ referenceId: item.sourceHandle.stableId, text: item.projectedText, nonCanonicalFlavor: item.nonCanonicalFlavor ?? false })),
      finalChecklist: plan.requirements.filter((item) => item.effectiveRequired).flatMap((item) => item.atomRefs.map((atomRef) => ({
        requirementId: finalChecklistRequirementIdV0(item.requirementId, atomRef),
        atomRef,
        usage: item.usage,
        surface: item.surface,
      }))),
      },
      auditorOnlyProjections: auditorProjections.filter((audit) => {
      const prose = proseProjections.find((item) => refKey(item.atomRef) === refKey(audit.atomRef));
      if (prose === undefined) return true;
      const text = (projection: {
        writerView: string;
        surface: string;
        modelPayload: {
          entityLabel: { text: string };
          predicate: { text: string };
          value?: { text: string } | undefined;
          instruction: { text: string };
        };
      }) => ({
        writerView: projection.writerView, surface: projection.surface,
        entityLabel: projection.modelPayload.entityLabel.text,
        predicate: projection.modelPayload.predicate.text,
        value: projection.modelPayload.value?.text,
        instruction: projection.modelPayload.instruction.text,
      });
      return !sameCanonical(text(audit), text(prose));
      }),
    };
    const proseTargetPayload = contexts.proseContext;
    const auditorTargetPayload = { proseContext: contexts.proseContext, auditOnlyProjections: contexts.auditorOnlyProjections };
    const modelVisibleTargets = [
      { target: "AUDITOR" as const, contentHash: sha256CanonicalJson(asJson(auditorTargetPayload)), tokens: tokenCount(auditorTargetPayload) },
      { target: "PROSE_SHARED" as const, contentHash: sha256CanonicalJson(asJson(proseTargetPayload)), tokens: tokenCount(proseTargetPayload) },
    ] as const;
    return {
      contexts,
      proseTargetPayload,
      auditorTargetPayload,
      modelVisibleTargets,
      maxTargetTokens: Math.max(...modelVisibleTargets.map((item) => item.tokens)),
    };
  };
  const representatives = new Map<string, FrozenCandidateV0>();
  const requiredRepresentative = new Map<string, string>();
  const admittedCandidateIds = new Set<string>();
  for (const candidate of candidates.candidates.filter((item) => item.provenance === "REQUIRED")) {
    const identity = sourceIdentity(candidate);
    const representative = representatives.get(identity);
    if (representative !== undefined && sameCanonical(semanticCandidate(candidate), semanticCandidate(representative))) {
      requiredRepresentative.set(candidate.candidateId, representative.candidateId);
    } else {
      representatives.set(identity, candidate);
      admittedCandidateIds.add(candidate.candidateId);
    }
  }
  const requiredMaterialized = materialize(admittedCandidateIds);
  const requiredModelVisibleTargets = requiredMaterialized.modelVisibleTargets;
  const requiredCoreTokens = requiredMaterialized.maxTargetTokens;
  if (requiredCoreTokens > CODE_OWNED_COMPILE_POLICY_V0.packer.hardTokenCap) {
    throw failure("CORE_OVER_BUDGET", "model-visible-target-over-budget", {
      requiredCoreTokens,
      proseTargetTokens: requiredModelVisibleTargets[1].tokens,
      auditorTargetTokens: requiredModelVisibleTargets[0].tokens,
    });
  }
  const entries: Array<{
    sequence: number; candidateId: string; action: "ADMIT_REQUIRED" | "ADMIT_OPTIONAL" | "MERGE_OPTIONAL_PROVENANCE" | "DROP_OPTIONAL_CONFLICT" | "DROP_OPTIONAL_BUDGET" | "DEDUPE";
    beforeTokens: number; afterTokens: number; relatedCandidateId?: string; reasonCode?: "OPTIONAL_SOURCE_CONFLICT";
  }> = [];
  const candidateTokenById = new Map<string, { candidateId: string; fullTokens: number }>();
  let runningTokens = requiredCoreTokens;
  for (const candidate of candidates.candidates.filter((item) => item.provenance === "REQUIRED")) {
    candidateTokenById.set(candidate.candidateId, { candidateId: candidate.candidateId, fullTokens: 0 });
    entries.push({ sequence: entries.length, candidateId: candidate.candidateId, action: "ADMIT_REQUIRED", beforeTokens: runningTokens, afterTokens: runningTokens });
    const representativeId = requiredRepresentative.get(candidate.candidateId);
    if (representativeId !== undefined) {
      entries.push({ sequence: entries.length, candidateId: candidate.candidateId, relatedCandidateId: representativeId, action: "DEDUPE", beforeTokens: runningTokens, afterTokens: runningTokens });
    }
  }
  let materialized = requiredMaterialized;
  let optionalCandidateTokens = 0;
  let admittedOptionalTokens = 0;
  let admittedOptionalCount = 0;
  let droppedOptionalCount = 0;
  for (const candidate of candidates.candidates.filter((item) => item.provenance === "OPTIONAL")) {
    const before = runningTokens;
    const identity = sourceIdentity(candidate);
    const representative = representatives.get(identity);
    const hypotheticalIds = new Set(admittedCandidateIds);
    hypotheticalIds.add(candidate.candidateId);
    const hypothetical = representative !== undefined || candidate.kind === "CANONICAL_ATOM"
      ? materialized
      : materialize(hypotheticalIds);
    const marginalTokens = Math.max(0, hypothetical.maxTargetTokens - before);
    candidateTokenById.set(candidate.candidateId, { candidateId: candidate.candidateId, fullTokens: marginalTokens });
    optionalCandidateTokens += marginalTokens;
    if (optionalSourceConflicts.has(candidate.candidateId) || (candidate.kind === "CANONICAL_ATOM" && representative === undefined)) {
      entries.push({ sequence: entries.length, candidateId: candidate.candidateId, action: "DROP_OPTIONAL_CONFLICT", beforeTokens: before, afterTokens: before, reasonCode: "OPTIONAL_SOURCE_CONFLICT" });
      droppedOptionalCount += 1;
      continue;
    }
    if (representative !== undefined) {
      if (optionalMayMergeInto(candidate, representative)) {
        entries.push({ sequence: entries.length, candidateId: candidate.candidateId, relatedCandidateId: representative.candidateId, action: "MERGE_OPTIONAL_PROVENANCE", beforeTokens: before, afterTokens: before });
      } else {
        entries.push({ sequence: entries.length, candidateId: candidate.candidateId, action: "DROP_OPTIONAL_CONFLICT", beforeTokens: before, afterTokens: before, reasonCode: "OPTIONAL_SOURCE_CONFLICT" });
        droppedOptionalCount += 1;
      }
      continue;
    }
    const nextOptional = admittedOptionalTokens + marginalTokens;
    const shareOkay = nextOptional * 10_000 <= hypothetical.maxTargetTokens * CODE_OWNED_COMPILE_POLICY_V0.packer.optionalShareBasisPointsCap;
    const budgetOkay = nextOptional <= CODE_OWNED_COMPILE_POLICY_V0.packer.optionalTokenCap
      && hypothetical.maxTargetTokens <= CODE_OWNED_COMPILE_POLICY_V0.packer.hardTokenCap;
    if (!shareOkay || !budgetOkay || marginalTokens <= 0) {
      entries.push({ sequence: entries.length, candidateId: candidate.candidateId, action: "DROP_OPTIONAL_BUDGET", beforeTokens: before, afterTokens: before });
      droppedOptionalCount += 1;
      continue;
    }
    entries.push({ sequence: entries.length, candidateId: candidate.candidateId, action: "ADMIT_OPTIONAL", beforeTokens: before, afterTokens: hypothetical.maxTargetTokens });
    runningTokens = hypothetical.maxTargetTokens;
    admittedOptionalTokens = nextOptional;
    admittedOptionalCount += 1;
    admittedCandidateIds.add(candidate.candidateId);
    representatives.set(identity, candidate);
    materialized = hypothetical;
  }
  const candidateTokens = candidates.candidates.map((candidate) => candidateTokenById.get(candidate.candidateId)!);
  const { contexts, modelVisibleTargets, maxTargetTokens } = materialized;
  const registry = surfaceProjectionRegistrySnapshotV0();
  const sources = new Map(input.canonicalAtomSources.map((source) => [refKey(source.atomRef), source]));
  const claimMatchers = new Map<string, {
    claimSchemaId: string; claimSchemaVersion: number; matcherVersion: string; matcherKind: "TYPED_COMPARATOR"; matcherPayload: JsonValue;
  }>();
  const requiredPairs = plan.requirements.filter((item) => item.effectiveRequired && item.status === "RESOLVED")
    .flatMap((requirement) => requirement.atomRefs.flatMap((atomRef) => requirement.beatIds.map((beatId) => ({ requirement, atomRef, beatId }))));
  const exactProjection = (requirementId: string, atomRef: CanonicalAtomRef, beatId: string) => {
    const matches = proseResult.payload.projections.filter((item) =>
      refKey(item.projection.atomRef) === refKey(atomRef)
      && item.projection.projectionAudience === "PROSE_GENERATOR"
      && item.provenanceIds.includes(`requirement:${requirementId}`)
      && item.provenanceIds.includes(`beat:${beatId}`));
    if (matches.length !== 1) throw failure("UNVALIDATED_HARD_CLAIM", `projection-binding-${requirementId}-${beatId}`);
    const projection = matches[0]!.projection;
    if (projection.projectionAudience !== "PROSE_GENERATOR") throw failure("UNVALIDATED_HARD_CLAIM", `projection-audience-${requirementId}-${beatId}`);
    return projection;
  };
  const claimValidationObligations = requiredPairs.map(({ requirement, atomRef, beatId }) => {
    const projection = exactProjection(requirement.requirementId, atomRef, beatId);
    const source = sources.get(refKey(atomRef))!;
    const predicate = predicateForSource(source);
    const entry = registry.entries.find((item) => item.predicateSchemaId === predicate.id && item.predicateSchemaVersion === predicate.version)!;
    const matcher = {
      claimSchemaId: entry.claimSchemaId,
      claimSchemaVersion: entry.claimSchemaVersion,
      matcherVersion: entry.matcherVersion,
      matcherKind: "TYPED_COMPARATOR" as const,
      matcherPayload: {
        predicateSchemaId: entry.predicateSchemaId,
        predicateSchemaVersion: entry.predicateSchemaVersion,
        comparatorVersion: entry.comparatorVersion,
        behaviorManifestHash: entry.behaviorManifestHash,
      },
    };
    claimMatchers.set(JSON.stringify([matcher.claimSchemaId, matcher.claimSchemaVersion, matcher.matcherVersion]), matcher);
    return {
      obligationId: claimObligationIdV0(requirement.requirementId, beatId, projection.atomRef),
      requirementId: requirement.requirementId,
      beatId,
      projectionRequestId: `request:prose_generator:${requirement.codexUseId}:${atomRef.kind.toLowerCase()}:${atomRef.kind === "FACT" ? atomRef.factId : atomRef.ruleId}:${atomRef.revision}:${beatId}`,
      atomRef: projection.atomRef,
      usage: projection.usage,
      surface: projection.surface,
      allowedHintIds: [...(projection.allowedHintIds ?? [])],
      forbiddenClaims: [...(projection.forbiddenClaims ?? [])],
      claimMatcherRefs: [{ claimSchemaId: matcher.claimSchemaId, claimSchemaVersion: matcher.claimSchemaVersion, matcherVersion: matcher.matcherVersion }],
    };
  }).sort((left, right) => compareCanonicalUtf8V0(left.obligationId, right.obligationId));
  const surfaceEvidence = requiredPairs.map(({ requirement, atomRef, beatId }) => {
    const projection = exactProjection(requirement.requirementId, atomRef, beatId);
    return {
      requirementId: claimObligationIdV0(requirement.requirementId, beatId, atomRef),
      beatId,
      projectionRequestId: `request:prose_generator:${requirement.codexUseId}:${atomRef.kind.toLowerCase()}:${atomRef.kind === "FACT" ? atomRef.factId : atomRef.ruleId}:${atomRef.revision}:${beatId}`,
      atomRef,
      requirement: projection.surfaceEvidence,
    };
  }).sort((left, right) => compareCanonicalUtf8V0(`${left.requirementId}:${left.beatId}:${refKey(left.atomRef)}`, `${right.requirementId}:${right.beatId}:${refKey(right.atomRef)}`));
  const beatProofValidationObligations = input.chapterSpec.spec.beats.flatMap((beat) => beat.proofCriteria.map((criterion) => {
    const support = input.validationSupportRegistry.payload.claimMatchers.find((item) =>
      item.claimSchemaId === criterion.claimSchemaId
      && item.claimSchemaVersion === criterion.claimSchemaVersion
      && item.matcherKinds.includes("TYPED_COMPARATOR"));
    if (support === undefined) throw failure("UNVALIDATED_HARD_CLAIM", `beat-proof-${beat.beatId}-${criterion.criterionId}`);
    const registryEntry = registry.entries.find((item) =>
      item.claimSchemaId === criterion.claimSchemaId
      && item.claimSchemaVersion === criterion.claimSchemaVersion);
    if (registryEntry === undefined) throw failure("UNVALIDATED_HARD_CLAIM", `beat-proof-registry-${beat.beatId}-${criterion.criterionId}`);
    const matcher = {
      claimSchemaId: criterion.claimSchemaId,
      claimSchemaVersion: criterion.claimSchemaVersion,
      matcherVersion: registryEntry.matcherVersion,
      matcherKind: "TYPED_COMPARATOR" as const,
      matcherPayload: {
        predicateSchemaId: registryEntry.predicateSchemaId,
        predicateSchemaVersion: registryEntry.predicateSchemaVersion,
        comparatorVersion: registryEntry.comparatorVersion,
        behaviorManifestHash: registryEntry.behaviorManifestHash,
      },
    };
    claimMatchers.set(JSON.stringify([matcher.claimSchemaId, matcher.claimSchemaVersion, matcher.matcherVersion]), matcher);
    const structurallyBoundAtomRefs = plan.requirements
      .filter((requirement) => beat.dependency.kind === "BOUND"
        && beat.dependency.codexUseIds.includes(requirement.codexUseId))
      .flatMap((requirement) => requirement.atomRefs)
      .filter((atomRef, index, all) => all.findIndex((candidate) => refKey(candidate) === refKey(atomRef)) === index)
      .filter((atomRef) => {
        const source = sources.get(refKey(atomRef));
        if (source === undefined) return false;
        const predicate = predicateForSource(source);
        const candidateEntry = registry.entries.find((item) =>
          item.predicateSchemaId === predicate.id && item.predicateSchemaVersion === predicate.version);
        return candidateEntry?.claimSchemaId === criterion.claimSchemaId
          && candidateEntry.claimSchemaVersion === criterion.claimSchemaVersion;
      });
    if (structurallyBoundAtomRefs.length !== 1) {
      throw failure("UNVALIDATED_HARD_CLAIM", `beat-proof-atom-binding-${beat.beatId}-${criterion.criterionId}`);
    }
    return {
      obligationId: `beat-proof:${beat.beatId}:${criterion.criterionId}`,
      beatId: beat.beatId,
      criterionId: criterion.criterionId,
      atomRef: structurallyBoundAtomRefs[0]!,
      expected: criterion.expected,
      claimMatcherRef: {
        claimSchemaId: matcher.claimSchemaId,
        claimSchemaVersion: matcher.claimSchemaVersion,
        matcherVersion: matcher.matcherVersion,
      },
    };
  })).sort((left, right) => compareCanonicalUtf8V0(left.obligationId, right.obligationId));
  const validation = {
    beats: input.chapterSpec.spec.beats,
    claimValidationObligations,
    beatProofValidationObligations,
    claimMatchers: [...claimMatchers.entries()].sort(([left], [right]) => compareCanonicalUtf8V0(left, right)).map(([, item]) => item),
    surfaceEvidence,
    expectedStateDeltas: input.chapterSpec.spec.expectedStateDeltas,
    disclosurePolicies: input.disclosurePolicies,
    readerDisclosureStates: input.readerDisclosureStates.map((item) => item.payload),
    characterKnowledge: input.characterKnowledge,
    lengthContract: input.chapterSpec.spec.length,
  };
  const evidence = buildEvidence(input, plan, candidates, admittedCandidateIds);
  const routeSignals = {
    chapterId: input.chapterSpec.spec.chapterId,
    chapterNumber: input.chapterSpec.spec.chapterNumber,
    narrativeFunctions: input.chapterSpec.spec.narrativeFunctions,
    riskFlags: input.chapterSpec.spec.riskFlags,
    ...(input.chapterSpec.spec.openingContractRef === undefined ? {} : { openingContractRef: input.chapterSpec.spec.openingContractRef }),
    codexUseProfiles: [...new Set(input.chapterSpec.spec.codexUses.map((use) => use.profile))].sort(compareCanonicalUtf8V0),
    requiredBeatCount: input.chapterSpec.spec.beats.filter((beat) => beat.required).length,
    disclosureOperationCount: proseResult.payload.disclosureObligations.length,
    expectedStateDeltaCount: input.chapterSpec.spec.expectedStateDeltas.length,
    forbiddenProjectionCount: proseProjections.filter((item) => item.surface === "FORBIDDEN").length,
    hintOnlyProjectionCount: hintOnly.length,
  };
  const result = {
    status: "READY" as const,
    requirements: plan.requirements,
    blockers: [] as const,
    contexts,
    validation,
    routeSignals,
    evidence,
    stats: {
      token: {
        hardTokenCap: CODE_OWNED_COMPILE_POLICY_V0.packer.hardTokenCap,
        proseTargetTokens: modelVisibleTargets[1].tokens,
        auditorTargetTokens: modelVisibleTargets[0].tokens,
        requiredCoreTokens,
        optionalCandidateTokens,
        admittedOptionalTokens,
        admittedOptionalCount,
        totalPackedTokens: maxTargetTokens,
        droppedOptionalCount,
        requiredShortRenderingCount: 0,
      },
      work,
    },
    packTrace: { policy: CODE_OWNED_COMPILE_POLICY_V0, candidateSet: candidates, candidateTokens, entries, requiredModelVisibleTargets, modelVisibleTargets },
    requiredCoreHash: sha256CanonicalJson(asJson({
      proseTargetPayload: requiredMaterialized.proseTargetPayload,
      auditorTargetPayload: requiredMaterialized.auditorTargetPayload,
    })),
    projectionReceipts: {
      proseSurface: [proseResult.payload.receipt],
      auditorSurface: [auditorResult.payload.receipt],
      proseProjectionAuthorityHash: input.expectedProseProjectionAuthorityHash,
      auditorProjectionAuthorityHash: input.expectedAuditorProjectionAuthorityHash,
      chapterFieldAuthorityHash: input.chapterFieldProjectionAuthority.contentHash,
    },
  };
  return ReadyUnboundCompileResultV0Schema.parse(result);
}

function buildEvidence(
  input: CompileContextInputV0,
  plan: RequiredPlanV0,
  candidates?: FrozenCandidateSetV0,
  admittedCandidateIds?: ReadonlySet<string>,
) {
  const entries = new Map<CompileDependencyCategoryV0, StableReadHandleV0[]>();
  const add = (category: CompileDependencyCategoryV0, handle: StableReadHandleV0) => {
    const list = entries.get(category) ?? [];
    if (!list.some((item) => sameCanonical(item, handle))) list.push(handle);
    entries.set(category, list);
  };
  add("CHAPTER_SPEC", {
    stableId: input.chapterSpec.artifactId,
    authority: input.chapterSpec.revision.authority,
    revision: input.chapterSpec.revision.revision,
    contentHash: input.chapterSpec.revision.contentHash,
  });
  add("PROFILE_CLOSURE_REGISTRY", {
    stableId: input.codexUseClosureAuthority.payload.authorityId,
    authority: "codex-use-closure",
    revision: input.codexUseClosureAuthority.payload.revision,
    contentHash: input.codexUseClosureAuthority.contentHash,
  });
  add("PROJECTION_REGISTRY", { stableId: "prose-projection-authority", authority: "surface-projector", revision: "v0", contentHash: input.expectedProseProjectionAuthorityHash });
  add("PROJECTION_REGISTRY", { stableId: "auditor-projection-authority", authority: "surface-projector", revision: "v0", contentHash: input.expectedAuditorProjectionAuthorityHash });
  add("CHAPTER_FIELD_PROJECTOR", {
    stableId: input.chapterFieldProjectionAuthority.authorityId,
    authority: "chapter-field-projector",
    revision: input.chapterFieldProjectionAuthority.revision,
    contentHash: input.chapterFieldProjectionAuthority.contentHash,
  });
  add("VALIDATION_REGISTRY", { stableId: "validation-support", authority: "validation-registry", revision: input.validationSupportRegistry.payload.registryVersion, contentHash: input.validationSupportRegistry.registryHash });
  add("CLAIM_MATCHER_REGISTRY", { stableId: "claim-matchers", authority: "validation-registry", revision: input.validationSupportRegistry.payload.registryVersion, contentHash: input.validationSupportRegistry.registryHash });
  add("STORY_EVENT_ORDER", { stableId: input.eventOrder.revision.artifactId, authority: input.eventOrder.revision.authority, revision: input.eventOrder.revision.revision, contentHash: input.eventOrder.revision.contentHash });
  const usedRefs = new Set(plan.requirements.filter((item) => item.effectiveRequired).flatMap((item) => item.atomRefs.map(refKey)));
  const usedFactIds = new Set(plan.requirements.filter((item) => item.effectiveRequired).flatMap((item) =>
    item.atomRefs.flatMap((ref) => ref.kind === "FACT" ? [ref.factId] : [])));
  const revisionHandle = (revision: { authority: string; artifactId: string; revision: string; contentHash: StableReadHandleV0["contentHash"] }): StableReadHandleV0 => ({
    stableId: revision.artifactId, authority: revision.authority, revision: revision.revision, contentHash: revision.contentHash,
  });
  for (const authority of [input.proseProjectionAuthority.authorAccess, input.auditorProjectionAuthority.authorAccess]) {
    add("AUTHOR_ACCESS", {
      ...revisionHandle(authority.authorityRevision),
      contentHash: sha256CanonicalJson(asJson(authority)),
    });
  }
  const disclosurePolicies = [input.proseProjectionAuthority.disclosurePolicies, input.auditorProjectionAuthority.disclosurePolicies].flat();
  const safeHints = [input.proseProjectionAuthority.safeHints, input.auditorProjectionAuthority.safeHints].flat();
  const readerStates = [input.proseProjectionAuthority.readerDisclosureStates, input.auditorProjectionAuthority.readerDisclosureStates].flat();
  const knowledgeStates = [input.proseProjectionAuthority.characterKnowledge, input.auditorProjectionAuthority.characterKnowledge].flat();
  const ruleBindings = [input.proseProjectionAuthority.ruleBindings, input.auditorProjectionAuthority.ruleBindings].flat();
  for (const policy of disclosurePolicies) if (usedFactIds.has(policy.factId)) {
    add("DISCLOSURE_POLICY", { ...revisionHandle(policy.authorityRevision), contentHash: sha256CanonicalJson(asJson(policy)) });
    for (const hintRef of policy.allowedHintRefs) {
      const hint = safeHints.find((item) => sameCanonical(item.revisionRef, hintRef));
      if (hint !== undefined) add("SAFE_HINT", { ...revisionHandle(hint.revisionRef), contentHash: sha256CanonicalJson(asJson(hint)) });
    }
  }
  for (const state of readerStates) if (usedFactIds.has(state.payload.factId)) {
    add("READER_DISCLOSURE", { ...revisionHandle(state.readerStateRevision), contentHash: sha256CanonicalJson(asJson(state)) });
  }
  for (const knowledge of knowledgeStates) if (usedFactIds.has(knowledge.factId)) {
    add("CHARACTER_KNOWLEDGE", { ...revisionHandle(knowledge.authorityRevision), contentHash: sha256CanonicalJson(asJson(knowledge)) });
  }
  for (const binding of ruleBindings) if (usedRefs.has(refKey(binding.ruleRef))) {
    add("RULE_STACK", {
      stableId: `${binding.ruleRef.ruleId}:${binding.beatId}`,
      authority: binding.eventOrderSnapshotRevision.authority,
      revision: binding.bindingSchemaVersion,
      contentHash: sha256CanonicalJson(asJson(binding)),
    });
  }
  for (const source of input.canonicalAtomSources) if (usedRefs.has(refKey(source.atomRef))) add("CANONICAL_ATOM", source.sourceHandle);
  for (const candidate of candidates?.candidates ?? []) {
    if (candidate.kind === "CANONICAL_ATOM" || !admittedCandidateIds?.has(candidate.candidateId)) continue;
    const category: CompileDependencyCategoryV0 = candidate.kind === "CONTINUITY"
      ? "STORY_EVENT"
      : candidate.kind === "ANCHOR" ? "MANUSCRIPT_ANCHOR" : candidate.kind;
    add(category, candidate.sourceHandle);
  }
  return {
    entries: [...entries.entries()]
      .map(([category, handles]) => {
        handles.sort((left, right) => compareCanonicalUtf8V0(JSON.stringify([left.authority, left.stableId, left.revision]), JSON.stringify([right.authority, right.stableId, right.revision])));
        return { category, handles, dependencySetHash: sha256CanonicalJson(asJson(handles)) };
      })
      .sort((left, right) => compareCanonicalUtf8V0(left.category, right.category)),
  };
}

function blockedResult(
  input: CompileContextInputV0,
  candidates: FrozenCandidateSetV0,
  plan: RequiredPlanV0,
  failures: readonly CompileFailure[],
  work: CompileStatsV0["work"],
): UnboundCompileResultV0 {
  const allFailures = failures.length > 0 ? failures : [failure("INCOMPLETE_CONTEXT_CONTRACT", "compile-blocked")];
  const coreOverflow = allFailures.some((item) => item.code === "CORE_OVER_BUDGET");
  const requiredTokens = coreOverflow
    ? Math.max(...allFailures.map((item) => item.requiredCoreTokens ?? 0), CODE_OWNED_COMPILE_POLICY_V0.packer.hardTokenCap + 1)
    : 0;
  const proseTargetTokens = coreOverflow ? Math.max(...allFailures.map((item) => item.proseTargetTokens ?? 0)) : 0;
  const auditorTargetTokens = coreOverflow ? Math.max(...allFailures.map((item) => item.auditorTargetTokens ?? 0)) : 0;
  const requirements = plan.requirements.map((item) => {
    const itemFailure = allFailures.find((candidate) => candidate.requirementId === item.requirementId);
    if (itemFailure === undefined || !item.effectiveRequired) return item;
    return { ...item, status: "MISSING" as const, atomRefs: [] };
  });
  const blockers = compileErrors(allFailures.map((item) => {
    if (item.requirementId === undefined) return item;
    const requirement = requirements.find((candidate) => candidate.requirementId === item.requirementId);
    if (requirement?.effectiveRequired) return item;
    const { requirementId: _requirementId, ...withoutRequirement } = item;
    return withoutRequirement;
  }));
  const candidate = {
    status: "BLOCKED" as const,
    requirements,
    blockers,
    evidence: buildEvidence(input, plan),
    stats: emptyStats(work, requiredTokens, proseTargetTokens, auditorTargetTokens),
  };
  return BlockedUnboundCompileResultV0Schema.parse(candidate);
}

function asFailure(error: unknown): CompileFailure {
  if (error instanceof SurfaceProjectorV0Error) {
    const detail = error.message.replace(/^[A-Z_]+:\s*/, "").replace(/[^A-Za-z0-9._:-]+/g, "-").replace(/^-|-$/g, "").slice(0, 160);
    return failure(compileStageCode(error.code), `surface-projection:${detail || "failure"}`);
  }
  if (typeof error === "object" && error !== null && "code" in error && "detailKey" in error) return error as CompileFailure;
  if (typeof error === "object" && error !== null && "issues" in error && Array.isArray(error.issues)) {
    const first = error.issues[0] as { path?: unknown } | undefined;
    const path = Array.isArray(first?.path) ? first.path.filter((item): item is string | number => typeof item === "string" || typeof item === "number") : [];
    return failure("INCOMPLETE_CONTEXT_CONTRACT", `output-${path.join("-") || "root"}`, { path });
  }
  return failure("INCOMPLETE_CONTEXT_CONTRACT", "compiler-exception");
}

export function compileUnboundAgentContexts(
  inputCandidate: CompileContextInputV0,
  candidateSetCandidate: FrozenCandidateSetV0,
): UnboundCompileResultV0 {
  const inputResult = CompileContextInputV0Schema.safeParse(inputCandidate);
  if (!inputResult.success) {
    const issue = firstIssueFailure(inputResult.error);
    throw new TypeError(`${issue.code}: compile input is structurally invalid at ${issue.path?.join(".") ?? "root"}`);
  }
  const candidateResult = FrozenCandidateSetV0Schema.safeParse(candidateSetCandidate);
  if (!candidateResult.success) {
    const issue = firstIssueFailure(candidateResult.error);
    throw new TypeError(`${issue.code}: candidate set is structurally invalid at ${issue.path?.join(".") ?? "root"}`);
  }
  const input = inputResult.data;
  const candidates = candidateResult.data;
  const work = structuralStats(input, candidates);
  const derived = derivePlanFromParsed(input);
  const workOverflow = work.nodesVisited > CODE_OWNED_COMPILE_POLICY_V0.work.maxNodes
    || work.edgesVisited > CODE_OWNED_COMPILE_POLICY_V0.work.maxEdges
    || work.maxDepthObserved > CODE_OWNED_COMPILE_POLICY_V0.work.maxDepth
    || work.maxFanOutObserved > CODE_OWNED_COMPILE_POLICY_V0.work.maxFanOut
    || work.candidatesVisited > CODE_OWNED_COMPILE_POLICY_V0.work.maxCandidateCount
    || work.candidateBytesVisited > CODE_OWNED_COMPILE_POLICY_V0.work.maxCandidateBytes
    || work.workUnits > CODE_OWNED_COMPILE_POLICY_V0.work.maxWorkUnits;
  const candidateValidation = validateCandidates(input, candidates, derived.plan);
  const failures = [
    ...derived.failures.filter((item) => item.code !== "OPTIONAL_SOURCE_CONFLICT"),
    ...candidateValidation.failures,
    ...(workOverflow ? [failure("CONTEXT_WORK_LIMIT", "compile-work-limit")] : []),
  ];
  if (derived.plan.blockers.length > 0 || failures.length > 0) {
    return blockedResult(input, candidates, derived.plan, failures, work);
  }
  try {
    return compileReady(input, candidates, derived.plan, work, candidateValidation.optionalSourceConflicts);
  } catch (error) {
    return blockedResult(input, candidates, derived.plan, [asFailure(error)], work);
  }
}

export function compileContextV0(
  input: CompileContextInputV0,
  candidates: FrozenCandidateSetV0,
): UnboundCompileResultV0 {
  return compileUnboundAgentContexts(input, candidates);
}

export function verifyCompileContextV0(
  candidate: UnboundCompileResultV0,
  input: CompileContextInputV0,
  candidates: FrozenCandidateSetV0,
): UnboundCompileResultV0 {
  let actual: UnboundCompileResultV0;
  let parsedCandidates: FrozenCandidateSetV0;
  try {
    actual = UnboundCompileResultV0Schema.parse(candidate);
    parsedCandidates = FrozenCandidateSetV0Schema.parse(candidates);
  } catch {
    throw new TypeError("CONTEXT_HASH_MISMATCH: verifier input is not a guarded compiler artifact");
  }
  if (actual.status === "READY" && !sameCanonical(actual.packTrace.candidateSet, parsedCandidates)) {
    throw new TypeError("CONTEXT_HASH_MISMATCH: READY candidate universe differs from the exact frozen input set");
  }
  const expected = compileContextV0(input, parsedCandidates);
  if (!sameCanonical(actual, expected)) {
    throw new TypeError("CONTEXT_HASH_MISMATCH: compile result failed deterministic rederivation");
  }
  return UnboundCompileResultV0Schema.parse(actual);
}
