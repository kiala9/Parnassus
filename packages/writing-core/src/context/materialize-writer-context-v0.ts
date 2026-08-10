import {
  CompilationKeySchema,
  FrozenCandidateSetV0Schema,
  ResolvedRouteSchema,
  RepeatableReadBasesSchema,
  RoutePlanSchema,
  RunProtocolFenceSchema,
  ArtifactCommitResultV0Schema,
  WriterContextErrorCodeSchema,
  WriterContextBuildResultV0Schema,
  type AgentBundleEnvelope,
  type AgentBundleProjectionAuditSnapshotV0,
  type AgentContextKey,
  type CompilationKey,
  type CompileContextInputV0,
  type FrozenCandidateSetV0,
  type ReadyUnboundCompileResultV0,
  type RepeatableReadBases,
  type ResolvedRoute,
  type RoutePlan,
  type RunProtocolFence,
  type Sha256,
  type RevisionRef,
  type TypedRouteSignalsV0,
  type ValidationContextEnvelopeV0,
  type ValidationPlanEnvelope,
  type CommittedArtifactReceiptV0,
  type ArtifactCommitResultV0,
  type WriterContextBuildResultV0,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";
import { Buffer } from "node:buffer";
import { types as nodeUtilTypes } from "node:util";

import {
  agentContextIdV0,
  buildAgentBundleEnvelopeV0,
  buildAgentInvocationV0,
  verifyAgentBundleEnvelopeV0,
  verifyAgentInvocationV0,
  type BuiltAgentInvocationV0,
} from "./agent-bundle-v0.js";
import {
  buildAgentBundleBlobV0,
  buildChapterExecutionContextV0,
  stableReadDependencySetHashV0,
  type AgentBundleStore,
  type ExecutionManifestReady,
  type ExecutionManifestStore,
  type Immutable,
} from "./execution-context-v0.js";
import {
  compileContextV0,
  deriveRequiredPlan,
  verifyCompileContextV0,
} from "./compile-context-v0.js";
import {
  canonicalJsonStringify,
  measureCanonicalJsonUtf8V0,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";
import type { ContentCasStoreV0 } from "./content-cas-v0.js";
import {
  buildValidationContextEnvelopeV0,
  buildDisclosureCandidateFactSetEnvelopeV0,
  buildDisclosureDeltaAttestationV0,
  buildDisclosureDeltaSetEnvelopeV0,
  buildDisclosureEvidenceSetEnvelopeV0,
  buildValidationAttestationV0,
  buildValidationPlanEnvelopeV0,
  buildValidatorResultEnvelopeV0,
  executeImmutableValidatorV0,
  evaluateScalarDraftEvidenceV0,
  extractScalarDraftClaimEvidenceV0,
  validationImmutableInputHashV0,
  verifyValidationContextEnvelopeV0,
  verifyValidationPlanEnvelopeV0,
  type DisclosureDeltaAttestationAuthorityV0,
  type ValidationAttestationAuthorityV0,
} from "./validation-v0.js";
import {
  bindArtifactCommitPersistenceOwnerV0,
  commitArtifactForRuntimeV0,
  type ArtifactCommitPublicationAuthorityV0,
  type RuntimeOwnedArtifactCommitPersistenceV0,
} from "./artifact-commit-v0.js";

const MAX_MATERIALIZER_BYTES = 32 * 1024 * 1024;
const MAX_MATERIALIZER_NODES = 200_000;
const MAX_MATERIALIZER_WIDTH = 10_000;
const MAX_MATERIALIZER_STRING_BYTES = 4 * 1024 * 1024;

export class WriterContextMaterializerV0Error extends TypeError {
  readonly code: WriterContextErrorCode;

  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "WriterContextMaterializerV0Error";
    this.code = code;
  }
}

function fail(code: WriterContextErrorCode, message: string): never {
  throw new WriterContextMaterializerV0Error(code, message);
}

function deepFreeze<T>(value: T): Immutable<T> {
  const pending: object[] = [];
  const seen = new Set<object>();
  if (value !== null && typeof value === "object") pending.push(value);
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(current))) {
      if ("value" in descriptor && descriptor.value !== null && typeof descriptor.value === "object") {
        pending.push(descriptor.value);
      }
    }
    Object.freeze(current);
  }
  return value as Immutable<T>;
}

function canonicalClone<T>(candidate: unknown, label: string): Immutable<T> {
  try {
    measureCanonicalJsonUtf8V0(candidate, {
      maxBytes: MAX_MATERIALIZER_BYTES,
      maxNodes: MAX_MATERIALIZER_NODES,
      maxWidth: MAX_MATERIALIZER_WIDTH,
      maxStringBytes: MAX_MATERIALIZER_STRING_BYTES,
    });
    return deepFreeze(JSON.parse(canonicalJsonStringify(candidate as JsonValue)) as T);
  } catch {
    return fail("CONTEXT_HASH_MISMATCH", `${label} is not bounded canonical plain data`);
  }
}

/** One descriptor-safe pass over hostile public input. All later work consumes only this clone. */
function boundedFinalizationSnapshotV0<T>(candidate: unknown): Immutable<T> {
  const holder = Object.create(null) as Record<string, unknown>;
  const pending: Array<{ readonly source: unknown; readonly target: Record<string, unknown> | unknown[]; readonly key: string }> = [
    { source: candidate, target: holder, key: "value" },
  ];
  const seen = new Set<object>();
  let nodes = 0;
  let bytes = 0;
  const addBytes = (count: number): void => {
    bytes += count;
    if (bytes > MAX_MATERIALIZER_BYTES) fail("CONTEXT_WORK_LIMIT", "Formal Writer finalization input exceeds its byte bound");
  };
  const define = (target: Record<string, unknown> | unknown[], key: string, value: unknown): void => {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      configurable: false,
      writable: false,
    });
  };
  const dangerousKeys = new Set(["__proto__", "constructor", "prototype"]);
  try {
    while (pending.length > 0) {
      const task = pending.pop()!;
      nodes += 1;
      if (nodes > MAX_MATERIALIZER_NODES) fail("CONTEXT_WORK_LIMIT", "Formal Writer finalization input exceeds its node bound");
      const value = task.source;
      if (value === null || typeof value === "boolean") {
        define(task.target, task.key, value);
        addBytes(value === null ? 4 : value ? 4 : 5);
        continue;
      }
      if (typeof value === "number") {
        if (!Number.isFinite(value)) fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization input contains a non-finite number");
        define(task.target, task.key, value);
        addBytes(Buffer.byteLength(String(value), "utf8"));
        continue;
      }
      if (typeof value === "string") {
        if (value.length > MAX_MATERIALIZER_STRING_BYTES) {
          fail("CONTEXT_WORK_LIMIT", "Formal Writer finalization string exceeds its bound");
        }
        const length = Buffer.byteLength(value, "utf8");
        if (length > MAX_MATERIALIZER_STRING_BYTES) fail("CONTEXT_WORK_LIMIT", "Formal Writer finalization string exceeds its bound");
        define(task.target, task.key, value);
        addBytes(length + 2);
        continue;
      }
      if (typeof value !== "object" || seen.has(value)) fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization input must be acyclic JSON data");
      if (nodeUtilTypes.isProxy(value)) fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization input must not contain stateful proxies");
      seen.add(value);
      const prototype = Object.getPrototypeOf(value);
      const array = Array.isArray(value);
      if ((array && prototype !== Array.prototype) || (!array && prototype !== Object.prototype && prototype !== null)) {
        fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization input must use plain data prototypes");
      }
      const keys = Reflect.ownKeys(value);
      if (keys.length > MAX_MATERIALIZER_WIDTH) fail("CONTEXT_WORK_LIMIT", "Formal Writer finalization container exceeds its width bound");
      let clone: Record<string, unknown> | unknown[];
      if (array) {
        const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
        if (lengthDescriptor === undefined || !("value" in lengthDescriptor) || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0 || keys.length !== lengthDescriptor.value + 1) {
          fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization arrays must be dense");
        }
        clone = new Array(lengthDescriptor.value) as unknown[];
      } else {
        clone = Object.create(null) as Record<string, unknown>;
      }
      define(task.target, task.key, clone);
      addBytes(2 + Math.max(0, keys.length - (array ? 1 : 0)));
      const dataKeys = keys.filter((key) => !(array && key === "length"));
      for (let index = dataKeys.length - 1; index >= 0; index -= 1) {
        const key = dataKeys[index]!;
        if (typeof key !== "string") fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization input cannot contain symbol keys");
        if (dangerousKeys.has(key)) fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization input contains a forbidden prototype key");
        if (array && key !== String(index)) fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization arrays must use canonical indices");
        if (key.length > MAX_MATERIALIZER_STRING_BYTES) {
          fail("CONTEXT_WORK_LIMIT", "Formal Writer finalization key exceeds its bound");
        }
        const keyBytes = Buffer.byteLength(key, "utf8");
        if (keyBytes > MAX_MATERIALIZER_STRING_BYTES) fail("CONTEXT_WORK_LIMIT", "Formal Writer finalization key exceeds its bound");
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization properties must be enumerable data properties");
        addBytes(keyBytes + (array ? 0 : 3));
        pending.push({ source: descriptor.value, target: clone, key });
      }
    }
  } catch (error) {
    if (error instanceof WriterContextMaterializerV0Error) throw error;
    return fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization input descriptor traversal failed");
  }
  return deepFreeze(holder.value as T);
}

