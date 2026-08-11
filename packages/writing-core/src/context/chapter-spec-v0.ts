import {
  ChapterSpecArtifactV2Schema,
  ChapterSpecCandidateV0Schema,
  ChapterSpecMaterializationAuthorityV0Schema,
  ChapterSpecRuntimeVerificationRootV0Schema,
  PlanningCatalogSnapshotV0Schema,
  OutlineBeatCodexSeedInputV0Schema,
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  RevisionRefSchema,
  ValidationSupportRegistryEnvelopeV0Schema,
  type ChapterSpecArtifactV2,
  type ChapterSpecCandidateV0,
  type ChapterSpecMaterializationAuthorityV0,
  type ChapterSpecRuntimeVerificationRootV0,
  type ChapterSpecV2,
  type CodexUseV0,
  type OutlineBeatCodexSeedResultV0,
  type PlanningCatalogSnapshotV0,
  type RevisionRef,
  type Sha256,
  type UnboundMentionReportV0,
  type ValidationSupportRegistryEnvelopeV0,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import type { z } from "zod";

import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";

const MAX_NODES = 50_000;
const MAX_WIDTH = 10_000;

export class ChapterSpecV0Error extends TypeError {
  readonly code: WriterContextErrorCode;

  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "ChapterSpecV0Error";
    this.code = code;
  }
}

export type ChapterSpecImmutable<T> =
  T extends string | number | boolean | null | undefined
    ? T
    : T extends ReadonlyArray<infer U>
      ? ReadonlyArray<ChapterSpecImmutable<U>>
      : T extends object
        ? { readonly [K in keyof T]: ChapterSpecImmutable<T[K]> }
        : T;

declare const verifiedChapterSpecArtifactBrand: unique symbol;
export type VerifiedChapterSpecArtifactV2 =
  ChapterSpecImmutable<ChapterSpecArtifactV2> & {
    readonly [verifiedChapterSpecArtifactBrand]: true;
  };

function fail(code: WriterContextErrorCode, message: string): never {
  throw new ChapterSpecV0Error(code, message);
}

function isSafePlainData(input: unknown, requireFrozen = false): boolean {
  type Frame = { value: unknown; exit: boolean };
  const stack: Frame[] = [{ value: input, exit: false }];
  const active = new Set<object>();
  let nodes = 0;
  try {
    while (stack.length > 0) {
      const frame = stack.pop()!;
      if (frame.exit) {
        active.delete(frame.value as object);
        continue;
      }
      nodes += 1;
      if (nodes > MAX_NODES) return false;
      const value = frame.value;
      if (
        value === null ||
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
      ) continue;
      if (typeof value !== "object" || active.has(value)) return false;
      if (requireFrozen && !Object.isFrozen(value)) return false;
      active.add(value);
      stack.push({ value, exit: true });
      const prototype = Object.getPrototypeOf(value);
      if (Array.isArray(value)) {
        if (prototype !== Array.prototype) return false;
        const length = Object.getOwnPropertyDescriptor(value, "length");
        if (
          length === undefined ||
          !("value" in length) ||
          !Number.isInteger(length.value) ||
          length.value < 0 ||
          length.value > MAX_WIDTH ||
          Reflect.ownKeys(value).length !== length.value + 1 ||
          nodes + length.value > MAX_NODES
        ) return false;
        for (let index = 0; index < length.value; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
          if (
            descriptor === undefined ||
            !("value" in descriptor) ||
            !descriptor.enumerable
          ) return false;
          stack.push({ value: descriptor.value, exit: false });
        }
        continue;
      }
      if (prototype !== Object.prototype && prototype !== null) return false;
      const keys = Reflect.ownKeys(value);
      if (keys.length > MAX_WIDTH || nodes + keys.length > MAX_NODES) return false;
      for (const key of keys) {
        if (typeof key !== "string") return false;
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (
          descriptor === undefined ||
          !("value" in descriptor) ||
          !descriptor.enumerable
        ) return false;
        stack.push({ value: descriptor.value, exit: false });
      }
    }
    return true;
  } catch {
    return false;
  }
}

function canonicalInput(
  input: unknown,
  label: string,
  requireFrozen = false,
): string {
  if (!isSafePlainData(input, requireFrozen)) {
    return fail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      `${label} must be bounded, acyclic${requireFrozen ? ", deeply frozen," : ""} plain JSON data`,
    );
  }
  try {
    return canonicalJsonStringify(input as JsonValue);
  } catch {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} is not canonical JSON data`);
  }
}

function parseExact<T>(
  input: unknown,
  schema: z.ZodType<T>,
  label: string,
  requireFrozen = false,
): T {
  const canonical = canonicalInput(input, label, requireFrozen);
  let parsed: ReturnType<typeof schema.safeParse>;
  try {
    parsed = schema.safeParse(JSON.parse(canonical) as unknown);
  } catch {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} could not be safely parsed`);
  }
  if (!parsed.success) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} does not match its strict schema`);
  }
  if (canonicalInput(parsed.data, `parsed ${label}`) !== canonical) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} must not require schema repair`);
  }
  return parsed.data;
}

function deepFreeze<T>(value: T): ChapterSpecImmutable<T> {
  const stack: object[] = [];
  const seen = new Set<object>();
  if (value !== null && typeof value === "object") stack.push(value);
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const key of Reflect.ownKeys(current)) {
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (descriptor !== undefined && "value" in descriptor) {
        const child = descriptor.value;
        if (child !== null && typeof child === "object") stack.push(child);
      }
    }
    Object.freeze(current);
  }
  return value as ChapterSpecImmutable<T>;
}

function cloneFrozen<T>(value: T, label: string): ChapterSpecImmutable<T> {
  return deepFreeze(JSON.parse(canonicalInput(value, label)) as T);
}

function hashJson(input: unknown): Sha256 {
  return sha256CanonicalJson(JSON.parse(canonicalInput(input, "hash input")) as JsonValue);
}

function sameCanonical(left: unknown, right: unknown): boolean {
  return canonicalInput(left, "left identity") === canonicalInput(right, "right identity");
}

function sameRevisionIdentity(left: RevisionRef, right: RevisionRef): boolean {
  return (
    left.authority === right.authority &&
    left.artifactId === right.artifactId &&
    left.revision === right.revision
  );
}

function assertUnique(
  values: readonly string[],
  code: WriterContextErrorCode,
  label: string,
): void {
  if (new Set(values).size !== values.length) fail(code, `${label} must be unique`);
}

function verifySupportRegistry(
  candidate: unknown,
  expectedHash: Sha256,
): ChapterSpecImmutable<ValidationSupportRegistryEnvelopeV0> {
  const registry = parseExact(
    candidate,
    ChapterSpecMaterializationAuthorityV0Schema.shape.validationSupportRegistry,
    "validation support registry",
  );
  if (registry.registryHash !== hashJson(registry.payload) || registry.registryHash !== expectedHash) {
    fail("STALE_CONTEXT", "Validation support registry is not the externally pinned revision");
  }
  assertUnique(
    registry.payload.claimSchemas.map((item) =>
      JSON.stringify([item.claimSchemaId, item.claimSchemaVersion]),
    ),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "supported proof schemas",
  );
  assertUnique(
    registry.payload.expectedStateDeltaSchemas.map((item) =>
      JSON.stringify([item.schemaId, item.schemaVersion]),
    ),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "supported delta schemas",
  );
  return deepFreeze(registry);
}

export function chapterSpecCandidateHashV0(candidate: unknown): Sha256 {
  const parsed = parseExact(
    candidate,
    ChapterSpecCandidateV0Schema,
    "chapter spec candidate",
  );
  return hashJson(parsed);
}