function mutableTypedClone<T>(candidate: unknown, label: string): T {
  return canonicalClone<T>(candidate, label) as unknown as T;
}

function canonicalEqual(left: unknown, right: unknown): boolean {
  try {
    return canonicalJsonStringify(left as JsonValue) === canonicalJsonStringify(right as JsonValue);
  } catch {
    return false;
  }
}

export function frozenResolvedRouteTokenV0(candidate: ResolvedRoute): string {
  const canonical = canonicalJsonStringify(ResolvedRouteSchema.parse(candidate) as unknown as JsonValue);
  const token = `route-v0:${Buffer.from(canonical, "utf8").toString("base64url")}`;
  if (token.length > 256) fail("CONTEXT_WORK_LIMIT", "Frozen Writer route token exceeds the machine-token bound");
  return token;
}

export function resolvedRouteFromFrozenTokenV0(token: string): Immutable<ResolvedRoute> {
  try {
    if (!token.startsWith("route-v0:")) fail("CONTRACT_EDGE_MISMATCH", "Frozen Writer route token has the wrong version");
    const canonical = Buffer.from(token.slice("route-v0:".length), "base64url").toString("utf8");
    const parsed = ResolvedRouteSchema.parse(JSON.parse(canonical) as unknown);
    if (frozenResolvedRouteTokenV0(parsed) !== token) {
      fail("CONTRACT_EDGE_MISMATCH", "Frozen Writer route token is not canonical");
    }
    return deepFreeze(parsed);
  } catch (error) {
    if (error instanceof WriterContextMaterializerV0Error) throw error;
    return fail("CONTRACT_EDGE_MISMATCH", "Frozen Writer route token is invalid");
  }
}

export interface WriterContextValidatorDescriptorV0 {
  readonly validatorId: string;
  readonly validatorVersion: string;
}

export interface FrozenWriterContextMaterializationInputV0 {
  readonly runProtocolFence: RunProtocolFence;
  readonly planningRoutePlan: RoutePlan;
  readonly repeatableReadBases: RepeatableReadBases;
  readonly compileInput: CompileContextInputV0;
  readonly frozenCandidateSet: FrozenCandidateSetV0;
  readonly writerBundleId: string;
  readonly projectionAuditSnapshot: AgentBundleProjectionAuditSnapshotV0;
  readonly machineTokenAuthorityHash: Sha256;
  readonly promptTemplateVersion: string;
  readonly validators: readonly WriterContextValidatorDescriptorV0[];
  readonly codexEntryPin?: {
    readonly entryId: string;
    readonly version: number;
    readonly entryHash: Sha256;
  };
}

export type WriterContextMaterializationBoundaryV0 =
  | "AFTER_BUNDLE_BLOB"
  | "AFTER_VALIDATION_CONTEXT_BLOB"
  | "AFTER_VALIDATION_PLAN_BLOB"
  | "AFTER_PENDING_MANIFEST";

export interface WriterContextMaterializerDependenciesV0 {
  readonly loadFrozenInput: (input: {
    readonly runId: string;
    readonly chapterSpecId: string;
  }) => FrozenWriterContextMaterializationInputV0 | Promise<FrozenWriterContextMaterializationInputV0>;
  readonly assertPinsCurrent: (
    snapshot: Immutable<FrozenWriterContextMaterializationInputV0>,
    stage: "AFTER_LOAD" | "BEFORE_PUBLICATION" | "BEFORE_WRITER_INVOCATION",
  ) => void | Promise<void>;
  readonly commitUnderSourcePublicationFence: <T>(
    snapshot: Immutable<FrozenWriterContextMaterializationInputV0>,
    publish: () => T,
  ) => T;
  readonly derivePostPlanRoutePlan: (
    signals: Immutable<TypedRouteSignalsV0>,
    fence: Immutable<RunProtocolFence>,
  ) => RoutePlan;
  readonly bundleStore: AgentBundleStore;
  readonly validationContextStore: ContentCasStoreV0<ValidationContextEnvelopeV0>;
  readonly validationPlanStore: ContentCasStoreV0<ValidationPlanEnvelope>;
  readonly executionManifestStore: ExecutionManifestStore;
  readonly recordBlocked?: (result: Immutable<WriterContextBuildResultV0>) => void | Promise<void>;
  readonly afterBoundary?: (boundary: WriterContextMaterializationBoundaryV0) => void | Promise<void>;
}

export interface VerifiedReadyWriterContextV0 {
  readonly result: Immutable<Extract<WriterContextBuildResultV0, { status: "READY" }>>;
  readonly agentContextKey: Immutable<AgentContextKey>;
  readonly bundleEnvelope: Immutable<AgentBundleEnvelope>;
  readonly validationContext: Immutable<ValidationContextEnvelopeV0>;
  readonly validationPlan: Immutable<ValidationPlanEnvelope>;
  readonly invocation: Readonly<BuiltAgentInvocationV0>;
  readonly readyManifest: Readonly<ExecutionManifestReady>;
  readonly sourceDependency?: RevisionRef;
}

export interface WriterContextRuntimeV0 {
  materializeWriterContext(input: {
    readonly runId: string;
    readonly chapterSpecId: string;
  }): Promise<MaterializedWriterContextV0>;
  verifyReadyWriterContext(
    candidate: VerifiedReadyWriterContextV0,
  ): Promise<VerifiedReadyWriterContextV0>;
  verifyReadyForWriterInvocation(
    candidate: VerifiedReadyWriterContextV0,
  ): Promise<VerifiedReadyWriterContextV0>;
  finalizeWriterDraft(input: {
    readonly ready: VerifiedReadyWriterContextV0;
    readonly draft: string;
  }): Promise<ArtifactCommitResultV0>;
}

/** Opaque authority whose identity, rather than its public shape, binds a Writer to one materializer. */
export interface RuntimeOwnedWriterVerifierCapabilityV0 {
  readonly kind: "runtime-owned-writer-verifier-v0";
}

const runtimeOwnedWriterVerifiers = new WeakMap<
  RuntimeOwnedWriterVerifierCapabilityV0,
  (candidate: VerifiedReadyWriterContextV0) => Promise<VerifiedReadyWriterContextV0>