function unboundReportPayload(report: UnboundMentionReportV0): JsonValue {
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

function validateCandidateGraph(candidate: ChapterSpecCandidateV0): void {
  assertUnique(candidate.narrativeFunctions, "INCOMPLETE_CONTEXT_CONTRACT", "narrative functions");
  assertUnique(candidate.riskFlags, "INCOMPLETE_CONTEXT_CONTRACT", "risk flags");
  assertUnique(candidate.beats.map((beat) => beat.beatId), "INCOMPLETE_CONTEXT_CONTRACT", "beat IDs");
  assertUnique(candidate.codexUses.map((use) => use.useId), "INCOMPLETE_CONTEXT_CONTRACT", "Codex use IDs");
  assertUnique(
    candidate.expectedStateDeltas.map((delta) => delta.deltaId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "expected-state delta IDs",
  );
  const criterionIds = candidate.beats.flatMap((beat) =>
    beat.proofCriteria.map((criterion) => criterion.criterionId),
  );
  assertUnique(criterionIds, "INCOMPLETE_CONTEXT_CONTRACT", "global proof criterion IDs");

  const beatIds = new Set(candidate.beats.map((beat) => beat.beatId));
  const useIds = new Set(candidate.codexUses.map((use) => use.useId));
  const scopeIds = new Set(candidate.focalization.scopeIds);
  for (const beat of candidate.beats) {
    if (beat.dependency.kind !== "BOUND" || beat.dependency.codexUseIds.length === 0) {
      fail("INCOMPLETE_CONTEXT_CONTRACT", "M1 accepts only nonempty BOUND beat dependencies");
    }
    assertUnique(
      beat.dependency.codexUseIds,
      "CONTRACT_EDGE_MISMATCH",
      `Codex use edges for ${beat.beatId}`,
    );
    for (const useId of beat.dependency.codexUseIds) {
      if (!useIds.has(useId)) fail("UNRESOLVED_REF", `Unknown Codex use edge ${useId}`);
    }
    for (const predecessor of beat.orderAfter) {
      if (!beatIds.has(predecessor)) fail("UNRESOLVED_REF", `Unknown beat order edge ${predecessor}`);
      if (predecessor === beat.beatId) {
        fail("INCOMPLETE_CONTEXT_CONTRACT", "A beat cannot order itself after itself");
      }
    }
    assertUnique(
      beat.orderAfter,
      "CONTRACT_EDGE_MISMATCH",
      `beat order edges for ${beat.beatId}`,
    );
    if (beat.focalizationScopeId !== undefined && !scopeIds.has(beat.focalizationScopeId)) {
      fail("POV_COVERAGE_UNAVAILABLE", "Beat references an unknown focalization scope");
    }
  }
  if (candidate.riskFlags.includes("POV_SHIFT")) {
    if (candidate.focalization.mode !== "SHIFTING") {
      fail("POV_POLICY_CONFLICT", "POV_SHIFT requires SHIFTING focalization mode");
    }
    for (const beat of candidate.beats) {
      if (beat.focalizationScopeId === undefined) {
        fail("POV_COVERAGE_UNAVAILABLE", "POV_SHIFT requires focalization coverage for every beat");
      }
    }
  }

  const indegree = new Map(candidate.beats.map((beat) => [beat.beatId, beat.orderAfter.length]));
  const dependents = new Map<string, string[]>();
  for (const beat of candidate.beats) {
    for (const predecessor of beat.orderAfter) {
      const list = dependents.get(predecessor) ?? [];
      list.push(beat.beatId);
      dependents.set(predecessor, list);
    }
  }
  const queue = candidate.beats
    .filter((beat) => indegree.get(beat.beatId) === 0)
    .map((beat) => beat.beatId);
  let cursor = 0;
  let visited = 0;
  while (cursor < queue.length) {
    const current = queue[cursor++]!;
    visited += 1;
    for (const dependent of dependents.get(current) ?? []) {
      const next = indegree.get(dependent)! - 1;
      indegree.set(dependent, next);
      if (next === 0) queue.push(dependent);
    }
  }
  if (visited !== candidate.beats.length) {
    fail("INCOMPLETE_CONTEXT_CONTRACT", "Beat order graph must be acyclic");
  }

  const declaredDeltaIds = new Set(candidate.expectedStateDeltas.map((delta) => delta.deltaId));
  const referencedDeltaIdList = candidate.beats.flatMap(
    (beat) => beat.expectedStateDeltaIds,
  );
  assertUnique(
    referencedDeltaIdList,
    "INCOMPLETE_CONTEXT_CONTRACT",
    "expected-state delta references across beats",
  );
  const referencedDeltaIds = new Set(referencedDeltaIdList);
  if (
    declaredDeltaIds.size !== referencedDeltaIds.size ||
    [...declaredDeltaIds].some((deltaId) => !referencedDeltaIds.has(deltaId))
  ) {
    fail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      "Beat delta references must exactly cover the typed expected-state delta set",
    );
  }
}

function validateCatalogAndSupport(
  candidate: ChapterSpecCandidateV0,
  planningCatalog: PlanningCatalogSnapshotV0,
  normalizationPolicyVersion: string,
  registry: ChapterSpecImmutable<ValidationSupportRegistryEnvelopeV0>,
): RevisionRef | undefined {
  if (
    candidate.planningCatalogSnapshotId !==
    planningCatalog.planningCatalogSnapshotId
  ) {
    fail("STALE_CONTEXT", "Candidate used a different planning catalog snapshot");
  }
  if (
    normalizationPolicyVersion !== PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0
    || planningCatalog.normalizationPolicyVersion !== normalizationPolicyVersion
  ) {
    fail("STALE_CONTEXT", "Planning catalog normalization policy drifted");
  }
  assertUnique(
    planningCatalog.entities.map((entity) => entity.entityId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "planning catalog entity IDs",
  );
  for (const entity of planningCatalog.entities) {
    assertUnique(
      entity.supportedProfiles,
      "INCOMPLETE_CONTEXT_CONTRACT",
      `supported profiles for ${entity.entityId}`,
    );
  }
  assertUnique(
    planningCatalog.openingContracts.map((item) => item.openingContractId),
    "INCOMPLETE_CONTEXT_CONTRACT",
    "opening contract IDs",
  );
  const entities = new Map(
    planningCatalog.entities.map((entity) => [entity.entityId, entity]),
  );
  for (const use of candidate.codexUses) {
    const entity = entities.get(use.entityId);
    if (entity === undefined) fail("UNRESOLVED_REF", `Unknown Codex entity ${use.entityId}`);
    if (!entity.supportedProfiles.includes(use.profile)) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", `Unsupported profile for ${use.entityId}`);
    }
  }
  const supportedClaims = new Set(
    registry.payload.claimSchemas.map((item) =>
      JSON.stringify([item.claimSchemaId, item.claimSchemaVersion]),
    ),
  );
  for (const criterion of candidate.beats.flatMap((beat) => beat.proofCriteria)) {
    if (!supportedClaims.has(JSON.stringify([criterion.claimSchemaId, criterion.claimSchemaVersion]))) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Unknown proof criterion schema");
    }
  }
  const supportedDeltas = new Set(
    registry.payload.expectedStateDeltaSchemas.map((item) =>
      JSON.stringify([item.schemaId, item.schemaVersion]),
    ),
  );
  for (const delta of candidate.expectedStateDeltas) {
    if (!supportedDeltas.has(JSON.stringify([delta.schemaId, delta.schemaVersion]))) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Unknown expected-state delta schema");
    }
  }
  if (candidate.openingContractId === undefined) return undefined;
  const opening = planningCatalog.openingContracts.find(
    (item) => item.openingContractId === candidate.openingContractId,
  );
  if (opening === undefined) fail("UNRESOLVED_REF", "Unknown opening contract ID");
  return opening.revision;
}