>();

export async function verifyRuntimeOwnedWriterContextV0(
  capability: RuntimeOwnedWriterVerifierCapabilityV0,
  candidate: VerifiedReadyWriterContextV0,
): Promise<VerifiedReadyWriterContextV0> {
  const verifier = runtimeOwnedWriterVerifiers.get(capability);
  if (verifier === undefined) {
    fail("CONTEXT_HASH_MISMATCH", "formal Writer verifier capability is not runtime-owned");
  }
  return verifier(candidate);
}

export type MaterializedWriterContextV0 =
  | { readonly status: "BLOCKED"; readonly result: Immutable<Extract<WriterContextBuildResultV0, { status: "BLOCKED" }>> }
  | ({ readonly status: "READY" } & VerifiedReadyWriterContextV0);

function evidenceHash(
  ready: ReadyUnboundCompileResultV0,
  category: string,
  emptyHash: Sha256,
): Sha256 {
  const entry = ready.evidence.entries.find((candidate) => candidate.category === category);
  if (entry === undefined) return emptyHash;
  const recomputed = stableReadDependencySetHashV0(entry.handles);
  if (recomputed !== entry.dependencySetHash) {
    fail("CONTEXT_HASH_MISMATCH", `Compiler evidence hash is invalid for ${category}`);
  }
  return recomputed;
}

function mergedEvidenceHash(
  ready: ReadyUnboundCompileResultV0,
  categories: readonly string[],
): Sha256 {
  const handles = categories.flatMap((category) => {
    const entry = ready.evidence.entries.find((candidate) => candidate.category === category);
    if (entry === undefined) return [];
    const recomputed = stableReadDependencySetHashV0(entry.handles);
    if (recomputed !== entry.dependencySetHash) {
      fail("CONTEXT_HASH_MISMATCH", `Compiler evidence hash is invalid for ${category}`);
    }
    return [...entry.handles];
  });
  return stableReadDependencySetHashV0(deepFreeze(handles));
}

function buildCompilationKey(
  snapshot: Immutable<FrozenWriterContextMaterializationInputV0>,
  ready: ReadyUnboundCompileResultV0,
): Immutable<CompilationKey> {
  const emptyHash = stableReadDependencySetHashV0(deepFreeze([]));
  const hash = (category: string) => evidenceHash(ready, category, emptyHash);
  const validationRegistryHash = hash("VALIDATION_REGISTRY");
  const profileClosureHash = hash("PROFILE_CLOSURE_REGISTRY");
  const policyVersion = snapshot.compileInput.proseProjectionAuthority.projectionPolicy.payload.policyVersion;
  if (
    snapshot.compileInput.auditorProjectionAuthority.projectionPolicy.payload.policyVersion !== policyVersion
  ) fail("CONTRACT_EDGE_MISMATCH", "Writer and Auditor projection policy versions differ");
  return canonicalClone(CompilationKeySchema.parse({
    chapterSpecRevision: snapshot.compileInput.expectedChapterSpecRevision,
    entityCatalogDependencySetHash: hash("ENTITY_CATALOG"),
    aliasCatalogDependencySetHash: hash("ALIAS_CATALOG"),
    outlineDependencySetHash: hash("OUTLINE"),
    codexFactDependencySetHash: hash("CANONICAL_ATOM"),
    storyEventDependencySetHash: hash("STORY_EVENT"),
    storyEventOrderDependencySetHash: hash("STORY_EVENT_ORDER"),
    disclosurePolicyDependencySetHash: hash("DISCLOSURE_POLICY"),
    safeHintDependencySetHash: hash("SAFE_HINT"),
    readerDisclosureDependencySetHash: hash("READER_DISCLOSURE"),
    characterKnowledgeDependencySetHash: hash("CHARACTER_KNOWLEDGE"),
    authorAccessDependencySetHash: hash("AUTHOR_ACCESS"),
    manuscriptAnchorDependencySetHash: hash("MANUSCRIPT_ANCHOR"),
    referenceTextDependencySetHash: hash("REFERENCE_TEXT"),
    openingContractDependencySetHash: hash("OPENING_CONTRACT"),
    ruleStackDependencySetHash: hash("RULE_STACK"),
    styleDependencySetHash: hash("STYLE"),
    predicateRuleRegistryDependencySetHash: validationRegistryHash,
    projectionRegistryDependencySetHash: mergedEvidenceHash(
      ready,
      ["PROJECTION_REGISTRY", "CHAPTER_FIELD_PROJECTOR"],
    ),
    claimMatcherRegistryDependencySetHash: hash("CLAIM_MATCHER_REGISTRY"),
    beatVerifierRegistryDependencySetHash: profileClosureHash,
    beatDependencyGraphDependencySetHash: profileClosureHash,
    validationCoverageDependencySetHash: validationRegistryHash,
    validatorSetVersion: snapshot.compileInput.validationSupportRegistry.payload.registryVersion,
    canonicalSerializationVersion: snapshot.compileInput.policyPins.canonicalSerializationVersion,
    compilerVersion: snapshot.compileInput.policyPins.compilerVersion,
    projectionPolicyVersion: policyVersion,
    packerVersion: snapshot.compileInput.policyPins.packerVersion,
    rendererVersion: snapshot.compileInput.policyPins.chapterFieldProjectorVersion,
    tokenizerId: `${snapshot.compileInput.policyPins.tokenizerId}@${snapshot.compileInput.policyPins.tokenizerVersion}`,
    countingPolicyVersion: ready.validation.lengthContract.countingPolicyVersion,
    frozenCandidateSetHash: sha256CanonicalJson(snapshot.frozenCandidateSet as unknown as JsonValue),
  }), "compilation key");
}

function atomRefKey(atom: { factId: string; editorialRevision: number } | { ruleId: string; editorialRevision: number }): string {
  return "factId" in atom
    ? JSON.stringify(["FACT", atom.factId, atom.editorialRevision])
    : JSON.stringify(["RULE", atom.ruleId, atom.editorialRevision]);
}

function revisionHandleKey(handle: { stableId: string; authority: string; revision: string; contentHash: string }): string {
  return JSON.stringify([handle.authority, handle.stableId, handle.revision, handle.contentHash]);
}