export interface VerifiedChapterSpecCandidateSemanticsV0 {
  readonly candidate: ChapterSpecImmutable<ChapterSpecCandidateV0>;
  readonly effectiveCodexUses: ChapterSpecImmutable<readonly CodexUseV0[]>;
  readonly openingContractRef?: ChapterSpecImmutable<RevisionRef>;
}

/** Pure semantic verifier for broad ChapterSpec coverage. It consumes only
 * caller-supplied immutable DTOs and returns no store, owner, issuance, head,
 * persistence, or capability. Production acceptance uses the same function. */
export function verifyChapterSpecCandidateSemanticsV0(input: {
  readonly candidate: unknown;
  readonly planningCatalog: unknown;
  readonly validationSupportRegistry: unknown;
}): VerifiedChapterSpecCandidateSemanticsV0 {
  // Preserve the closed edge-error taxonomy before the strict schema reports
  // a broader contract error. This inspection never authorizes the candidate;
  // the exact schema parse below remains the sole DTO acceptance boundary.
  if (isSafePlainData(input.candidate, false)) {
    const rawBeats = (input.candidate as {
      readonly beats?: readonly {
        readonly dependency?: { readonly codexUseIds?: readonly unknown[] };
        readonly orderAfter?: readonly unknown[];
      }[];
    }).beats;
    if (Array.isArray(rawBeats)) {
      for (const beat of rawBeats) {
        for (const values of [beat.dependency?.codexUseIds, beat.orderAfter]) {
          if (Array.isArray(values) && new Set(values).size !== values.length) {
            fail("CONTRACT_EDGE_MISMATCH", "Beat edges must be unique");
          }
        }
      }
    }
  }
  const candidate = parseExact(input.candidate, ChapterSpecCandidateV0Schema, "ChapterSpec semantic candidate");
  const planningCatalog = parseExact(input.planningCatalog, PlanningCatalogSnapshotV0Schema, "ChapterSpec semantic planning catalog");
  const registryInput = parseExact(input.validationSupportRegistry, ValidationSupportRegistryEnvelopeV0Schema, "ChapterSpec semantic support registry");
  const registry = verifySupportRegistry(registryInput, registryInput.registryHash);
  validateCandidateGraph(candidate);
  const openingContractRef = validateCatalogAndSupport(
    candidate,
    planningCatalog,
    planningCatalog.normalizationPolicyVersion,
    registry,
  );
  return deepFreeze({
    candidate: cloneFrozen(candidate, "verified semantic candidate"),
    effectiveCodexUses: cloneFrozen(deriveEffectiveUses(candidate), "verified effective Codex uses"),
    ...(openingContractRef === undefined
      ? {}
      : { openingContractRef: cloneFrozen(openingContractRef, "verified opening contract ref") }),
  });
}

function deriveEffectiveUses(candidate: ChapterSpecCandidateV0): CodexUseV0[] {
  const requiredUseIds = new Set(
    candidate.beats
      .filter((beat) => beat.required)
      .flatMap((beat) => beat.dependency.codexUseIds),
  );
  return candidate.codexUses.map((use) => ({
    useId: use.useId,
    entityId: use.entityId,
    profile: use.profile,
    surfaceIntent: use.surfaceIntent,
    required: use.required || requiredUseIds.has(use.useId),
  }));
}

interface VerifiedRootPartsV0 {
  readonly root: ChapterSpecImmutable<ChapterSpecRuntimeVerificationRootV0>;
  readonly candidate: ChapterSpecCandidateV0;
  readonly authority: ChapterSpecMaterializationAuthorityV0;
  readonly registry: ChapterSpecImmutable<ValidationSupportRegistryEnvelopeV0>;
}

function verifyRuntimeRoot(rootInput: unknown): VerifiedRootPartsV0 {
  const root = parseExact(
    rootInput,
    ChapterSpecRuntimeVerificationRootV0Schema,
    "ChapterSpec runtime verification root",
    true,
  );
  const candidate = root.candidate;
  const memo = root.plannerMemoArtifact;
  const report = root.unboundMentionReport;
  const authority = root.materializationAuthority;
  const candidateHash = hashJson(candidate);
  const memoByteLength = new TextEncoder().encode(memo.memoText).byteLength;
  if (
    memo.memoUtf8Hash !== sha256Utf8(memo.memoText) ||
    memo.memoByteLength !== memoByteLength ||
    memo.candidateHash !== candidateHash ||
    memo.chapterNumber !== candidate.chapterNumber
  ) {
    fail("CONTEXT_HASH_MISMATCH", "Parsed Planner memo artifact drifted");
  }
  if (
    report.resultHash !== hashJson(unboundReportPayload(report)) ||
    report.resultHash !== root.expectedUnboundMentionReportHash ||
    report.candidateHash !== candidateHash ||
    report.memoUtf8Hash !== memo.memoUtf8Hash ||
    report.memoByteLength !== memo.memoByteLength ||
    report.planningCatalogSnapshotId !== candidate.planningCatalogSnapshotId ||
    !sameCanonical(report.planningCatalogRevision, authority.planningCatalog.revision) ||
    report.detectorId !== root.expectedDetectorId ||
    report.detectorVersion !== root.expectedDetectorVersion ||
    report.normalizationPolicyVersion !== root.expectedNormalizationPolicyVersion ||
    report.normalizationPolicyVersion !== authority.normalizationPolicyVersion
  ) {
    fail("STALE_CONTEXT", "Unbound mention receipt is not the externally pinned result");
  }
  if (report.mentions.length > 0) {
    fail("UNBOUND_CODEX_MENTION", "External conservative detector found unbound mentions");
  }
  if (
    hashJson(authority) !== root.expectedMaterializationAuthorityHash ||
    !sameCanonical(authority.planningCatalog.revision, root.expectedPlanningCatalogRevision)
  ) {
    fail("STALE_CONTEXT", "Catalog/runtime authority is not the externally pinned revision");
  }
  if (
    authority.runtimeArtifactId !== authority.revisionIssuance.artifactId ||
    authority.runtimeArtifactId.length === 0
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Runtime artifact/revision issuance IDs disagree");
  }
  if (
    root.expectedHeadRevision !== null &&
    (
      root.expectedHeadRevision.artifactId !== authority.runtimeArtifactId ||
      root.expectedHeadRevision.authority !== authority.revisionIssuance.authority ||
      root.expectedHeadRevision.revision === authority.revisionIssuance.revision
    )
  ) {
    fail("CONTRACT_EDGE_MISMATCH", "Runtime issuance is not based on the exact prior head");
  }
  const registry = verifySupportRegistry(
    authority.validationSupportRegistry,
    root.expectedValidationSupportRegistryHash,
  );
  return {
    root: deepFreeze(root),
    candidate,
    authority,
    registry,
  };
}