function validationContextPayload(
  snapshot: Immutable<FrozenWriterContextMaterializationInputV0>,
  ready: ReadyUnboundCompileResultV0,
  executionContextId: Sha256,
): JsonValue {
  const canonicalEvidence = ready.evidence.entries.find((entry) => entry.category === "CANONICAL_ATOM");
  const usedHandles = new Set((canonicalEvidence?.handles ?? []).map(revisionHandleKey));
  const canonicalAtoms = snapshot.compileInput.canonicalAtomSources
    .filter((source) => usedHandles.has(revisionHandleKey(source.sourceHandle)))
    .map((source) => source.atom.atom);
  const atomKeys = new Set(canonicalAtoms.map(atomRefKey));
  const beatIds = new Set(ready.validation.beats.map((beat) => beat.beatId));
  const requiredHintIds = new Set(ready.validation.claimValidationObligations.flatMap((item) => item.allowedHintIds));
  const safeHints = [
    ...snapshot.compileInput.proseProjectionAuthority.safeHints,
    ...snapshot.compileInput.auditorProjectionAuthority.safeHints,
  ].filter((hint, index, all) =>
    requiredHintIds.has(hint.payload.hintId) &&
    all.findIndex((candidate) => candidate.payload.hintId === hint.payload.hintId) === index
  ).map((hint) => hint.payload);
  const effectiveProseConstraints = [
    ...ready.contexts.proseContext.canonicalConstraints,
    ...ready.contexts.proseContext.allowedToState,
    ...ready.contexts.proseContext.hintOnly,
  ];
  return {
    schemaVersion: "validation-context-v0",
    executionContextId,
    beats: ready.validation.beats,
    canonicalAtoms,
    ruleEvaluationBindings: snapshot.compileInput.ruleBindings.filter(
      (binding) => atomKeys.has(JSON.stringify(["RULE", binding.ruleRef.ruleId, binding.ruleRef.revision])) && beatIds.has(binding.beatId),
    ),
    effectiveProseConstraints,
    safeHints,
    claimValidationObligations: ready.validation.claimValidationObligations.map((item) => ({
      obligationId: item.obligationId,
      ...(item.atomRef === undefined ? {} : { atomRef: item.atomRef }),
      usage: item.usage,
      surface: item.surface,
      allowedHintIds: item.allowedHintIds,
      forbiddenClaims: item.forbiddenClaims,
      claimMatcherRefs: item.claimMatcherRefs,
    })),
    beatProofValidationObligations: ready.validation.beatProofValidationObligations,
    claimMatcherRegistry: ready.validation.claimMatchers,
    surfaceEvidence: ready.validation.surfaceEvidence.map((item) => ({
      requirementId: item.requirementId,
      atomRef: item.atomRef,
      requirement: item.requirement,
    })),
    expectedStateDeltas: ready.validation.expectedStateDeltas,
    lengthContract: ready.validation.lengthContract,
    characterKnowledgeInputs: ready.validation.characterKnowledge,
    disclosurePolicies: ready.validation.disclosurePolicies,
    readerDisclosureStates: ready.validation.readerDisclosureStates,
    eventOrderSnapshotRevision: snapshot.compileInput.eventOrder.revision,
  } as JsonValue;
}

function assertWriterRoute(postPlanRoute: Immutable<RoutePlan>): string {
  const writers = postPlanRoute.decisions.filter((decision) => decision.agent === "writer");
  if (writers.length !== 1) fail("CONTRACT_EDGE_MISMATCH", "Post-plan route requires exactly one Writer decision");
  return writers[0]!.route;
}

function expectBlobWrite<T>(outcome: { status: string; current: T }, label: string): void {
  if (outcome.status !== "APPLIED" && outcome.status !== "IDEMPOTENT") {
    fail("CONTEXT_HASH_MISMATCH", `${label} content CAS conflicted`);
  }
}

function expectManifestExact(
  manifest: ExecutionManifestReady,
  expected: ExecutionManifestReady,
): void {
  if (!canonicalEqual(manifest, expected)) {
    fail("CONTRACT_EDGE_MISMATCH", "READY execution manifest conflicts with the canonical publication");
  }
}

export class WriterContextMaterializerV0 {
  readonly #dependencies: WriterContextMaterializerDependenciesV0;
  readonly #artifactCommitPersistence: RuntimeOwnedArtifactCommitPersistenceV0 | undefined;
  readonly #readyAuthorities = new Map<Sha256, Parameters<WriterContextMaterializerV0["verifyReadyArtifacts"]>[0]>();
  readonly #writerVerifierCapability: RuntimeOwnedWriterVerifierCapabilityV0;