/** Runtime-internal materializer. It is intentionally not re-exported publicly. */
function materializeChapterSpecArtifactV0(
  rootInput: unknown,
): VerifiedChapterSpecArtifactV2 {
  const { candidate, authority, registry } = verifyRuntimeRoot(rootInput);
  validateCandidateGraph(candidate);
  const openingContractRef = validateCatalogAndSupport(
    candidate,
    authority.planningCatalog,
    authority.normalizationPolicyVersion,
    registry,
  );
  const spec: ChapterSpecV2 = {
    schemaVersion: 2,
    chapterId: candidate.chapterId,
    chapterNumber: candidate.chapterNumber,
    planningCatalogSnapshotId: candidate.planningCatalogSnapshotId,
    objective: candidate.objective,
    narrativeFunctions: candidate.narrativeFunctions,
    riskFlags: candidate.riskFlags,
    beats: candidate.beats,
    codexUses: deriveEffectiveUses(candidate),
    focalization: candidate.focalization,
    length: candidate.length,
    ...(openingContractRef !== undefined ? { openingContractRef } : {}),
    expectedStateDeltas: candidate.expectedStateDeltas,
  };
  const artifactBase = {
    artifactId: authority.runtimeArtifactId,
    spec,
    planningInputSnapshot: authority.planningInputSnapshot,
    runtimeStampedAt: authority.runtimeStampedAt,
  };
  const artifact: ChapterSpecArtifactV2 = {
    artifactId: artifactBase.artifactId,
    revision: {
      authority: authority.revisionIssuance.authority,
      artifactId: authority.revisionIssuance.artifactId,
      revision: authority.revisionIssuance.revision,
      contentHash: hashJson(artifactBase),
    },
    spec: artifactBase.spec,
    planningInputSnapshot: artifactBase.planningInputSnapshot,
    runtimeStampedAt: artifactBase.runtimeStampedAt,
  };
  return deepFreeze(artifact) as VerifiedChapterSpecArtifactV2;
}

function verifyChapterSpecArtifactV2(
  artifactInput: unknown,
  rootInput: unknown,
): VerifiedChapterSpecArtifactV2 {
  const artifact = parseExact(
    artifactInput,
    ChapterSpecArtifactV2Schema,
    "chapter spec artifact",
  );
  const expected = materializeChapterSpecArtifactV0(rootInput);
  if (!sameCanonical(artifact, expected)) {
    fail(
      "CONTEXT_HASH_MISMATCH",
      "ChapterSpec artifact does not exactly match deterministic rematerialization",
    );
  }
  return deepFreeze(artifact) as VerifiedChapterSpecArtifactV2;
}

export function buildOutlineConstrainCandidateV0(
  inputCandidate: unknown,
): ChapterSpecImmutable<OutlineBeatCodexSeedResultV0> {
  const input = parseExact(
    inputCandidate,
    OutlineBeatCodexSeedInputV0Schema,
    "outline Codex seed input",
  );
  assertUnique(input.codexLinkIds, "CONTRACT_EDGE_MISMATCH", "outline beat link IDs");
  assertUnique(input.catalogEntities.map((item) => item.entityId), "INCOMPLETE_CONTEXT_CONTRACT", "catalog entity IDs");
  const uses: CodexUseV0[] = [];
  const useIds: string[] = [];
  for (const linkId of input.codexLinkIds) {
    const matches = input.links.filter((link) => link.linkId === linkId);
    if (matches.length === 0) fail("UNRESOLVED_REF", `Missing outline Codex link ${linkId}`);
    if (matches.length !== 1) fail("CONTRACT_EDGE_MISMATCH", `Ambiguous outline Codex link ${linkId}`);
    const link = matches[0]!;
    if (link.beatId !== input.beatId) {
      fail("CONTRACT_EDGE_MISMATCH", "Outline Codex link belongs to a different beat");
    }
    const entities = input.catalogEntities.filter((item) => item.entityId === link.entityId);
    if (entities.length === 0) fail("UNRESOLVED_REF", `Unknown outline Codex entity ${link.entityId}`);
    if (entities.length !== 1) fail("CONTRACT_EDGE_MISMATCH", `Ambiguous outline Codex entity ${link.entityId}`);
    if (!entities[0]!.supportedProfiles.includes("CONSTRAIN")) {
      fail("UNSUPPORTED_CANON_CONSTRAINT", "Outline entity does not support CONSTRAIN");
    }
    const useId = `outline:${linkId}`;
    useIds.push(useId);
    uses.push({
      useId,
      entityId: link.entityId,
      profile: "CONSTRAIN",
      surfaceIntent: "NONE",
      required: input.required,
    });
  }
  return deepFreeze({
    dependency: { kind: "BOUND", codexUseIds: useIds as [string, ...string[]] },
    codexUses: uses,
  });
}

export type ChapterSpecRepositoryReadV0 =
  | { readonly state: "ABSENT" }
  | { readonly state: "PRESENT"; readonly artifact: VerifiedChapterSpecArtifactV2 };

export type ChapterSpecRepositoryCasOutcomeV0 =
  | { readonly status: "APPLIED" | "IDEMPOTENT"; readonly current: VerifiedChapterSpecArtifactV2 }
  | { readonly status: "CONFLICT"; readonly current: VerifiedChapterSpecArtifactV2 };

export interface ChapterSpecArtifactRepositoryV0 {
  read(artifactId: string): ChapterSpecRepositoryReadV0;
  compareAndSwap(
    artifactId: string,
    expectedRevision: RevisionRef | undefined,
    nextArtifact: VerifiedChapterSpecArtifactV2,
  ): ChapterSpecRepositoryCasOutcomeV0;
}

interface StoredArtifactV0 {
  readonly artifact: VerifiedChapterSpecArtifactV2;
}

interface TrustedArtifactV0 {
  readonly root: ChapterSpecImmutable<ChapterSpecRuntimeVerificationRootV0>;
  readonly artifact: VerifiedChapterSpecArtifactV2;
}

function revisionIdentityKey(revision: RevisionRef): string {
  return JSON.stringify([revision.authority, revision.artifactId, revision.revision]);
}