  constructor(
    dependencies: WriterContextMaterializerDependenciesV0,
    artifactCommitPersistence?: RuntimeOwnedArtifactCommitPersistenceV0,
  ) {
    this.#dependencies = dependencies;
    this.#artifactCommitPersistence = artifactCommitPersistence;
    if (artifactCommitPersistence !== undefined) {
      bindArtifactCommitPersistenceOwnerV0(artifactCommitPersistence, this);
    }
    this.#writerVerifierCapability = Object.freeze({
      kind: "runtime-owned-writer-verifier-v0",
    });
    runtimeOwnedWriterVerifiers.set(
      this.#writerVerifierCapability,
      (candidate) => this.verifyReadyForWriterInvocation(candidate),
    );
  }

  writerVerifierCapability(): RuntimeOwnedWriterVerifierCapabilityV0 {
    return this.#writerVerifierCapability;
  }

  async materializeWriterContext(input: {
    readonly runId: string;
    readonly chapterSpecId: string;
  }): Promise<MaterializedWriterContextV0> {
    if (input.runId.trim().length === 0 || input.chapterSpecId.trim().length === 0) {
      return fail("INCOMPLETE_CONTEXT_CONTRACT", "runId and chapterSpecId must be nonblank");
    }
    let loaded: FrozenWriterContextMaterializationInputV0;
    try {
      loaded = await this.#dependencies.loadFrozenInput(input);
    } catch (error) {
      const parsedCode = WriterContextErrorCodeSchema.safeParse(
        error !== null && typeof error === "object"
          ? (error as { readonly code?: unknown }).code
          : undefined,
      );
      if (!parsedCode.success || ![
        "UNSUPPORTED_CANON_CONSTRAINT",
        "UNRESOLVED_REF",
        "STALE_CONTEXT",
        "CONTEXT_HASH_MISMATCH",
      ].includes(parsedCode.data)) throw error;
      const result = canonicalClone<Extract<WriterContextBuildResultV0, { status: "BLOCKED" }>>(WriterContextBuildResultV0Schema.parse({
        status: "BLOCKED",
        targetAgent: "WRITER",
        requirements: [],
        blockers: [{
          errorId: "materializer-preflight-0000",
          code: parsedCode.data,
          path: [],
          detailKey: "typed-canonical-atom-authority-unavailable",
        }],
        stats: {
          token: {
            hardTokenCap: 14_000, proseTargetTokens: 0, auditorTargetTokens: 0,
            requiredCoreTokens: 0, optionalCandidateTokens: 0, admittedOptionalTokens: 0,
            admittedOptionalCount: 0, totalPackedTokens: 0, droppedOptionalCount: 0,
            requiredShortRenderingCount: 0,
          },
          work: {
            nodesVisited: 0, edgesVisited: 0, maxDepthObserved: 0, maxFanOutObserved: 0,
            candidatesVisited: 0, candidateBytesVisited: 0, workUnits: 0,
          },
        },
      }), "blocked materializer preflight result");
      await this.#dependencies.recordBlocked?.(result);
      return deepFreeze({ status: "BLOCKED", result });
    }
    const snapshot = canonicalClone<FrozenWriterContextMaterializationInputV0>(loaded, "materializer frozen input");
    const fence = RunProtocolFenceSchema.parse(snapshot.runProtocolFence);
    const planningRoute = RoutePlanSchema.parse(snapshot.planningRoutePlan);
    RepeatableReadBasesSchema.parse(snapshot.repeatableReadBases);
    const repeatableBaseIdentities = [
      snapshot.repeatableReadBases.disclosureLedgerBaseRevision,
      snapshot.repeatableReadBases.characterKnowledgeBaseRevision,
      snapshot.repeatableReadBases.manuscriptSnapshotRevision,
    ].map((revision) => canonicalJsonStringify(revision as unknown as JsonValue));
    if (new Set(repeatableBaseIdentities).size !== repeatableBaseIdentities.length) {
      fail("CONTRACT_EDGE_MISMATCH", "Repeatable read bases must identify distinct authorities");
    }
    FrozenCandidateSetV0Schema.parse(snapshot.frozenCandidateSet);
    if (
      planningRoute.stage !== "PLANNING" || planningRoute.ruleSetVersion !== fence.routingPolicyVersion ||
      snapshot.compileInput.chapterSpec.artifactId !== input.chapterSpecId
    ) fail("CONTRACT_EDGE_MISMATCH", "Loaded planning/fence/ChapterSpec authority does not match the request");
    await this.#dependencies.assertPinsCurrent(snapshot, "AFTER_LOAD");

    deriveRequiredPlan(snapshot.compileInput);
    const compiled = verifyCompileContextV0(
      compileContextV0(snapshot.compileInput, snapshot.frozenCandidateSet),
      snapshot.compileInput,
      snapshot.frozenCandidateSet,
    );
    if (compiled.status === "BLOCKED") {
      const result = canonicalClone<Extract<WriterContextBuildResultV0, { status: "BLOCKED" }>>(WriterContextBuildResultV0Schema.parse({
        status: "BLOCKED",
        targetAgent: "WRITER",
        requirements: compiled.requirements,
        blockers: compiled.blockers,
        stats: compiled.stats,
      }), "blocked writer context result");
      await this.#dependencies.recordBlocked?.(result);
      return deepFreeze({ status: "BLOCKED", result });
    }
    const scalarProduction = compiled.validation.beats.length !== 0
      || compiled.requirements.length !== 0
      || snapshot.compileInput.canonicalAtomSources.length !== 0
      || snapshot.frozenCandidateSet.candidates.length !== 0
      || compiled.validation.beatProofValidationObligations.length !== 0;
    if (scalarProduction && (
      compiled.validation.beats.length !== 1
      || compiled.requirements.length !== 1
      || compiled.requirements[0]!.profile !== "CONSTRAIN"
      || !compiled.requirements[0]!.effectiveRequired
      || snapshot.compileInput.canonicalAtomSources.length !== 1
      || snapshot.frozenCandidateSet.candidates.length !== 1
      || compiled.validation.beats[0]!.proofCriteria.length !== 1
      || compiled.validation.beatProofValidationObligations.length !== 1
    )) return fail("UNSUPPORTED_CANON_CONSTRAINT", "V0 supports exactly one beat, CodexUse, scalar atom, and frozen candidate");
    const expectedValidators = scalarProduction
      ? ["length", "required-surface", "scalar-canon", "beat-proof"]
      : ["length"];
    if (
      snapshot.validators.length !== expectedValidators.length
      || snapshot.validators.some((validator, index) =>
        validator.validatorId !== expectedValidators[index] || validator.validatorVersion !== "v0")
    ) {
      const result = canonicalClone<Extract<WriterContextBuildResultV0, { status: "BLOCKED" }>>(WriterContextBuildResultV0Schema.parse({
        status: "BLOCKED",
        targetAgent: "WRITER",
        requirements: compiled.requirements,
        blockers: [{
          errorId: "materializer-validator-registry-0000",
          code: "INCOMPLETE_CONTEXT_CONTRACT",
          path: ["validators"],
          detailKey: "exact-executable-validator-set-required",
        }],
        stats: compiled.stats,
      }), "blocked Writer validator registry result");
      await this.#dependencies.recordBlocked?.(result);
      return deepFreeze({ status: "BLOCKED", result });
    }

    const compilationKey = buildCompilationKey(snapshot, compiled);
    const postPlanRoute = canonicalClone<RoutePlan>(
      RoutePlanSchema.parse(this.#dependencies.derivePostPlanRoutePlan(compiled.routeSignals, fence)),
      "post-plan route",
    );
    if (postPlanRoute.stage !== "POST_PLAN" || postPlanRoute.ruleSetVersion !== fence.routingPolicyVersion) {
      return fail("CONTRACT_EDGE_MISMATCH", "Post-plan route violates the frozen protocol fence");
    }
    const writerRoute = assertWriterRoute(postPlanRoute);
    const execution = buildChapterExecutionContextV0({
      runId: input.runId,
      chapterId: compiled.routeSignals.chapterId,
      chapterNumber: compiled.routeSignals.chapterNumber,
      compilationKey,
      protocolFence: fence,
      narrativeFunctions: compiled.routeSignals.narrativeFunctions,
      riskFlags: compiled.routeSignals.riskFlags,
      ...(compiled.routeSignals.openingContractRef === undefined ? {} : { openingContractRef: compiled.routeSignals.openingContractRef }),
      codexUseProfiles: compiled.routeSignals.codexUseProfiles,
      requiredBeatCount: compiled.routeSignals.requiredBeatCount,
      disclosureOperationCount: compiled.routeSignals.disclosureOperationCount,
      expectedStateDeltaCount: compiled.routeSignals.expectedStateDeltaCount,
      planningRoutePlan: planningRoute,
      postPlanRoutePlan: postPlanRoute,
    });
    const executionContextId = execution.chapterExecutionContext.executionContextId;
    const agentContextKey = canonicalClone<AgentContextKey>({ targetAgent: "WRITER", executionContextId }, "Writer AgentContextKey");
    const bundleEnvelope = buildAgentBundleEnvelopeV0(
      snapshot.writerBundleId,
      agentContextKey,
      { targetAgent: "WRITER", payload: compiled.contexts.proseContext },
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      { targetAgent: "WRITER" },
      snapshot.machineTokenAuthorityHash,
    );
    const bundleBlob = buildAgentBundleBlobV0(
      bundleEnvelope,
      agentContextKey,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      { targetAgent: "WRITER" },
      snapshot.machineTokenAuthorityHash,
    );
    const validationContext = buildValidationContextEnvelopeV0(
      validationContextPayload(snapshot, compiled, executionContextId),
      snapshot.compileInput.validationSupportRegistry,
      snapshot.compileInput.expectedValidationSupportRegistryHash,
      snapshot.compileInput.eventOrder,
      snapshot.compileInput.eventOrder.revision,
    );
    const validationPlan = buildValidationPlanEnvelopeV0({
      validatorSetVersion: snapshot.compileInput.validationSupportRegistry.payload.registryVersion,
      validationSubjectHash: validationContext.validationSubjectHash,
      beatProofValidationObligations: compiled.validation.beatProofValidationObligations,
      requiredValidators: snapshot.validators.map((validator) => ({
        validatorId: validator.validatorId,
        validatorVersion: validator.validatorVersion,
        policyVersion: fence.validationPolicyVersion,
        immutableInputHash: validationImmutableInputHashV0(validator, validationContext.payload),
      })),
    }, validationContext as unknown as ValidationContextEnvelopeV0);

    expectBlobWrite(this.#dependencies.bundleStore.compareAndSetAbsent(bundleBlob), "Writer bundle");
    await this.#dependencies.afterBoundary?.("AFTER_BUNDLE_BLOB");
    expectBlobWrite(this.#dependencies.validationContextStore.compareAndSetAbsent(validationContext), "Validation context");
    await this.#dependencies.afterBoundary?.("AFTER_VALIDATION_CONTEXT_BLOB");
    expectBlobWrite(this.#dependencies.validationPlanStore.compareAndSetAbsent(validationPlan), "Validation plan");
    await this.#dependencies.afterBoundary?.("AFTER_VALIDATION_PLAN_BLOB");

    await this.#dependencies.assertPinsCurrent(snapshot, "BEFORE_PUBLICATION");
    const prePublicationInvocation = buildAgentInvocationV0(
      bundleEnvelope,
      agentContextKey,
      snapshot.promptTemplateVersion,
      writerRoute,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      { targetAgent: "WRITER" },
      snapshot.machineTokenAuthorityHash,
    );
    const expectedReady: ExecutionManifestReady = {
      state: "READY",
      executionContextId,
      writerAgentContextId: agentContextIdV0(agentContextKey),
      writerInvocationIssuanceHash: prePublicationInvocation.authorityHash,
      machineTokenAuthorityHash: snapshot.machineTokenAuthorityHash,
      bundleHash: bundleEnvelope.bundleHash,
      validationPlanHash: validationPlan.validationPlanHash,
    };
    let manifest = this.#dependencies.executionManifestStore.read(executionContextId);
    if (manifest.state === "ABSENT") {
      const pending = this.#dependencies.executionManifestStore.compareAndSet({
        executionContextId,
        expected: "ABSENT",
        next: "PENDING",
      });
      if (pending.status === "CONFLICT") {
        manifest = pending.current;
      } else {
        manifest = pending.current;
        await this.#dependencies.afterBoundary?.("AFTER_PENDING_MANIFEST");
      }
    }
    if (manifest.state === "PENDING") {
      const ready = this.#dependencies.executionManifestStore.compareAndSet({
        executionContextId,
        expected: "PENDING",
        next: {
          writerAgentContextId: expectedReady.writerAgentContextId,
          writerInvocationIssuanceHash: expectedReady.writerInvocationIssuanceHash,
          machineTokenAuthorityHash: expectedReady.machineTokenAuthorityHash,
          bundleHash: expectedReady.bundleHash,
          validationPlanHash: expectedReady.validationPlanHash,
        },
      });
      if (ready.status === "CONFLICT") {
        if (ready.current.state !== "READY") {
          return fail("CONTRACT_EDGE_MISMATCH", "Execution publication lost the PENDING CAS");
        }
        manifest = ready.current;
      } else manifest = ready.current;
    }
    if (manifest.state !== "READY") {
      return fail("CONTEXT_HASH_MISMATCH", "Execution manifest did not reach READY");
    }
    expectManifestExact(manifest, expectedReady);

    const readyAuthority = {
      snapshot,
      compilationKey,
      execution,
      compiled,
      bundleEnvelope,
      agentContextKey,
      validationContext,
      validationPlan,
      writerRoute,
      expectedReady,
    };
    this.#readyAuthorities.set(executionContextId, readyAuthority);
    let verified: VerifiedReadyWriterContextV0;
    try {
      verified = await this.verifyReadyArtifacts(readyAuthority);
    } catch (error) {
      this.#readyAuthorities.delete(executionContextId);
      throw error;
    }
    return Object.freeze({ status: "READY", ...verified });
  }

  async verifyReadyWriterContext(
    candidate: VerifiedReadyWriterContextV0,
  ): Promise<VerifiedReadyWriterContextV0> {
    const executionContextId = candidate.result.executionContextId;
    let authority = this.#readyAuthorities.get(executionContextId);
    if (authority === undefined) {
      const reconstructed = await this.materializeWriterContext({
        runId: candidate.result.executionRootKey.runId,
        chapterSpecId: candidate.result.compilationKey.chapterSpecRevision.artifactId,
      });
      if (reconstructed.status !== "READY" || reconstructed.result.executionContextId !== executionContextId) {
        return fail("CONTRACT_EDGE_MISMATCH", "READY Writer context cannot be reconstructed from durable authority");
      }
      authority = this.#readyAuthorities.get(executionContextId);
      if (authority === undefined) {
        return fail("CONTRACT_EDGE_MISMATCH", "Reconstructed READY Writer authority is unavailable");
      }
    }
    const verified = await this.verifyReadyArtifacts(authority);
    const candidateRecord = candidate as unknown as Record<string, unknown>;
    const keys = Object.keys(candidateRecord).sort().join("|");
    const expectedKeys = `agentContextKey|bundleEnvelope|invocation|readyManifest|result${authority.snapshot.codexEntryPin === undefined ? "" : "|sourceDependency"}|validationContext|validationPlan`;
    const issuedKeys = `${expectedKeys}|status`.split("|").sort().join("|");
    if (keys !== expectedKeys && keys !== issuedKeys) {
      return fail("CONTEXT_HASH_MISMATCH", "READY Writer context candidate has an invalid exact shape");
    }
    const { status, ...candidateIssuance } = candidateRecord;
    if ((status !== undefined && status !== "READY") || !canonicalEqual(candidateIssuance, verified)) {
      return fail("CONTEXT_HASH_MISMATCH", "READY Writer context candidate differs from the reverified issuance");
    }
    return verified;
  }

  async verifyReadyForWriterInvocation(
    candidate: VerifiedReadyWriterContextV0,
  ): Promise<VerifiedReadyWriterContextV0> {
    const verified = await this.verifyReadyWriterContext(candidate);
    const authority = this.#readyAuthorities.get(verified.result.executionContextId);
    if (authority === undefined) fail("CONTEXT_HASH_MISMATCH", "formal Writer source authority is unavailable");
    await this.#dependencies.assertPinsCurrent(authority.snapshot, "BEFORE_WRITER_INVOCATION");
    return verified;
  }

  async finalizeWriterDraft(input: unknown): Promise<ArtifactCommitResultV0> {
    let fallbackArtifactId = "writer-artifact:blocked-v0";
    try {
      const cloned = boundedFinalizationSnapshotV0<{
        readonly ready: VerifiedReadyWriterContextV0;
        readonly draft: string;
      }>(input) as unknown as {
        readonly ready: VerifiedReadyWriterContextV0;
        readonly draft: string;
      };
      if (Object.keys(cloned).sort().join("|") !== "draft|ready") {
        return fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Writer finalization input requires exact own ready/draft data");
      }
      if (typeof cloned.draft !== "string") {
        return fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Writer draft must be an exact string");
      }
      const executionContextId = cloned.ready?.result?.executionContextId;
      const producerContextHash = cloned.ready?.invocation?.authorityHash;
      if (typeof executionContextId !== "string" || typeof producerContextHash !== "string") {
        return fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Writer finalization input lacks exact READY identity");
      }
      fallbackArtifactId = `writer-artifact:${sha256CanonicalJson({
        executionContextId,
        draftContentHash: sha256Utf8(cloned.draft),
        producerContextHash,
      })}`;
      return await this.#finalizeWriterDraftOrThrow(cloned);
    } catch (error) {
      let code: WriterContextErrorCode = "CONTEXT_HASH_MISMATCH";
      try {
        if (error !== null && typeof error === "object") {
          const descriptor = Object.getOwnPropertyDescriptor(error, "code");
          if (descriptor !== undefined && "value" in descriptor) {
            const parsedCode = WriterContextErrorCodeSchema.safeParse(descriptor.value);
            if (parsedCode.success) code = parsedCode.data;
          }
          const message = error instanceof Error ? error.message : "";
          if (/limit exceeded|work limit|too large|overflow/i.test(message)) code = "CONTEXT_WORK_LIMIT";
        }
      } catch {
        code = "CONTEXT_HASH_MISMATCH";
      }
      const parsed = ArtifactCommitResultV0Schema.safeParse({
        status: "BLOCKED",
        artifactId: fallbackArtifactId,
        code,
      });
      if (!parsed.success) {
        return deepFreeze({
          status: "BLOCKED",
          artifactId: "writer-artifact:blocked-v0",
          code: "CONTEXT_HASH_MISMATCH",
        });
      }
      return deepFreeze(parsed.data);
    }
  }

  async #finalizeWriterDraftOrThrow(input: {
    readonly ready: VerifiedReadyWriterContextV0;
    readonly draft: string;
  }): Promise<CommittedArtifactReceiptV0> {
    if (this.#artifactCommitPersistence === undefined) {
      return fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Writer finalization store is unavailable");
    }
    const ready = await this.verifyReadyWriterContext(input.ready);
    const authority = this.#readyAuthorities.get(ready.result.executionContextId);
    if (authority === undefined) return fail("CONTEXT_HASH_MISMATCH", "Formal Writer finalization authority is unavailable");
    if (ready.validationContext.payload.canonicalAtoms.length > 1) {
      return fail("UNSUPPORTED_CANON_CONSTRAINT", "V0 production finalization supports at most one canonical scalar atom");
    }
    const draftHash = sha256Utf8(input.draft);
    const artifactId = `writer-artifact:${sha256CanonicalJson({
      executionContextId: ready.result.executionContextId,
      draftContentHash: draftHash,
      producerContextHash: ready.invocation.authorityHash,
    })}`;
    const boundDraftIdentity = {
      artifactId,
      draftContentHash: draftHash,
      executionContextId: ready.result.executionContextId,
      sourceBundleHash: ready.bundleEnvelope.bundleHash,
      sourceAgentContextId: ready.bundleEnvelope.agentContextId,
      producerContextHash: ready.invocation.authorityHash,
    };
    const scalarEvidence = ready.validationContext.payload.canonicalAtoms.length === 1
      ? evaluateScalarDraftEvidenceV0(ready.validationContext.payload, input.draft)
      : undefined;
    const results = ready.validationPlan.payload.requiredValidators.map((validator) => {
      const execution = executeImmutableValidatorV0(validator, ready.validationContext.payload, input.draft, scalarEvidence);
      return buildValidatorResultEnvelopeV0({
        validatorId: validator.validatorId,
        validatorVersion: validator.validatorVersion,
        policyVersion: validator.policyVersion,
        immutableInputHash: validator.immutableInputHash,
        valid: execution.valid,
        blockingViolations: execution.blockingViolations,
      });
    });
    const blockingCodes = results.flatMap((result) => result.payload.blockingViolations.map((violation) => violation.code));
    const firstBlockingCode = blockingCodes.includes("CANON_CONFLICT") ? "CANON_CONFLICT" : blockingCodes[0];
    if (firstBlockingCode !== undefined) {
      const parsedCode = WriterContextErrorCodeSchema.safeParse(firstBlockingCode);
      return fail(parsedCode.success ? parsedCode.data : "INCOMPLETE_CONTEXT_CONTRACT", "Formal Writer validation blocked atomic publication");
    }
    const completions = ready.validationPlan.payload.requiredValidators.map((validator) => {
      const result = results.find((candidate) => candidate.payload.validatorId === validator.validatorId)!;
      return {
        ...validator,
        validationPlanHash: ready.validationPlan.validationPlanHash,
        artifactId,
        draftContentHash: draftHash,
        bundleHash: ready.bundleEnvelope.bundleHash,
        agentContextId: ready.bundleEnvelope.agentContextId,
        producerContextHash: ready.invocation.authorityHash,
        resultPayloadHash: result.resultPayloadHash,
      };
    });
    const validationAuthority = mutableTypedClone<ValidationAttestationAuthorityV0>({
      validationContext: ready.validationContext,
      supportRegistry: authority.snapshot.compileInput.validationSupportRegistry,
      expectedSupportRegistryHash: authority.snapshot.compileInput.expectedValidationSupportRegistryHash,
      eventOrderAuthority: authority.snapshot.compileInput.eventOrder,
      expectedEventOrderRevision: authority.snapshot.compileInput.eventOrder.revision,
      validationPlan: ready.validationPlan,
      boundDraftIdentity,
      completions,
      results,
      expectedValidationPolicyVersion: authority.snapshot.runProtocolFence.validationPolicyVersion,
    }, "Writer validation authority");
    const validationAttestationId = `validation-attestation:${sha256CanonicalJson({ artifactId, draftHash, validationPlanHash: ready.validationPlan.validationPlanHash })}`;
    const validationAttestation = buildValidationAttestationV0(validationAttestationId, validationAuthority);
    const disclosureCandidates = ready.validationContext.payload.disclosurePolicies.map((policy) => {
      const readerState = authority.snapshot.compileInput.readerDisclosureStates.find(
        (candidate) => candidate.payload.factId === policy.factId,
      );
      if (readerState === undefined) {
        return fail("DISCLOSURE_COVERAGE_UNAVAILABLE", "Frozen scalar disclosure policy lacks its exact pinned reader state");
      }
      return { factId: policy.factId, readerState };
    });
    const disclosureManuscriptRevision = disclosureCandidates[0]?.readerState.payload.manuscriptSnapshotRevision
      ?? authority.snapshot.repeatableReadBases.manuscriptSnapshotRevision;
    if (disclosureCandidates.some((candidate) =>
      !canonicalEqual(candidate.readerState.payload.manuscriptSnapshotRevision, disclosureManuscriptRevision))) {
      return fail("DELTA_ATTESTATION_STALE", "Scalar disclosure candidates do not share one retained manuscript base");
    }
    const candidateSet = buildDisclosureCandidateFactSetEnvelopeV0({
      manuscriptSnapshotRevision: disclosureManuscriptRevision,
      candidates: disclosureCandidates,
    });
    const claimEvidence = disclosureCandidates.length === 0
      ? undefined
      : extractScalarDraftClaimEvidenceV0(ready.validationContext.payload, input.draft, scalarEvidence);
    const evidenceSpanRefs = claimEvidence === undefined ? [] : [{
      authority: "writer-draft-scalar-claim-v0",
      artifactId: `${artifactId}:scalar-claim`,
      revision: `cu:${claimEvidence.startCodeUnit}-${claimEvidence.endCodeUnit}:b:${claimEvidence.startUtf8Byte}-${claimEvidence.endUtf8Byte}`,
      contentHash: sha256CanonicalJson({ draftContentHash: draftHash, ...claimEvidence } as unknown as JsonValue),
    }];
    const evidenceSet = buildDisclosureEvidenceSetEnvelopeV0({ artifactId, draftContentHash: draftHash, evidenceSpanRefs });
    const deltas = disclosureCandidates.flatMap((candidate) =>
      candidate.readerState.payload.state === "EXPLICIT" ? [] : [{
        factId: candidate.factId,
        mode: "EXPLICIT" as const,
        evidenceSpanRefs,
        baseReaderStateRevision: candidate.readerState.readerStateRevision,
        nextState: "EXPLICIT" as const,
      }]);
    const deltaSet = buildDisclosureDeltaSetEnvelopeV0({
      artifactId,
      draftContentHash: draftHash,
      manuscriptSnapshotRevision: disclosureManuscriptRevision,
      deltas,
      candidateFactSetHash: candidateSet.candidateFactSetHash,
      evidenceSetHash: evidenceSet.evidenceSetHash,
      extractionPolicyVersion: disclosureCandidates.length === 0
        ? "empty-disclosure-extractor-v0"
        : "scalar-claim-disclosure-extractor-v0",
    }, candidateSet, evidenceSet, candidateSet.candidateFactSetHash, evidenceSet.evidenceSetHash);
    const disclosureAuthority = mutableTypedClone<DisclosureDeltaAttestationAuthorityV0>({
      validationAttestation,
      validationAuthority,
      deltaSet,
      candidateSet,
      evidenceSet,
      expectedCandidateFactSetHash: candidateSet.candidateFactSetHash,
      expectedEvidenceSetHash: evidenceSet.evidenceSetHash,
      executionContextId: ready.result.executionContextId,
      expectedExtractorVersion: disclosureCandidates.length === 0
        ? "empty-disclosure-extractor-v0"
        : "scalar-claim-disclosure-extractor-v0",
      expectedDisclosureReducerVersion: "disclosure-reducer-v0",
    }, "Writer disclosure authority");
    const disclosureDeltaAttestation = buildDisclosureDeltaAttestationV0(disclosureAuthority);
    const sourceDependency = authority.snapshot.codexEntryPin === undefined ? null : {
      authority: "codex-store-entry-v0" as const,
      artifactId: authority.snapshot.codexEntryPin.entryId,
      revision: `v${authority.snapshot.codexEntryPin.version}`,
      contentHash: authority.snapshot.codexEntryPin.entryHash,
    };
    const retainedReadyAuthority = Object.freeze({
      schemaVersion: "artifact-publication-authority-v2" as const,
      executionContextId: ready.result.executionContextId,
      compilationKey: ready.result.compilationKey,
      compilationKeyHash: ready.result.compilationKeyHash,
      manuscriptSnapshotRevision: disclosureManuscriptRevision,
      sourceDependency,
      invocationAuthorityHash: ready.invocation.authorityHash,
      validationContextHash: ready.validationContext.validationSubjectHash,
      validationPlanHash: ready.validationPlan.validationPlanHash,
      writerAgentContextId: ready.readyManifest.writerAgentContextId,
      machineTokenAuthorityHash: ready.readyManifest.machineTokenAuthorityHash,
      bundleHash: ready.readyManifest.bundleHash,
    });
    const publicationAuthority: ArtifactCommitPublicationAuthorityV0 = Object.freeze({
      executionContextId: ready.result.executionContextId,
      invocationAuthorityHash: ready.invocation.authorityHash,
      writerInvocationHash: ready.invocation.invocationHash,
      draftContentHash: draftHash,
      ...(ready.sourceDependency === undefined ? {} : { sourceDependency: ready.sourceDependency }),
      chapterSpecRevision: authority.snapshot.compileInput.expectedChapterSpecRevision,
      manuscriptSnapshotRevision: disclosureManuscriptRevision,
      retainedReadyAuthority,
    });
    // The validators above are deliberately pure over the frozen context/plan.
    // Current-source freshness is fenced separately at the narrow last boundary
    // supported by CodexStore, immediately before artifact PENDING/COMMITTED CAS.
    return this.#dependencies.commitUnderSourcePublicationFence(authority.snapshot, () =>
      commitArtifactForRuntimeV0(
        this.#artifactCommitPersistence!,
        this,
        publicationAuthority,
        {
      artifactId,
      chapterSpecArtifactId: authority.snapshot.compileInput.chapterSpec.artifactId,
      chapterSpecRevision: authority.snapshot.compileInput.expectedChapterSpecRevision,
      manuscriptSnapshotRevision: disclosureManuscriptRevision,
      chapterNumber: authority.compiled.routeSignals.chapterNumber,
      ...(sourceDependency === null ? {} : { sourceDependency }),
      draft: input.draft,
      boundDraftIdentity,
      writerInvocation: {
        invocationHash: ready.invocation.invocationHash,
        authorityHash: ready.invocation.authorityHash,
        bundleHash: ready.invocation.bundleHash,
        agentContextId: ready.invocation.agentContextId,
        executionContextId: ready.invocation.executionContextId,
        targetAgent: "WRITER",
        frozenToolCount: 0,
      },
      validationContextHash: ready.validationContext.validationSubjectHash,
      validationPlanHash: ready.validationPlan.validationPlanHash,
      validationAttestation,
      validationAuthority,
      disclosureDeltaAttestation,
      disclosureAuthority,
      expectedCommitPolicyVersion: "artifact-commit-policy-v0",
      publicationAuthority: retainedReadyAuthority,
        },
      ),
    );
  }

  private async verifyReadyArtifacts(input: {
    readonly snapshot: Immutable<FrozenWriterContextMaterializationInputV0>;
    readonly compilationKey: Immutable<CompilationKey>;
    readonly execution: ReturnType<typeof buildChapterExecutionContextV0>;
    readonly compiled: ReadyUnboundCompileResultV0;
    readonly bundleEnvelope: Readonly<AgentBundleEnvelope>;
    readonly agentContextKey: Immutable<AgentContextKey>;
    readonly validationContext: Immutable<ValidationContextEnvelopeV0>;
    readonly validationPlan: Immutable<ValidationPlanEnvelope>;
    readonly writerRoute: string;
    readonly expectedReady: ExecutionManifestReady;
  }): Promise<VerifiedReadyWriterContextV0> {
    const manifest = this.#dependencies.executionManifestStore.read(input.expectedReady.executionContextId);
    if (manifest.state !== "READY") fail("CONTEXT_HASH_MISMATCH", "Writer invocation requires a reread READY manifest");
    expectManifestExact(manifest, input.expectedReady);
    const bundleRead = this.#dependencies.bundleStore.read(manifest.bundleHash);
    if (bundleRead.state !== "PRESENT") fail("CONTEXT_HASH_MISMATCH", "READY Writer bundle blob is missing");
    if (!canonicalEqual(bundleRead.blob.payload, input.bundleEnvelope.payload)) {
      fail("CONTEXT_HASH_MISMATCH", "READY Writer bundle blob differs from its verified envelope");
    }
    const contextRead = this.#dependencies.validationContextStore.read(input.validationContext.validationSubjectHash);
    if (contextRead.state !== "PRESENT") fail("CONTEXT_HASH_MISMATCH", "READY validation-context blob is missing");
    const planRead = this.#dependencies.validationPlanStore.read(manifest.validationPlanHash);
    if (planRead.state !== "PRESENT") fail("CONTEXT_HASH_MISMATCH", "READY validation-plan blob is missing");
    const verifiedContext = verifyValidationContextEnvelopeV0(
      contextRead.value,
      input.snapshot.compileInput.validationSupportRegistry,
      input.snapshot.compileInput.expectedValidationSupportRegistryHash,
      input.snapshot.compileInput.eventOrder,
      input.snapshot.compileInput.eventOrder.revision,
    );
    const verifiedPlan = verifyValidationPlanEnvelopeV0(planRead.value, verifiedContext);
    if (
      verifiedPlan.validationPlanHash !== manifest.validationPlanHash ||
      verifiedPlan.payload.validationSubjectHash !== verifiedContext.validationSubjectHash
    ) fail("CONTRACT_EDGE_MISMATCH", "READY validation plan does not identify the exact validation-context blob");
    const envelope = verifyAgentBundleEnvelopeV0(
      input.bundleEnvelope,
      input.agentContextKey,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(input.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      { targetAgent: "WRITER" },
      manifest.machineTokenAuthorityHash,
    );
    const invocation = buildAgentInvocationV0(
      envelope,
      input.agentContextKey,
      input.snapshot.promptTemplateVersion,
      input.writerRoute,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(input.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      { targetAgent: "WRITER" },
      manifest.machineTokenAuthorityHash,
    );
    verifyAgentInvocationV0(
      invocation,
      envelope,
      input.agentContextKey,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(input.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      { targetAgent: "WRITER" },
      manifest.writerInvocationIssuanceHash,
      manifest.machineTokenAuthorityHash,
    );
    if (invocation.payload.payload.frozenToolCatalog.length !== 0) {
      fail("CONTRACT_EDGE_MISMATCH", "Formal Writer invocation tool catalog must be empty");
    }
    const result = canonicalClone(WriterContextBuildResultV0Schema.parse({
      status: "READY",
      targetAgent: "WRITER",
      executionContextId: input.execution.chapterExecutionContext.executionContextId,
      agentContextId: envelope.agentContextId,
      executionRootKey: input.execution.executionRootKey,
      compilationKey: input.compilationKey,
      compilationKeyHash: input.execution.compilationKeyHash,
      repeatableReadBases: input.snapshot.repeatableReadBases,
      requirements: input.compiled.requirements,
      blockers: [],
      stats: input.compiled.stats,
      coreHash: input.compiled.requiredCoreHash,
      bundleId: envelope.bundleId,
      bundleHash: envelope.bundleHash,
      validationSubjectHash: verifiedContext.validationSubjectHash,
      validationPlanHash: verifiedPlan.validationPlanHash,
    }), "READY writer context result") as Immutable<Extract<WriterContextBuildResultV0, { status: "READY" }>>;
    return Object.freeze({
      result,
      agentContextKey: input.agentContextKey,
      bundleEnvelope: envelope,
      validationContext: verifiedContext,
      validationPlan: verifiedPlan,
      invocation,
      readyManifest: Object.freeze({ ...manifest }),
      ...(input.snapshot.codexEntryPin === undefined ? {} : { sourceDependency: {
        authority: "codex-store-entry-v0",
        artifactId: input.snapshot.codexEntryPin.entryId,
        revision: `v${input.snapshot.codexEntryPin.version}`,
        contentHash: input.snapshot.codexEntryPin.entryHash,
      } }),
    });
  }
}