/** Runtime-only in-memory OCC repository; persistence integration follows later. */
class InMemoryChapterSpecArtifactRepositoryV0
implements ChapterSpecArtifactRepositoryV0 {
  readonly #records = new Map<string, StoredArtifactV0>();
  readonly #trustedArtifacts = new Map<string, TrustedArtifactV0>();

  constructor(rootInputs: readonly unknown[]) {
    if (!Array.isArray(rootInputs) || !Object.isFrozen(rootInputs)) {
      fail("INCOMPLETE_CONTEXT_CONTRACT", "Repository trust-root collection must be frozen");
    }
    for (const rootInput of rootInputs) {
      const parts = verifyRuntimeRoot(rootInput);
      const artifact = materializeChapterSpecArtifactV0(parts.root);
      const key = revisionIdentityKey(artifact.revision);
      if (this.#trustedArtifacts.has(key)) {
        fail("INCOMPLETE_CONTEXT_CONTRACT", "Repository runtime issuance roots must be unique");
      }
      this.#trustedArtifacts.set(key, {
        root: parts.root,
        artifact,
      });
    }
  }

  read(artifactId: string): ChapterSpecRepositoryReadV0 {
    if (artifactId.length === 0 || artifactId !== artifactId.trim()) {
      fail("INCOMPLETE_CONTEXT_CONTRACT", "Artifact read key must be a stable ID");
    }
    const record = this.#records.get(artifactId);
    if (record === undefined) return deepFreeze({ state: "ABSENT" });
    const fresh = cloneFrozen(record.artifact, "stored ChapterSpec artifact");
    return deepFreeze({
      state: "PRESENT",
      artifact: fresh as VerifiedChapterSpecArtifactV2,
    });
  }

  compareAndSwap(
    artifactId: string,
    expectedRevision: RevisionRef | undefined,
    nextArtifact: VerifiedChapterSpecArtifactV2,
  ): ChapterSpecRepositoryCasOutcomeV0 {
    const parsedExpectedRevision =
      expectedRevision === undefined
        ? undefined
        : parseExact(expectedRevision, RevisionRefSchema, "expected repository revision");
    if (
      parsedExpectedRevision !== undefined &&
      parsedExpectedRevision.artifactId !== artifactId
    ) {
      fail("CONTRACT_EDGE_MISMATCH", "Expected revision belongs to a foreign artifact");
    }
    const parsedNext = parseExact(
      nextArtifact,
      ChapterSpecArtifactV2Schema,
      "next repository ChapterSpec artifact",
    );
    if (artifactId !== parsedNext.artifactId) {
      fail("CONTRACT_EDGE_MISMATCH", "Repository key differs from artifact ID");
    }
    const trusted = this.#trustedArtifacts.get(revisionIdentityKey(parsedNext.revision));
    if (trusted === undefined) {
      fail("CONTRACT_EDGE_MISMATCH", "Next revision has no repository-pinned runtime root");
    }
    const trustedHead = trusted.root.expectedHeadRevision;
    if ((parsedExpectedRevision === undefined) !== (trustedHead === null)) {
      fail("STALE_CONTEXT", "CAS expectation does not match the runtime-pinned head");
    }
    if (parsedExpectedRevision !== undefined && trustedHead !== null) {
      if (
        parsedExpectedRevision.artifactId !== trustedHead.artifactId ||
        parsedExpectedRevision.authority !== trustedHead.authority
      ) {
        fail("CONTRACT_EDGE_MISMATCH", "CAS expectation is a foreign revision");
      }
      if (!sameCanonical(parsedExpectedRevision, trustedHead)) {
        fail("STALE_CONTEXT", "CAS expectation does not match the runtime-pinned head");
      }
    }
    const existing = this.#records.get(artifactId);
    if (
      existing !== undefined &&
      sameRevisionIdentity(existing.artifact.revision, parsedNext.revision)
    ) {
      if (!sameCanonical(existing.artifact, parsedNext)) {
        return deepFreeze({
          status: "CONFLICT",
          current: cloneFrozen(
            existing.artifact,
            "same-revision conflicting ChapterSpec artifact",
          ) as VerifiedChapterSpecArtifactV2,
        });
      }
      const verifiedRetry = verifyChapterSpecArtifactV2(nextArtifact, trusted.root);
      return deepFreeze({
        status: "IDEMPOTENT",
        current: cloneFrozen(
          verifiedRetry,
          "idempotent ChapterSpec artifact",
        ) as VerifiedChapterSpecArtifactV2,
      });
    }
    const verified = verifyChapterSpecArtifactV2(nextArtifact, trusted.root);
    if (existing === undefined) {
      if (trustedHead !== null) {
        fail("CONTRACT_EDGE_MISMATCH", "Expected revision does not exist");
      }
      const stored = cloneFrozen(verified, "new ChapterSpec artifact") as VerifiedChapterSpecArtifactV2;
      this.#records.set(artifactId, { artifact: stored });
      return deepFreeze({
        status: "APPLIED",
        current: cloneFrozen(stored, "applied ChapterSpec artifact") as VerifiedChapterSpecArtifactV2,
      });
    }
    if (
      trustedHead === null ||
      !sameCanonical(existing.artifact.revision, trustedHead) ||
      sameRevisionIdentity(existing.artifact.revision, verified.revision)
    ) {
      return deepFreeze({
        status: "CONFLICT",
        current: cloneFrozen(existing.artifact, "conflicting ChapterSpec artifact") as VerifiedChapterSpecArtifactV2,
      });
    }
    const stored = cloneFrozen(verified, "updated ChapterSpec artifact") as VerifiedChapterSpecArtifactV2;
    this.#records.set(artifactId, { artifact: stored });
    return deepFreeze({
      status: "APPLIED",
      current: cloneFrozen(stored, "updated ChapterSpec artifact result") as VerifiedChapterSpecArtifactV2,
    });
  }
}
