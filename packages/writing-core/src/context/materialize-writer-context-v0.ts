import {
  CompilationKeySchema,
  FrozenCandidateSetV0Schema,
  ResolvedRouteSchema,
  RepeatableReadBasesSchema,
  RoutePlanSchema,
  RunProtocolFenceSchema,
  ArtifactCommitResultV0Schema,
  FormalAuditProviderDecisionV0Schema,
  FormalAuditIssueSetEnvelopeV1Schema,
  ReviserTaskResolutionAttestationV0Schema,
  ReviserTaskSetEnvelopeSchema,
  WriterContextErrorCodeSchema,
  WriterContextBuildResultV0Schema,
  type AgentBundleEnvelope,
  type AgentBundleProjectionAuditSnapshotV0,
  type AgentContextKey,
  type BoundDraftInput,
  type CompilationKey,
  type CompileContextInputV0,
  type FrozenCandidateSetV0,
  type ReadyUnboundCompileResultV0,
  type UnboundCompileResultV0,
  type RepeatableReadBases,
  type ResolvedRoute,
  type RoutePlan,
  type RunProtocolFence,
  type Sha256,
  type FormalAuditIssueSetEnvelopeV1,
  type FormalChainRootV0,
  type FormalChainRootPointerV0,
  type FormalChainStageRecordV0,
  type ReviserTaskSetEnvelope,
  type ReviserTaskResolutionAttestationV0,
  type RevisionRef,
  type TypedRouteSignalsV0,
  type ValidationContextEnvelopeV0,
  type ValidationPlanEnvelope,
  type ValidatorResultEnvelopeV0,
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
  buildBoundDraftInputV0,
  buildFormalAuditIssueSetEnvelopeV1,
  verifyAgentBundleEnvelopeV0,
  verifyAgentInvocationV0,
  verifyBoundDraftInputV0,
  verifyReviserTaskSetEnvelopeV0,
  type BuiltAgentInvocationV0,
  type AuditorBundleAuthorityV0,
  type DraftProducerBindingV0,
  type FormalAuditIssueSetAuthorityV1,
  type ReviserBundleAuthorityV0,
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
import { ContentCasStoreBoundaryV0, type ContentCasStoreV0 } from "./content-cas-v0.js";
import {
  buildFormalChainStageRecordV0,
  buildFormalChainRootPointerV0,
  formalChainRootLookupHashV0,
  formalChainStageSlotHashV0,
  projectFormalReviserTaskSetV0,
  buildReviserTaskResolutionAttestationV0,
  verifyReviserTaskResolutionAttestationV0,
  verifyFormalChainRootPointerV0,
  verifyFormalChainStageRecordV0,
} from "./formal-draft-chain-v0.js";
import {
  FORMAL_BOUND_DRAFT_DERIVATION_ID_V0,
  FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0,
  FORMAL_AUDIT_DETAIL_DERIVATION_ID_V0,
  FORMAL_AUDIT_EVIDENCE_SPAN_ID_V0,
} from "./minimal-writer-context-input-v0.js";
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
  commitArtifactForRuntimeV3,
  probeCommittedArtifactForRuntimeV3,
  recoverCommittedArtifactForRuntimeV2,
  recoverCommittedArtifactForRuntimeV3,
  type ArtifactCommitPublicationAuthorityV0,
  type ArtifactCommitPublicationAuthorityV3,
  type RuntimeOwnedArtifactCommitPersistenceV0,
} from "./artifact-commit-v0.js";
import { consumePipelineWriterContextConstructionAuthorityV0 } from "../pipeline/pipeline.js";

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
  readonly auditorBundleId: string;
  readonly reviserBundleId: string;
  readonly projectionAuditSnapshot: AgentBundleProjectionAuditSnapshotV0;
  readonly machineTokenAuthorityHash: Sha256;
  readonly promptTemplateVersion: string;
  readonly auditorPromptTemplateVersion: string;
  readonly reviserPromptTemplateVersion: string;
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
    stage:
      | "AFTER_LOAD"
      | "BEFORE_PUBLICATION"
      | "BEFORE_WRITER_INVOCATION"
      | "BEFORE_AUDITOR_INVOCATION"
      | "BEFORE_REVISER_INVOCATION",
  ) => void | Promise<void>;
  readonly runUnderCurrentInvocationPinFence?: <T>(
    snapshot: Immutable<FrozenWriterContextMaterializationInputV0>,
    stage: "BEFORE_WRITER_INVOCATION" | "BEFORE_AUDITOR_INVOCATION" | "BEFORE_REVISER_INVOCATION",
    invoke: () => T,
  ) => T;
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
  readonly formalChainRootStore: ContentCasStoreV0<FormalChainRootPointerV0>;
  readonly formalChainStageStore: ContentCasStoreV0<FormalChainStageRecordV0>;
  readonly formalChainAuthorityStore: ContentCasStoreV0<JsonValue>;
  readonly formalAuditIssueStore: ContentCasStoreV0<FormalAuditIssueSetEnvelopeV1>;
  readonly formalReviserTaskStore: ContentCasStoreV0<ReviserTaskSetEnvelope>;
  readonly recordBlocked?: (result: Immutable<WriterContextBuildResultV0>) => void | Promise<void>;
  readonly afterBoundary?: (boundary: WriterContextMaterializationBoundaryV0) => void | Promise<void>;
}

type FormalChainStoresV0 = Required<Pick<
  WriterContextMaterializerDependenciesV0,
  | "formalChainRootStore"
  | "formalChainStageStore"
  | "formalChainAuthorityStore"
  | "formalAuditIssueStore"
  | "formalReviserTaskStore"
>>;

type ResolvedWriterContextMaterializerDependenciesV0 = Omit<
  WriterContextMaterializerDependenciesV0,
  keyof FormalChainStoresV0
> & FormalChainStoresV0;

interface PipelineOwnedFormalContentBackendV0 {
  read(key: Sha256): unknown;
  compareAndSetAbsent(key: Sha256, value: unknown): unknown;
  listKeys(cursor: string | undefined, limit: number): unknown;
}

interface PipelineOwnedFormalPersistenceV0 {
  readonly root: PipelineOwnedFormalContentBackendV0;
  readonly stage: PipelineOwnedFormalContentBackendV0;
  readonly authority: PipelineOwnedFormalContentBackendV0;
  readonly issue: PipelineOwnedFormalContentBackendV0;
  readonly task: PipelineOwnedFormalContentBackendV0;
  readonly release: () => void;
  readonly assertLegacyCommittedReviserV0: (input: {
    readonly root: FormalChainRootV0;
    readonly resultStage: FormalChainStageRecordV0;
    readonly committedStage: FormalChainStageRecordV0;
  }) => void;
  readonly assertLegacyPendingReviserV0?: (input: {
    readonly root: FormalChainRootV0;
    readonly resultStage: FormalChainStageRecordV0;
  }) => void;
  readonly resolveLegacyPendingReviserV0ArtifactState?: (state: "ABSENT" | "COMMITTED") => void;
}

function requirePipelineOwnedFormalPersistenceV0(candidate: unknown): PipelineOwnedFormalPersistenceV0 {
  if (candidate === null || typeof candidate !== "object" || !Object.isFrozen(candidate)) {
    throw new Error("CONTRACT_EDGE_MISMATCH: formal persistence is not one exact Pipeline issuance");
  }
  const keys = Object.keys(candidate).sort();
  const expected = ["authority", "issue", "release", "root", "stage", "task"];
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    throw new Error("CONTRACT_EDGE_MISMATCH: formal persistence issuance shape is invalid");
  }
  const value = candidate as Readonly<Record<string, unknown>>;
  for (const key of ["root", "stage", "authority", "issue", "task"] as const) {
    const backend = value[key];
    if (
      backend === null || typeof backend !== "object" ||
      typeof (backend as { read?: unknown }).read !== "function" ||
      typeof (backend as { compareAndSetAbsent?: unknown }).compareAndSetAbsent !== "function" ||
      typeof (backend as { listKeys?: unknown }).listKeys !== "function"
    ) throw new Error("CONTRACT_EDGE_MISMATCH: formal persistence backend is invalid");
  }
  if (typeof value.release !== "function") {
    throw new Error("CONTRACT_EDGE_MISMATCH: formal persistence release authority is invalid");
  }
  if (typeof value.assertLegacyCommittedReviserV0 !== "function") {
    throw new Error("CONTRACT_EDGE_MISMATCH: formal persistence legacy-origin verifier is invalid");
  }
  return candidate as PipelineOwnedFormalPersistenceV0;
}

function resolveFormalChainStoresV0(
  pipelineOwnedPersistence: unknown,
): Readonly<{
  stores: FormalChainStoresV0;
  release: () => void;
  assertLegacyCommittedReviserV0: PipelineOwnedFormalPersistenceV0["assertLegacyCommittedReviserV0"];
  assertLegacyPendingReviserV0: NonNullable<PipelineOwnedFormalPersistenceV0["assertLegacyPendingReviserV0"]>;
  resolveLegacyPendingReviserV0ArtifactState: NonNullable<PipelineOwnedFormalPersistenceV0["resolveLegacyPendingReviserV0ArtifactState"]>;
}> {
  const backends = requirePipelineOwnedFormalPersistenceV0(pipelineOwnedPersistence);
  const stores: FormalChainStoresV0 = Object.freeze({
      formalChainRootStore: new ContentCasStoreBoundaryV0<FormalChainRootPointerV0>(backends.root, {
        label: "formal chain root pointer",
        key: (pointer) => formalChainRootLookupHashV0(pointer.root),
        verify: verifyFormalChainRootPointerV0,
      }),
      formalChainStageStore: new ContentCasStoreBoundaryV0<FormalChainStageRecordV0>(backends.stage, {
        label: "formal chain stage",
        key: (stage) => stage.slotHash,
        verify: verifyFormalChainStageRecordV0,
      }),
      formalChainAuthorityStore: new ContentCasStoreBoundaryV0<JsonValue>(backends.authority, {
        label: "formal chain authority",
        key: (authority) => sha256CanonicalJson(authority),
        verify: (authority) => canonicalClone<JsonValue>(authority, "formal chain authority"),
      }),
      formalAuditIssueStore: new ContentCasStoreBoundaryV0<FormalAuditIssueSetEnvelopeV1>(backends.issue, {
        label: "formal audit issue set",
        key: (issueSet) => issueSet.issueSetHash,
        verify: (candidate) => {
          const issueSet = FormalAuditIssueSetEnvelopeV1Schema.parse(candidate);
          if (issueSet.issueSetHash !== sha256CanonicalJson(issueSet.payload as unknown as JsonValue)) {
            fail("CONTEXT_HASH_MISMATCH", "formal issue-set hash is stale");
          }
          return issueSet;
        },
      }),
      formalReviserTaskStore: new ContentCasStoreBoundaryV0<ReviserTaskSetEnvelope>(backends.task, {
        label: "formal Reviser task set",
        key: (taskSet) => taskSet.taskSetHash,
        verify: (candidate) => {
          const taskSet = ReviserTaskSetEnvelopeSchema.parse(candidate);
          if (taskSet.taskSetHash !== sha256CanonicalJson(taskSet.payload as unknown as JsonValue)) {
            fail("CONTEXT_HASH_MISMATCH", "formal task-set hash is stale");
          }
          return taskSet;
        },
      }),
  });
  return Object.freeze({
    stores,
    release: backends.release,
    assertLegacyCommittedReviserV0: backends.assertLegacyCommittedReviserV0,
    assertLegacyPendingReviserV0: backends.assertLegacyPendingReviserV0 ?? (() =>
      fail("CONTEXT_HASH_MISMATCH", "historical pending Reviser v0 recovery lacks its Pipeline origin verifier")),
    resolveLegacyPendingReviserV0ArtifactState: backends.resolveLegacyPendingReviserV0ArtifactState ?? (() =>
      fail("CONTEXT_HASH_MISMATCH", "historical pending Reviser v0 recovery lacks its Pipeline state resolver")),
  });
}

export type PipelineWriterContextMaterializerDependenciesV0 = Omit<
  WriterContextMaterializerDependenciesV0,
  keyof FormalChainStoresV0
>;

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

export interface FormalAuditorInvocationHandleV0 {
  readonly schemaVersion: "formal-auditor-invocation-handle-v0";
  readonly root: Immutable<FormalChainRootV0>;
  readonly stageSlotHash: Sha256;
  readonly authorityHash: Sha256;
  readonly invocationHash: Sha256;
}

export interface FormalReviserInvocationHandleV0 {
  readonly schemaVersion: "formal-reviser-invocation-handle-v0";
  readonly root: Immutable<FormalChainRootV0>;
  readonly stageSlotHash: Sha256;
  readonly authorityHash: Sha256;
  readonly invocationHash: Sha256;
}

export interface VerifiedFormalAuditorInvocationV0 {
  readonly handle: Immutable<FormalAuditorInvocationHandleV0>;
  readonly auditedDraft: Readonly<BoundDraftInput<"AUDITOR">>;
  readonly bundleEnvelope: Readonly<AgentBundleEnvelope>;
  readonly agentContextKey: Immutable<AgentContextKey>;
  readonly invocation: Readonly<BuiltAgentInvocationV0>;
}

export interface VerifiedFormalReviserInvocationV0 {
  readonly handle: Immutable<FormalReviserInvocationHandleV0>;
  readonly targetDraft: Readonly<BoundDraftInput<"PROSE_GENERATOR">>;
  readonly issueSet: Readonly<FormalAuditIssueSetEnvelopeV1>;
  readonly taskSet: Readonly<ReviserTaskSetEnvelope>;
  readonly bundleEnvelope: Readonly<AgentBundleEnvelope>;
  readonly agentContextKey: Immutable<AgentContextKey>;
  readonly invocation: Readonly<BuiltAgentInvocationV0>;
}

export type FormalAuditorDecisionV0 =
  | {
      readonly status: "WRITER_ACCEPTED";
      readonly issueSet: Readonly<FormalAuditIssueSetEnvelopeV1>;
      readonly artifactCommit: CommittedArtifactReceiptV0;
    }
  | {
      readonly status: "REVISER_READY";
      readonly issueSet: Readonly<FormalAuditIssueSetEnvelopeV1>;
      readonly reviser: Immutable<FormalReviserInvocationHandleV0>;
    };

export type FormalChainRecoveryV0 =
  | { readonly status: "ABSENT" }
  | {
      readonly status: "AWAITING_AUDITOR";
      readonly ready: VerifiedReadyWriterContextV0;
      readonly writerDraft: string;
      readonly auditor: Immutable<FormalAuditorInvocationHandleV0>;
    }
  | {
      readonly status: "AUDITOR_RESULT_PENDING";
      readonly ready: VerifiedReadyWriterContextV0;
      readonly writerDraft: string;
      readonly auditor: Immutable<FormalAuditorInvocationHandleV0>;
      readonly issueSet: FormalAuditIssueSetEnvelopeV1;
    }
  | {
      readonly status: "AWAITING_REVISER";
      readonly ready: VerifiedReadyWriterContextV0;
      readonly writerDraft: string;
      readonly issueSet: FormalAuditIssueSetEnvelopeV1;
      readonly reviser: Immutable<FormalReviserInvocationHandleV0>;
      readonly retainedReviserDraft?: string;
    }
  | {
      readonly status: "COMMITTED";
      readonly ready: VerifiedReadyWriterContextV0;
      readonly writerDraft: string;
      readonly finalDraft: string;
      readonly issueSet: FormalAuditIssueSetEnvelopeV1;
      readonly producerAgent: "WRITER" | "REVISER";
      readonly reviser?: Immutable<FormalReviserInvocationHandleV0>;
      readonly artifactCommit: CommittedArtifactReceiptV0;
    };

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
  verifyFormalAuditorInvocation(
    candidate: FormalAuditorInvocationHandleV0,
  ): Promise<VerifiedFormalAuditorInvocationV0>;
  verifyFormalReviserInvocation(
    candidate: FormalReviserInvocationHandleV0,
  ): Promise<VerifiedFormalReviserInvocationV0>;
  readonly invokeFormalWriterUnderCurrentPinFence?: <T>(
    candidate: VerifiedReadyWriterContextV0,
    invoke: (verified: VerifiedReadyWriterContextV0, beforePhysicalProviderCall: () => void) => T | Promise<T>,
  ) => Promise<T>;
  readonly invokeFormalAuditorUnderCurrentPinFence?: <T>(
    candidate: FormalAuditorInvocationHandleV0,
    invoke: (verified: VerifiedFormalAuditorInvocationV0, beforePhysicalProviderCall: () => void) => T | Promise<T>,
  ) => Promise<T>;
  readonly invokeFormalReviserUnderCurrentPinFence?: <T>(
    candidate: FormalReviserInvocationHandleV0,
    invoke: (verified: VerifiedFormalReviserInvocationV0, beforePhysicalProviderCall: () => void) => T | Promise<T>,
  ) => Promise<T>;
  finalizeWriterDraft(input: {
    readonly ready: VerifiedReadyWriterContextV0;
    readonly draft: string;
  }): Promise<ArtifactCommitResultV0>;
  prepareFormalAuditor(input: {
    readonly ready: VerifiedReadyWriterContextV0;
    readonly draft: string;
  }): Promise<Immutable<FormalAuditorInvocationHandleV0>>;
  recoverFormalChain(input: {
    readonly runId: string;
    readonly chapterSpecId: string;
    readonly chapterSpecRevision: RevisionRef;
  }): Promise<FormalChainRecoveryV0>;
  resolveFormalAuditorRoute(
    candidate: FormalAuditorInvocationHandleV0,
  ): Promise<Immutable<ResolvedRoute>>;
  acceptFormalAuditorResult(input: {
    readonly auditor: FormalAuditorInvocationHandleV0;
    readonly decision: unknown;
  }): Promise<FormalAuditorDecisionV0>;
  recoverFormalAuditorResult(input: {
    readonly auditor: FormalAuditorInvocationHandleV0;
  }): Promise<FormalAuditorDecisionV0 | undefined>;
  finalizeFormalReviser(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
    readonly draft: string;
  }): Promise<ArtifactCommitResultV0>;
  readFormalReviserResultDraft(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
  }): Promise<string | undefined>;
  resolveFormalReviserRoute(
    candidate: FormalReviserInvocationHandleV0,
  ): Promise<Immutable<ResolvedRoute>>;
  isFormalReviserPublicationAuthority(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
    readonly draft: string;
    readonly authority: ArtifactCommitPublicationAuthorityV3;
  }): boolean;
  formalReviserPublicationAuthority(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
    readonly draft: string;
  }): ArtifactCommitPublicationAuthorityV3;
  disposeFormalChainPersistence(): void;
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

function assertPostPlanAgentRoute(
  postPlanRoute: Immutable<RoutePlan>,
  agent: "writer" | "auditor" | "reviser",
): string {
  const matches = postPlanRoute.decisions.filter((decision) => decision.agent === agent);
  if (matches.length !== 1) fail("CONTRACT_EDGE_MISMATCH", `Post-plan route requires exactly one ${agent} decision`);
  return matches[0]!.route;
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

interface ReadyWriterAuthorityV0 {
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
}

interface FormalAuditorIntentAuthorityBlobV0 {
  readonly schemaVersion: "formal-auditor-intent-authority-v0";
  readonly root: Immutable<FormalChainRootV0>;
  readonly readyAuthority: ReadyWriterAuthorityV0;
  readonly ready: VerifiedReadyWriterContextV0;
  readonly writerDraft: string;
  readonly auditedDraft: BoundDraftInput<"AUDITOR">;
  readonly reviserTargetDraft: BoundDraftInput<"PROSE_GENERATOR">;
  readonly writerValidatorResults: readonly Immutable<ValidatorResultEnvelopeV0>[];
  readonly auditorAgentContextKey: AgentContextKey;
  readonly auditorBundleEnvelope: AgentBundleEnvelope;
  readonly auditorInvocation: BuiltAgentInvocationV0;
}

interface FormalAuditorResultAuthorityBlobV0 {
  readonly schemaVersion: "formal-auditor-result-authority-v0";
  readonly root: Immutable<FormalChainRootV0>;
  readonly auditorIntentAuthorityHash: Sha256;
  readonly issueSet: FormalAuditIssueSetEnvelopeV1;
}

interface FormalReviserIntentAuthorityBlobV0 {
  readonly schemaVersion: "formal-reviser-intent-authority-v0";
  readonly root: Immutable<FormalChainRootV0>;
  readonly auditorResultAuthorityHash: Sha256;
  readonly taskSet: ReviserTaskSetEnvelope;
  readonly reviserAgentContextKey: AgentContextKey;
  readonly reviserBundleEnvelope: AgentBundleEnvelope;
  readonly reviserInvocation: BuiltAgentInvocationV0;
}

interface FormalReviserResultAuthorityBlobV1 {
  readonly schemaVersion: "formal-reviser-result-authority-v1";
  readonly root: Immutable<FormalChainRootV0>;
  readonly reviserIntentAuthorityHash: Sha256;
  readonly producerAgent: "REVISER";
  readonly parentDraftHash: Sha256;
  readonly producerContextHash: Sha256;
  readonly draft: string;
  readonly draftContentHash: Sha256;
  readonly resolutionAttestation: ReviserTaskResolutionAttestationV0;
}

interface FormalReviserResultAuthorityBlobV0 {
  readonly schemaVersion: "formal-reviser-result-authority-v0";
  readonly root: Immutable<FormalChainRootV0>;
  readonly reviserIntentAuthorityHash: Sha256;
  readonly producerAgent: "REVISER";
  readonly parentDraftHash: Sha256;
  readonly producerContextHash: Sha256;
  readonly draft: string;
  readonly draftContentHash: Sha256;
}

interface FormalChainCommittedAuthorityBlobV0 {
  readonly schemaVersion: "formal-chain-committed-authority-v0";
  readonly root: Immutable<FormalChainRootV0>;
  readonly producerAgent: "WRITER" | "REVISER";
  readonly parentDraftHash: Sha256 | null;
  readonly producerContextHash: Sha256;
  readonly resultAuthorityHash: Sha256;
  readonly artifactCommit: CommittedArtifactReceiptV0;
}

export type WriterContextMaterializationDryRunV0 =
  | {
      readonly status: "BLOCKED";
      readonly blockerCodes: readonly string[];
      readonly routeSignals: null;
      readonly v2BundleHash: null;
      readonly postPlanRoutePlan: null;
      readonly requiredRefIds: readonly string[];
      readonly compileResult: UnboundCompileResultV0 | null;
    }
  | {
      readonly status: "READY";
      readonly blockerCodes: readonly [];
      readonly routeSignals: TypedRouteSignalsV0;
      readonly v2BundleHash: Sha256;
      readonly postPlanRoutePlan: Immutable<RoutePlan>;
      readonly requiredRefIds: readonly string[];
      readonly compileResult: ReadyUnboundCompileResultV0;
    };

function blockedDryRun(
  codes: readonly string[],
  requiredRefIds: readonly string[] = [],
  compileResult: UnboundCompileResultV0 | null = null,
): WriterContextMaterializationDryRunV0 {
  return Object.freeze({
    status: "BLOCKED",
    blockerCodes: Object.freeze([...codes]),
    routeSignals: null,
    v2BundleHash: null,
    postPlanRoutePlan: null,
    requiredRefIds: Object.freeze([...requiredRefIds]),
    compileResult,
  });
}

function requirementEntityIds(compiled: UnboundCompileResultV0): string[] {
  return compiled.requirements
    .map((requirement) => {
      const record = requirement as { readonly entityId?: unknown };
      return typeof record.entityId === "string" ? record.entityId : "";
    })
    .filter((id) => id.length > 0);
}

/**
 * Production materializer pre-publish assessment with zero store writes.
 * Reuses the same repeatable-read / compile / scalar-shape / validator-set /
 * compilation-key / post-plan / bundle-envelope checks as
 * {@link WriterContextMaterializerV0.materializeWriterContext}, stopping before
 * any CAS/READY publication.
 */
export function assessWriterContextMaterializationDryRunV0(input: {
  readonly runId: string;
  readonly chapterSpecId: string;
  readonly frozenInput: FrozenWriterContextMaterializationInputV0;
  readonly derivePostPlanRoutePlan: (
    signals: Immutable<TypedRouteSignalsV0>,
    fence: Immutable<RunProtocolFence>,
  ) => RoutePlan;
  readonly assertPinsCurrent?: (
    snapshot: Immutable<FrozenWriterContextMaterializationInputV0>,
    stage: "AFTER_LOAD" | "BEFORE_PUBLICATION",
  ) => void;
}): WriterContextMaterializationDryRunV0 {
  try {
    if (input.runId.trim().length === 0 || input.chapterSpecId.trim().length === 0) {
      return blockedDryRun(["INCOMPLETE_CONTEXT_CONTRACT"]);
    }
    const snapshot = canonicalClone<FrozenWriterContextMaterializationInputV0>(
      input.frozenInput,
      "materializer dry-run frozen input",
    );
    const fence = RunProtocolFenceSchema.parse(snapshot.runProtocolFence);
    const planningRoute = RoutePlanSchema.parse(snapshot.planningRoutePlan);
    RepeatableReadBasesSchema.parse(snapshot.repeatableReadBases);
    const repeatableBaseIdentities = [
      snapshot.repeatableReadBases.disclosureLedgerBaseRevision,
      snapshot.repeatableReadBases.characterKnowledgeBaseRevision,
      snapshot.repeatableReadBases.manuscriptSnapshotRevision,
    ].map((revision) => canonicalJsonStringify(revision as unknown as JsonValue));
    if (new Set(repeatableBaseIdentities).size !== repeatableBaseIdentities.length) {
      return blockedDryRun(["CONTRACT_EDGE_MISMATCH"]);
    }
    FrozenCandidateSetV0Schema.parse(snapshot.frozenCandidateSet);
    if (
      planningRoute.stage !== "PLANNING"
      || planningRoute.ruleSetVersion !== fence.routingPolicyVersion
      || snapshot.compileInput.chapterSpec.artifactId !== input.chapterSpecId
    ) {
      return blockedDryRun(["CONTRACT_EDGE_MISMATCH"]);
    }
    input.assertPinsCurrent?.(snapshot, "AFTER_LOAD");

    deriveRequiredPlan(snapshot.compileInput);
    const compiled = verifyCompileContextV0(
      compileContextV0(snapshot.compileInput, snapshot.frozenCandidateSet),
      snapshot.compileInput,
      snapshot.frozenCandidateSet,
    );
    if (compiled.status === "BLOCKED") {
      return blockedDryRun(
        compiled.blockers.map((blocker) => blocker.code),
        requirementEntityIds(compiled),
        compiled,
      );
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
    )) {
      return blockedDryRun(["UNSUPPORTED_CANON_CONSTRAINT"], requirementEntityIds(compiled), compiled);
    }
    const expectedValidators = scalarProduction
      ? ["length", "required-surface", "scalar-canon", "beat-proof"]
      : ["length"];
    if (
      snapshot.validators.length !== expectedValidators.length
      || snapshot.validators.some((validator, index) =>
        validator.validatorId !== expectedValidators[index] || validator.validatorVersion !== "v0")
    ) {
      return blockedDryRun(
        ["INCOMPLETE_CONTEXT_CONTRACT"],
        requirementEntityIds(compiled),
        compiled,
      );
    }

    const compilationKey = buildCompilationKey(snapshot, compiled);
    const postPlanRoute = canonicalClone<RoutePlan>(
      RoutePlanSchema.parse(input.derivePostPlanRoutePlan(compiled.routeSignals, fence)),
      "post-plan route",
    );
    if (postPlanRoute.stage !== "POST_PLAN" || postPlanRoute.ruleSetVersion !== fence.routingPolicyVersion) {
      return blockedDryRun(["CONTRACT_EDGE_MISMATCH"], requirementEntityIds(compiled), compiled);
    }
    assertWriterRoute(postPlanRoute);
    const execution = buildChapterExecutionContextV0({
      runId: input.runId,
      chapterId: compiled.routeSignals.chapterId,
      chapterNumber: compiled.routeSignals.chapterNumber,
      compilationKey,
      protocolFence: fence,
      narrativeFunctions: compiled.routeSignals.narrativeFunctions,
      riskFlags: compiled.routeSignals.riskFlags,
      ...(compiled.routeSignals.openingContractRef === undefined
        ? {}
        : { openingContractRef: compiled.routeSignals.openingContractRef }),
      codexUseProfiles: compiled.routeSignals.codexUseProfiles,
      requiredBeatCount: compiled.routeSignals.requiredBeatCount,
      disclosureOperationCount: compiled.routeSignals.disclosureOperationCount,
      expectedStateDeltaCount: compiled.routeSignals.expectedStateDeltaCount,
      planningRoutePlan: planningRoute,
      postPlanRoutePlan: postPlanRoute,
    });
    const agentContextKey = canonicalClone<AgentContextKey>({
      targetAgent: "WRITER",
      executionContextId: execution.chapterExecutionContext.executionContextId,
    }, "Writer AgentContextKey");
    const bundleEnvelope = buildAgentBundleEnvelopeV0(
      snapshot.writerBundleId,
      agentContextKey,
      { targetAgent: "WRITER", payload: compiled.contexts.proseContext },
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(
        snapshot.projectionAuditSnapshot,
        "projection audit snapshot",
      ),
      { targetAgent: "WRITER" },
      snapshot.machineTokenAuthorityHash,
    );
    // Pin fence check without publication — same stage production runs before READY.
    input.assertPinsCurrent?.(snapshot, "BEFORE_PUBLICATION");

    return Object.freeze({
      status: "READY" as const,
      blockerCodes: Object.freeze([]) as readonly [],
      routeSignals: compiled.routeSignals,
      v2BundleHash: bundleEnvelope.bundleHash,
      postPlanRoutePlan: postPlanRoute,
      requiredRefIds: Object.freeze(requirementEntityIds(compiled)),
      compileResult: compiled,
    });
  } catch (error) {
    if (error instanceof WriterContextMaterializerV0Error) {
      return blockedDryRun([error.code]);
    }
    const code = error !== null && typeof error === "object"
      ? (error as { readonly code?: unknown }).code
      : undefined;
    if (typeof code === "string" && code.trim().length > 0) {
      return blockedDryRun([code]);
    }
    return blockedDryRun(["INCOMPLETE_CONTEXT_CONTRACT"]);
  }
}

export class WriterContextMaterializerV0 {
  readonly #dependencies: ResolvedWriterContextMaterializerDependenciesV0;
  readonly #artifactCommitPersistence: RuntimeOwnedArtifactCommitPersistenceV0 | undefined;
  readonly #releaseFormalChainPersistence: (() => void) | undefined;
  readonly #assertLegacyCommittedReviserV0: PipelineOwnedFormalPersistenceV0["assertLegacyCommittedReviserV0"];
  readonly #assertLegacyPendingReviserV0: NonNullable<PipelineOwnedFormalPersistenceV0["assertLegacyPendingReviserV0"]>;
  readonly #resolveLegacyPendingReviserV0ArtifactState: NonNullable<PipelineOwnedFormalPersistenceV0["resolveLegacyPendingReviserV0ArtifactState"]>;
  #formalChainPersistenceReleased = false;
  readonly #readyAuthorities = new Map<Sha256, ReadyWriterAuthorityV0>();
  readonly #preverifiedWriterInvocations = new WeakSet<object>();

  constructor(
    dependencies: PipelineWriterContextMaterializerDependenciesV0,
    artifactCommitPersistence: RuntimeOwnedArtifactCommitPersistenceV0,
    pipelineConstructionAuthority: object,
  ) {
    const formalPersistence = resolveFormalChainStoresV0(
      consumePipelineWriterContextConstructionAuthorityV0(pipelineConstructionAuthority),
    );
    this.#dependencies = Object.freeze({
      ...dependencies,
      ...formalPersistence.stores,
    });
    this.#releaseFormalChainPersistence = formalPersistence.release;
    this.#assertLegacyCommittedReviserV0 = formalPersistence.assertLegacyCommittedReviserV0;
    this.#assertLegacyPendingReviserV0 = formalPersistence.assertLegacyPendingReviserV0;
    this.#resolveLegacyPendingReviserV0ArtifactState = formalPersistence.resolveLegacyPendingReviserV0ArtifactState;
    this.#artifactCommitPersistence = artifactCommitPersistence;
    if (artifactCommitPersistence !== undefined) {
      bindArtifactCommitPersistenceOwnerV0(artifactCommitPersistence, this);
    }
  }

  disposeFormalChainPersistence(): void {
    if (this.#formalChainPersistenceReleased) return;
    this.#formalChainPersistenceReleased = true;
    this.#releaseFormalChainPersistence?.();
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
    this.#preverifiedWriterInvocations.add(verified);
    return verified;
  }

  async invokeFormalWriterUnderCurrentPinFence<T>(
    candidate: VerifiedReadyWriterContextV0,
    invoke: (verified: VerifiedReadyWriterContextV0, beforePhysicalProviderCall: () => void) => T | Promise<T>,
  ): Promise<T> {
    const verified = await this.verifyReadyWriterContext(candidate);
    const authority = this.#readyAuthorities.get(verified.result.executionContextId);
    if (authority === undefined) fail("CONTEXT_HASH_MISMATCH", "formal Writer source authority is unavailable");
    const fence = this.#dependencies.runUnderCurrentInvocationPinFence;
    if (fence === undefined) fail("CONTRACT_EDGE_MISMATCH", "formal Writer invocation lacks one synchronous current-pin fence");
    const beforePhysicalProviderCall = (): void => fence(
      authority.snapshot,
      "BEFORE_WRITER_INVOCATION",
      () => undefined,
    );
    return fence(authority.snapshot, "BEFORE_WRITER_INVOCATION", () => {
      this.#preverifiedWriterInvocations.add(verified);
      return invoke(verified, beforePhysicalProviderCall);
    });
  }

  async invokeFormalAuditorUnderCurrentPinFence<T>(
    candidate: FormalAuditorInvocationHandleV0,
    invoke: (verified: VerifiedFormalAuditorInvocationV0, beforePhysicalProviderCall: () => void) => T | Promise<T>,
  ): Promise<T> {
    const verified = await this.#verifyFormalAuditorInvocation(candidate, false);
    const intent = this.#loadAuditorIntentAuthority(verified.handle.authorityHash);
    const fence = this.#dependencies.runUnderCurrentInvocationPinFence;
    if (fence === undefined) fail("CONTRACT_EDGE_MISMATCH", "formal Auditor invocation lacks one synchronous current-pin fence");
    const beforePhysicalProviderCall = (): void => fence(
      intent.readyAuthority.snapshot,
      "BEFORE_AUDITOR_INVOCATION",
      () => undefined,
    );
    return fence(intent.readyAuthority.snapshot, "BEFORE_AUDITOR_INVOCATION", () =>
      invoke(verified, beforePhysicalProviderCall));
  }

  async invokeFormalReviserUnderCurrentPinFence<T>(
    candidate: FormalReviserInvocationHandleV0,
    invoke: (verified: VerifiedFormalReviserInvocationV0, beforePhysicalProviderCall: () => void) => T | Promise<T>,
  ): Promise<T> {
    const verified = await this.#verifyFormalReviserInvocation(candidate, false);
    const reviserIntent = this.#loadReviserIntentAuthority(verified.handle.authorityHash);
    const auditorResult = this.#loadAuditorResultAuthority(reviserIntent.auditorResultAuthorityHash);
    const auditorIntent = this.#loadAuditorIntentAuthority(auditorResult.auditorIntentAuthorityHash);
    const fence = this.#dependencies.runUnderCurrentInvocationPinFence;
    if (fence === undefined) fail("CONTRACT_EDGE_MISMATCH", "formal Reviser invocation lacks one synchronous current-pin fence");
    const beforePhysicalProviderCall = (): void => fence(
      auditorIntent.readyAuthority.snapshot,
      "BEFORE_REVISER_INVOCATION",
      () => undefined,
    );
    return fence(auditorIntent.readyAuthority.snapshot, "BEFORE_REVISER_INVOCATION", () =>
      invoke(verified, beforePhysicalProviderCall));
  }

  async prepareFormalAuditor(input: {
    readonly ready: VerifiedReadyWriterContextV0;
    readonly draft: string;
  }): Promise<Immutable<FormalAuditorInvocationHandleV0>> {
    if (typeof input.draft !== "string") fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Writer draft must be an exact string");
    const ready = await this.verifyReadyWriterContext(input.ready);
    const readyAuthority = this.#readyAuthorities.get(ready.result.executionContextId);
    if (readyAuthority === undefined) fail("CONTEXT_HASH_MISMATCH", "Formal Writer bound-draft authority is unavailable");
    const root = canonicalClone<FormalChainRootV0>({
      runId: ready.result.executionRootKey.runId,
      chapterSpecArtifactId: ready.result.compilationKey.chapterSpecRevision.artifactId,
      executionContextId: ready.result.executionContextId,
    }, "formal chain root");
    const existingSlot = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(root, "AUDITOR_INTENT"),
    );
    if (existingSlot.state === "PRESENT") {
      const authority = this.#loadAuditorIntentAuthority(existingSlot.value.authorityHash);
      if (authority.writerDraft !== input.draft || !canonicalEqual(authority.ready, ready)) {
        fail("CONTRACT_EDGE_MISMATCH", "Formal Auditor retry differs from the durable Writer-bound authority");
      }
      const pointerRead = this.#dependencies.formalChainRootStore.read(formalChainRootLookupHashV0(root));
      if (pointerRead.state !== "PRESENT" || pointerRead.value.auditorIntentAuthorityHash !== existingSlot.value.authorityHash) {
        fail("CONTEXT_HASH_MISMATCH", "Formal Auditor intent stage lacks its exact root pointer");
      }
      this.#assertFormalRootPointer(pointerRead.value, authority);
      return this.#auditorHandle(existingSlot.value, authority.auditorInvocation.invocationHash);
    }

    const results = this.#executeFrozenValidators(ready, input.draft);
    const draftHash = sha256Utf8(input.draft);
    const artifactId = `writer-artifact:${sha256CanonicalJson({
      executionContextId: ready.result.executionContextId,
      draftContentHash: draftHash,
      producerContextHash: ready.invocation.authorityHash,
    })}`;
    const identity = {
      artifactId,
      draftContentHash: draftHash,
      executionContextId: ready.result.executionContextId,
      sourceBundleHash: ready.bundleEnvelope.bundleHash,
      sourceAgentContextId: ready.bundleEnvelope.agentContextId,
      producerContextHash: ready.invocation.authorityHash,
    };
    const writerProducer: DraftProducerBindingV0 = {
      sourceEnvelope: ready.bundleEnvelope,
      sourceAgentContextKey: ready.agentContextKey,
      sourceInvocation: ready.invocation,
      sourceBundleAuthority: { targetAgent: "WRITER" },
      expectedProducerContextIssuanceHash: ready.invocation.authorityHash,
    };
    const projectedBase = {
      text: input.draft,
      projectionPolicyHash: readyAuthority.snapshot.projectionAuditSnapshot.projectionPolicyHash,
      sourceSpanIds: [FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0],
      derivationId: FORMAL_BOUND_DRAFT_DERIVATION_ID_V0,
    };
    const auditedDraft = buildBoundDraftInputV0(
      "AUDITOR",
      identity,
      { ...projectedBase, targetAudience: "AUDITOR" },
      writerProducer,
      readyAuthority.snapshot.projectionAuditSnapshot,
      readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const reviserTargetDraft = buildBoundDraftInputV0(
      "PROSE_GENERATOR",
      identity,
      { ...projectedBase, targetAudience: "PROSE_GENERATOR" },
      writerProducer,
      readyAuthority.snapshot.projectionAuditSnapshot,
      readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const auditorAgentContextKey = canonicalClone<AgentContextKey>({
      targetAgent: "AUDITOR",
      executionContextId: root.executionContextId,
      auditedDraftIdentityHash: auditedDraft.identityHash,
    }, "formal Auditor agent context key");
    const auditorAuthority: AuditorBundleAuthorityV0 = {
      targetAgent: "AUDITOR",
      auditedDraftProducer: writerProducer,
    };
    const auditorBundleEnvelope = buildAgentBundleEnvelopeV0(
      readyAuthority.snapshot.auditorBundleId,
      auditorAgentContextKey,
      {
        targetAgent: "AUDITOR",
        payload: {
          schemaVersion: "m1-v0",
          proseContext: readyAuthority.compiled.contexts.proseContext,
          auditedDraft,
          auditOnlyProjections: readyAuthority.compiled.contexts.auditorOnlyProjections,
        },
      },
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(readyAuthority.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      auditorAuthority,
      readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const auditorRoute = assertPostPlanAgentRoute(
      readyAuthority.execution.chapterExecutionContext.postPlanRoutePlan,
      "auditor",
    );
    const auditorInvocation = buildAgentInvocationV0(
      auditorBundleEnvelope,
      auditorAgentContextKey,
      readyAuthority.snapshot.auditorPromptTemplateVersion,
      auditorRoute,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(readyAuthority.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      auditorAuthority,
      readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const blob = buildAgentBundleBlobV0(
      auditorBundleEnvelope,
      auditorAgentContextKey,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(readyAuthority.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      auditorAuthority,
      readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    expectBlobWrite(this.#dependencies.bundleStore.compareAndSetAbsent(blob), "Auditor bundle");
    const authority: FormalAuditorIntentAuthorityBlobV0 = {
      schemaVersion: "formal-auditor-intent-authority-v0",
      root,
      readyAuthority,
      ready,
      writerDraft: input.draft,
      auditedDraft,
      reviserTargetDraft,
      writerValidatorResults: results,
      auditorAgentContextKey,
      auditorBundleEnvelope,
      auditorInvocation,
    };
    const canonicalAuthority = canonicalClone<JsonValue>(authority as unknown as JsonValue, "AUDITOR_INTENT authority");
    expectBlobWrite(this.#dependencies.formalChainAuthorityStore.compareAndSetAbsent(canonicalAuthority), "AUDITOR_INTENT authority");
    const auditorIntentAuthorityHash = sha256CanonicalJson(canonicalAuthority);
    const rootPointer = buildFormalChainRootPointerV0({
      root,
      chapterSpecRevision: ready.result.compilationKey.chapterSpecRevision,
      compilationKeyHash: ready.result.compilationKeyHash,
      readyManifestHash: sha256CanonicalJson(ready.readyManifest as unknown as JsonValue),
      auditorIntentAuthorityHash,
    });
    expectBlobWrite(this.#dependencies.formalChainRootStore.compareAndSetAbsent(rootPointer), "Formal chain root pointer");
    const stage = this.#publishFormalStage(root, "AUDITOR_INTENT", authority as unknown as JsonValue);
    return this.#auditorHandle(stage, auditorInvocation.invocationHash);
  }

  async recoverFormalChain(input: {
    readonly runId: string;
    readonly chapterSpecId: string;
    readonly chapterSpecRevision: RevisionRef;
  }): Promise<FormalChainRecoveryV0> {
    const lookupHash = formalChainRootLookupHashV0({
      runId: input.runId,
      chapterSpecArtifactId: input.chapterSpecId,
    });
    const rootRead = this.#dependencies.formalChainRootStore.read(lookupHash);
    if (rootRead.state !== "PRESENT") return Object.freeze({ status: "ABSENT" });
    const pointer = rootRead.value;
    if (
      pointer.lookupHash !== lookupHash || pointer.root.runId !== input.runId ||
      pointer.root.chapterSpecArtifactId !== input.chapterSpecId ||
      !canonicalEqual(pointer.chapterSpecRevision, input.chapterSpecRevision)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal restart root pointer differs from its exact lookup authority");

    let auditorStageRead = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(pointer.root, "AUDITOR_INTENT"),
    );
    if (auditorStageRead.state !== "PRESENT") {
      const retainedIntent = this.#loadAuditorIntentAuthority(pointer.auditorIntentAuthorityHash);
      this.#assertFormalRootPointer(pointer, retainedIntent);
      const reconstructed = buildFormalChainStageRecordV0({
        root: pointer.root,
        stage: "AUDITOR_INTENT",
        authority: retainedIntent as unknown as JsonValue,
      });
      const outcome = this.#dependencies.formalChainStageStore.compareAndSetAbsent(reconstructed);
      if (outcome.status === "CONFLICT" || !canonicalEqual(outcome.current, reconstructed)) {
        fail("CONTEXT_HASH_MISMATCH", "Formal Auditor intent stage reconstruction conflicted");
      }
      auditorStageRead = { state: "PRESENT", value: outcome.current };
    }
    if (auditorStageRead.value.authorityHash !== pointer.auditorIntentAuthorityHash) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Auditor intent stage differs from the root pointer");
    }
    const auditorIntent = this.#loadAuditorIntentAuthority(auditorStageRead.value.authorityHash);
    this.#assertFormalRootPointer(pointer, auditorIntent);
    const auditor = this.#auditorHandle(auditorStageRead.value, auditorIntent.auditorInvocation.invocationHash);
    await this.#verifyFormalAuditorInvocation(auditor, false);

    const auditorResultRead = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(pointer.root, "AUDITOR_RESULT"),
    );
    if (auditorResultRead.state !== "PRESENT") {
      for (const later of ["REVISER_INTENT", "REVISER_RESULT", "COMMITTED"] as const) {
        if (this.#dependencies.formalChainStageStore.read(formalChainStageSlotHashV0(pointer.root, later)).state === "PRESENT") {
          fail("CONTEXT_HASH_MISMATCH", `Formal ${later} stage is orphaned from its Auditor result`);
        }
      }
      return Object.freeze({ status: "AWAITING_AUDITOR", ready: auditorIntent.ready, writerDraft: auditorIntent.writerDraft, auditor });
    }
    const auditorResult = this.#loadAuditorResultAuthority(auditorResultRead.value.authorityHash);
    if (
      auditorResult.auditorIntentAuthorityHash !== auditorStageRead.value.authorityHash ||
      !canonicalEqual(auditorResult.root, pointer.root)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Auditor result is outside the discovered root");
    const issueSet = this.#verifyRetainedFormalIssueSet(auditorIntent, auditorResult.issueSet);

    const reviserStageRead = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(pointer.root, "REVISER_INTENT"),
    );
    const reviserResultRead = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(pointer.root, "REVISER_RESULT"),
    );
    const committedRead = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(pointer.root, "COMMITTED"),
    );

    if (committedRead.state === "ABSENT" && reviserResultRead.state === "PRESENT") {
      const rawResult = this.#readFormalAuthority(reviserResultRead.value.authorityHash);
      const rawSchemaVersion = rawResult !== null && typeof rawResult === "object" && !Array.isArray(rawResult)
        ? (rawResult as { readonly schemaVersion?: unknown }).schemaVersion
        : undefined;
      if (rawSchemaVersion === "formal-reviser-result-authority-v0") {
        if (reviserStageRead.state !== "PRESENT" || issueSet.payload.issues.length !== 1) {
          fail("CONTEXT_HASH_MISMATCH", "Historical pending Reviser v0 result lacks its exact intent and issue authority");
        }
        const reviserIntent = this.#loadReviserIntentAuthority(reviserStageRead.value.authorityHash);
        const reviser = this.#reviserHandle(reviserStageRead.value, reviserIntent.reviserInvocation.invocationHash);
        const verifiedReviser = await this.#verifyFormalReviserInvocation(reviser, false);
        const reviserResult = this.#loadCommittedReviserResultAuthority(reviserResultRead.value.authorityHash, {
          root: pointer.root,
          resultStage: reviserResultRead.value,
        });
        if (reviserResult.schemaVersion !== "formal-reviser-result-authority-v0") {
          fail("CONTEXT_HASH_MISMATCH", "Historical pending Reviser result changed version during recovery");
        }
        const publicationAuthority = this.#formalReviserPublicationAuthority(
          { reviser, draft: reviserResult.draft },
          true,
        );
        const durable = this.#artifactCommitPersistence === undefined
          ? fail("INCOMPLETE_CONTEXT_CONTRACT", "Historical pending Reviser artifact persistence is unavailable")
          : probeCommittedArtifactForRuntimeV3(this.#artifactCommitPersistence, this, publicationAuthority);
        if (durable.state !== "COMMITTED") {
          this.#resolveLegacyPendingReviserV0ArtifactState("ABSENT");
          return this.recoverFormalChain(input);
        }
        this.#resolveLegacyPendingReviserV0ArtifactState("COMMITTED");
        if (
          reviserResult.reviserIntentAuthorityHash !== reviserStageRead.value.authorityHash ||
          reviserResult.parentDraftHash !== sha256Utf8(auditorIntent.writerDraft) ||
          reviserResult.producerContextHash !== verifiedReviser.invocation.authorityHash ||
          durable.commit.payload.draftContentHash !== reviserResult.draftContentHash ||
          durable.commit.payload.parentDraftHash !== reviserResult.parentDraftHash ||
          durable.commit.payload.producerContextHash !== reviserResult.producerContextHash ||
          durable.commit.payload.formalChainAuthorityHash !== reviserResultRead.value.authorityHash
        ) fail("CONTEXT_HASH_MISMATCH", "Historical crash-gap V3 artifact has mismatched Reviser provenance");
        return Object.freeze({
          status: "COMMITTED",
          ready: auditorIntent.ready,
          writerDraft: auditorIntent.writerDraft,
          finalDraft: reviserResult.draft,
          issueSet,
          producerAgent: "REVISER",
          reviser,
          artifactCommit: durable.receipt,
        });
      }
    }

    if (committedRead.state === "PRESENT") {
      const committed = this.#loadCommittedAuthority(committedRead.value.authorityHash);
      if (!canonicalEqual(committed.root, pointer.root)) fail("CONTEXT_HASH_MISMATCH", "Formal COMMITTED authority is outside the discovered root");
      if (committed.producerAgent === "WRITER") {
        const publicationAuthority = this.#writerPublicationAuthorityFromAuditorIntent(auditorIntent);
        const durable = this.#artifactCommitPersistence === undefined
          ? fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal restart artifact persistence is unavailable")
          : recoverCommittedArtifactForRuntimeV2(
              this.#artifactCommitPersistence,
              this,
              publicationAuthority,
              committed.artifactCommit,
            );
        if (
          issueSet.payload.issues.length !== 0 || reviserStageRead.state === "PRESENT" || reviserResultRead.state === "PRESENT" ||
          committed.parentDraftHash !== null || committed.producerContextHash !== auditorIntent.ready.invocation.authorityHash ||
          committed.resultAuthorityHash !== auditorResultRead.value.authorityHash ||
          durable.commit.payload.schemaVersion !== "artifact-commit-v2" ||
          durable.commit.payload.draftContentHash !== sha256Utf8(auditorIntent.writerDraft)
        ) fail("CONTEXT_HASH_MISMATCH", "Recovered Writer COMMITTED authority has mismatched provenance");
        return Object.freeze({
          status: "COMMITTED", ready: auditorIntent.ready, writerDraft: auditorIntent.writerDraft,
          finalDraft: auditorIntent.writerDraft, issueSet, producerAgent: "WRITER", artifactCommit: durable.receipt,
        });
      }
      if (reviserStageRead.state !== "PRESENT" || reviserResultRead.state !== "PRESENT" || issueSet.payload.issues.length !== 1) {
        fail("CONTEXT_HASH_MISMATCH", "Recovered Reviser COMMITTED authority lacks its exact prior stages");
      }
      const reviserIntent = this.#loadReviserIntentAuthority(reviserStageRead.value.authorityHash);
      const reviser = this.#reviserHandle(reviserStageRead.value, reviserIntent.reviserInvocation.invocationHash);
      const verifiedReviser = await this.#verifyFormalReviserInvocation(reviser, false);
      const reviserResult = this.#loadCommittedReviserResultAuthority(reviserResultRead.value.authorityHash, {
        root: pointer.root,
        resultStage: reviserResultRead.value,
        committedStage: committedRead.value,
      });
      if (reviserResult.schemaVersion === "formal-reviser-result-authority-v1") {
        this.#verifyReviserResultResolution(reviserResult, verifiedReviser.targetDraft, verifiedReviser.invocation.invocationHash, reviserIntent, auditorResult);
      }
      const publicationAuthority = this.formalReviserPublicationAuthority({ reviser, draft: reviserResult.draft });
      const durable = this.#artifactCommitPersistence === undefined
        ? fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal restart artifact persistence is unavailable")
        : recoverCommittedArtifactForRuntimeV3(
            this.#artifactCommitPersistence,
            this,
            publicationAuthority,
            committed.artifactCommit,
          );
      if (
        reviserResult.reviserIntentAuthorityHash !== reviserStageRead.value.authorityHash ||
        reviserResult.parentDraftHash !== sha256Utf8(auditorIntent.writerDraft) ||
        reviserResult.producerContextHash !== verifiedReviser.invocation.authorityHash ||
        committed.parentDraftHash !== reviserResult.parentDraftHash ||
        committed.producerContextHash !== reviserResult.producerContextHash ||
        committed.resultAuthorityHash !== reviserResultRead.value.authorityHash ||
        durable.commit.payload.schemaVersion !== "artifact-commit-v3" ||
        durable.commit.payload.draftContentHash !== reviserResult.draftContentHash ||
        durable.commit.payload.parentDraftHash !== reviserResult.parentDraftHash ||
        durable.commit.payload.producerContextHash !== reviserResult.producerContextHash ||
        durable.commit.payload.formalChainAuthorityHash !== reviserResultRead.value.authorityHash
      ) fail("CONTEXT_HASH_MISMATCH", "Recovered Reviser COMMITTED authority has mismatched provenance");
      return Object.freeze({
        status: "COMMITTED", ready: auditorIntent.ready, writerDraft: auditorIntent.writerDraft,
        finalDraft: reviserResult.draft, issueSet, producerAgent: "REVISER", reviser, artifactCommit: durable.receipt,
      });
    }

    if (reviserStageRead.state !== "PRESENT") {
      if (reviserResultRead.state === "PRESENT") fail("CONTEXT_HASH_MISMATCH", "Formal Reviser result is orphaned from its intent");
      return Object.freeze({
        status: "AUDITOR_RESULT_PENDING", ready: auditorIntent.ready, writerDraft: auditorIntent.writerDraft,
        auditor, issueSet,
      });
    }
    if (issueSet.payload.issues.length !== 1) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser intent cannot follow an empty issue set");
    const reviserIntent = this.#loadReviserIntentAuthority(reviserStageRead.value.authorityHash);
    const reviser = this.#reviserHandle(reviserStageRead.value, reviserIntent.reviserInvocation.invocationHash);
    const verifiedReviser = await this.#verifyFormalReviserInvocation(reviser, false);
    if (reviserResultRead.state === "PRESENT") {
      const retained = this.#loadReviserResultAuthority(reviserResultRead.value.authorityHash);
      this.#verifyReviserResultResolution(retained, verifiedReviser.targetDraft, verifiedReviser.invocation.invocationHash, reviserIntent, auditorResult);
      if (
        retained.reviserIntentAuthorityHash !== reviserStageRead.value.authorityHash ||
        retained.parentDraftHash !== sha256Utf8(auditorIntent.writerDraft) ||
        retained.producerContextHash !== reviserIntent.reviserInvocation.authorityHash ||
        !canonicalEqual(retained.root, pointer.root)
      ) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser result is outside its exact discovered intent");
      return Object.freeze({
        status: "AWAITING_REVISER", ready: auditorIntent.ready, writerDraft: auditorIntent.writerDraft,
        issueSet, reviser, retainedReviserDraft: retained.draft,
      });
    }
    return Object.freeze({
      status: "AWAITING_REVISER", ready: auditorIntent.ready, writerDraft: auditorIntent.writerDraft,
      issueSet, reviser,
    });
  }

  async acceptFormalAuditorResult(input: {
    readonly auditor: FormalAuditorInvocationHandleV0;
    readonly decision: unknown;
  }): Promise<FormalAuditorDecisionV0> {
    const decisionSnapshot = boundedFinalizationSnapshotV0<unknown>(input.decision);
    if (decisionSnapshot !== null && typeof decisionSnapshot === "object" && !Array.isArray(decisionSnapshot)) {
      const issues = (decisionSnapshot as { readonly issues?: unknown }).issues;
      if (Array.isArray(issues)) {
        for (const issue of issues) {
          if (issue !== null && typeof issue === "object" && !Array.isArray(issue)) {
            const forbidden = Object.keys(issue).filter((key) => !["id", "kind", "evidence"].includes(key));
            if (forbidden.length > 0) {
              fail("PROJECTION_PERIMETER_VIOLATION", "Formal Auditor provider issue contains audit-only/raw authority fields");
            }
          }
        }
      }
    }
    const parsedDecision = FormalAuditProviderDecisionV0Schema.safeParse(decisionSnapshot);
    if (!parsedDecision.success) {
      fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Auditor decision requires one exact closed provider shape");
    }
    const providerDecision = parsedDecision.data;
    const verified = await this.#verifyFormalAuditorInvocation(input.auditor, false);
    const intent = this.#loadAuditorIntentAuthority(verified.handle.authorityHash);
    const writerProducer = this.#writerProducerBinding(intent.ready);
    const auditorAuthority: AuditorBundleAuthorityV0 = {
      targetAgent: "AUDITOR",
      auditedDraftProducer: writerProducer,
    };
    const issueAuthority: FormalAuditIssueSetAuthorityV1 = {
      auditorEnvelope: intent.auditorBundleEnvelope,
      auditorAgentContextKey: intent.auditorAgentContextKey,
      auditorInvocation: intent.auditorInvocation,
      auditorBundleAuthority: auditorAuthority,
      auditorInvocationIssuanceHash: intent.auditorInvocation.authorityHash,
    };
    const issueSet = buildFormalAuditIssueSetEnvelopeV1(
      {
        schemaVersion: "formal-audit-issue-set-v1",
        auditedDraftIdentityHash: verified.auditedDraft.identityHash,
        auditedDraftContentHash: verified.auditedDraft.identity.draftContentHash,
        executionContextId: verified.invocation.executionContextId,
        writerProducerContextHash: intent.ready.invocation.authorityHash,
        auditorAgentContextId: verified.invocation.agentContextId,
        auditorInvocationHash: verified.invocation.invocationHash,
        auditorBundleHash: verified.invocation.bundleHash,
        issues: providerDecision.issues.map((issue) => ({
          id: issue.id,
          kind: issue.kind,
          auditDetail: {
            text: "Registered safe revision issue.",
            sourceSpanIds: [FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0],
            projectionPolicyHash: verified.auditedDraft.content.projectionPolicyHash,
            targetAudience: "AUDITOR" as const,
            derivationId: FORMAL_AUDIT_DETAIL_DERIVATION_ID_V0,
          },
          evidence: [{
            evidenceSpanId: FORMAL_AUDIT_EVIDENCE_SPAN_ID_V0,
            startUtf8Byte: issue.evidence.startUtf8Byte,
            endUtf8Byte: issue.evidence.endUtf8Byte,
            contentHash: sha256Utf8(
              Buffer.from(intent.writerDraft, "utf8")
                .subarray(issue.evidence.startUtf8Byte, issue.evidence.endUtf8Byte)
                .toString("utf8"),
            ),
          }],
        })),
      },
      issueAuthority,
      intent.readyAuthority.snapshot.projectionAuditSnapshot,
      intent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const resultAuthority: FormalAuditorResultAuthorityBlobV0 = {
      schemaVersion: "formal-auditor-result-authority-v0",
      root: intent.root,
      auditorIntentAuthorityHash: verified.handle.authorityHash,
      issueSet,
    };
    const priorResult = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(intent.root, "AUDITOR_RESULT"),
    );
    if (priorResult.state === "PRESENT") {
      const retained = this.#loadAuditorResultAuthority(priorResult.value.authorityHash);
      if (!canonicalEqual(retained, resultAuthority)) {
        fail("CONTRACT_EDGE_MISMATCH", "Formal Auditor provider response conflicts with the canonical durable result");
      }
      return this.#completeFormalAuditorResult(verified, intent, priorResult.value, retained.issueSet);
    }
    expectBlobWrite(this.#dependencies.formalAuditIssueStore.compareAndSetAbsent(issueSet), "Formal Auditor result");
    const resultStage = this.#publishFormalStage(intent.root, "AUDITOR_RESULT", resultAuthority as unknown as JsonValue);
    return this.#completeFormalAuditorResult(verified, intent, resultStage, issueSet);
  }

  async resolveFormalAuditorRoute(
    candidate: FormalAuditorInvocationHandleV0,
  ): Promise<Immutable<ResolvedRoute>> {
    const verified = await this.#verifyFormalAuditorInvocation(candidate, false);
    return resolvedRouteFromFrozenTokenV0(verified.invocation.payload.payload.modelRoute);
  }

  async verifyFormalAuditorInvocation(
    candidate: FormalAuditorInvocationHandleV0,
  ): Promise<VerifiedFormalAuditorInvocationV0> {
    return this.#verifyFormalAuditorInvocation(candidate, true);
  }

  async recoverFormalAuditorResult(input: {
    readonly auditor: FormalAuditorInvocationHandleV0;
  }): Promise<FormalAuditorDecisionV0 | undefined> {
    const verified = await this.#verifyFormalAuditorInvocation(input.auditor, false);
    const intent = this.#loadAuditorIntentAuthority(verified.handle.authorityHash);
    const result = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(intent.root, "AUDITOR_RESULT"),
    );
    if (result.state !== "PRESENT") {
      const keys = this.#dependencies.formalAuditIssueStore.listKeys(undefined, 1_000);
      if (keys.length === 1_000 && this.#dependencies.formalAuditIssueStore.listKeys(keys[999], 1).length !== 0) {
        fail("CONTEXT_WORK_LIMIT", "Formal Auditor result recovery exceeds the bounded issue-set journal");
      }
      const matches: FormalAuditIssueSetEnvelopeV1[] = [];
      for (const key of keys) {
        const read = this.#dependencies.formalAuditIssueStore.read(key);
        if (read.state !== "PRESENT") fail("CONTEXT_HASH_MISMATCH", "Formal Auditor issue-set key became absent during recovery");
        const payload = read.value.payload;
        if (
          payload.auditorInvocationHash !== verified.invocation.invocationHash ||
          payload.auditedDraftIdentityHash !== verified.auditedDraft.identityHash ||
          payload.executionContextId !== verified.invocation.executionContextId ||
          payload.auditorAgentContextId !== verified.invocation.agentContextId ||
          payload.auditorBundleHash !== verified.invocation.bundleHash ||
          payload.writerProducerContextHash !== intent.ready.invocation.authorityHash
        ) continue;
        const exact = this.#verifyRetainedFormalIssueSet(intent, read.value);
        matches.push(FormalAuditIssueSetEnvelopeV1Schema.parse(
          JSON.parse(canonicalJsonStringify(exact as unknown as JsonValue)),
        ));
      }
      if (matches.length === 0) return undefined;
      if (matches.length !== 1) {
        fail("CONTRACT_EDGE_MISMATCH", "Formal Auditor invocation has conflicting durable result candidates");
      }
      const issueSet = matches[0]!;
      const recoveredStage = this.#publishFormalStage(intent.root, "AUDITOR_RESULT", {
        schemaVersion: "formal-auditor-result-authority-v0",
        root: intent.root,
        auditorIntentAuthorityHash: verified.handle.authorityHash,
        issueSet,
      } as unknown as JsonValue);
      return this.#completeFormalAuditorResult(verified, intent, recoveredStage, issueSet);
    }
    const retained = this.#loadAuditorResultAuthority(result.value.authorityHash);
    if (
      retained.auditorIntentAuthorityHash !== verified.handle.authorityHash ||
      !canonicalEqual(retained.root, intent.root)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Auditor durable result is not bound to the exact invocation intent");
    return this.#completeFormalAuditorResult(verified, intent, result.value, retained.issueSet);
  }

  async #completeFormalAuditorResult(
    verified: VerifiedFormalAuditorInvocationV0,
    intent: FormalAuditorIntentAuthorityBlobV0,
    resultStage: Immutable<FormalChainStageRecordV0>,
    issueSet: FormalAuditIssueSetEnvelopeV1,
  ): Promise<FormalAuditorDecisionV0> {
    if (
      resultStage.stage !== "AUDITOR_RESULT" ||
      !canonicalEqual(resultStage.root, intent.root)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Auditor result stage is outside the exact chain root");
    const issueRead = this.#dependencies.formalAuditIssueStore.read(issueSet.issueSetHash);
    if (issueRead.state !== "PRESENT" || !canonicalEqual(issueRead.value, issueSet)) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Auditor durable result lacks its exact issue-set blob");
    }
    const writerProducer = this.#writerProducerBinding(intent.ready);
    const issueAuthority: FormalAuditIssueSetAuthorityV1 = {
      auditorEnvelope: intent.auditorBundleEnvelope,
      auditorAgentContextKey: intent.auditorAgentContextKey,
      auditorInvocation: intent.auditorInvocation,
      auditorBundleAuthority: { targetAgent: "AUDITOR", auditedDraftProducer: writerProducer },
      auditorInvocationIssuanceHash: intent.auditorInvocation.authorityHash,
    };
    const verifiedIssueSet = buildFormalAuditIssueSetEnvelopeV1(
      issueSet.payload,
      issueAuthority,
      intent.readyAuthority.snapshot.projectionAuditSnapshot,
      intent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    if (!canonicalEqual(verifiedIssueSet, issueSet)) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Auditor durable issue set differs from its bound authority");
    }
    if (issueSet.payload.issues.length === 0) {
      const artifactCommit = await this.#finalizeWriterDraftOrThrow({
        ready: intent.ready,
        draft: intent.writerDraft,
      });
      this.#publishFormalStage(intent.root, "COMMITTED", {
        schemaVersion: "formal-chain-committed-authority-v0",
        root: intent.root,
        producerAgent: "WRITER",
        parentDraftHash: null,
        producerContextHash: intent.ready.invocation.authorityHash,
        resultAuthorityHash: resultStage.authorityHash,
        artifactCommit,
      } as unknown as JsonValue);
      return Object.freeze({ status: "WRITER_ACCEPTED", issueSet, artifactCommit });
    }

    const taskSet = projectFormalReviserTaskSetV0({
      issueSet,
      targetDraft: intent.reviserTargetDraft,
      authority: { issueSetAuthority: issueAuthority, targetDraftProducer: writerProducer },
      projectionAuditSnapshot: mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(
        intent.readyAuthority.snapshot.projectionAuditSnapshot,
        "projection audit snapshot",
      ),
      machineTokenAuthorityHash: intent.readyAuthority.snapshot.machineTokenAuthorityHash,
    });
    expectBlobWrite(this.#dependencies.formalReviserTaskStore.compareAndSetAbsent(taskSet), "Formal Reviser task set");
    const reviserAgentContextKey = canonicalClone<AgentContextKey>({
      targetAgent: "REVISER",
      executionContextId: intent.root.executionContextId,
      targetDraftIdentityHash: intent.reviserTargetDraft.identityHash,
      taskSetHash: taskSet.taskSetHash,
    }, "formal Reviser agent context key");
    const reviserAuthority: ReviserBundleAuthorityV0 = {
      targetAgent: "REVISER",
      targetDraft: intent.reviserTargetDraft,
      targetDraftProducer: writerProducer,
      sourceIssueSet: issueSet,
      sourceIssueSetAuthority: issueAuthority,
    };
    const reviserBundleEnvelope = buildAgentBundleEnvelopeV0(
      intent.readyAuthority.snapshot.reviserBundleId,
      reviserAgentContextKey,
      {
        targetAgent: "REVISER",
        payload: {
          schemaVersion: "m1-v0",
          proseContext: intent.readyAuthority.compiled.contexts.proseContext,
          targetDraft: intent.reviserTargetDraft,
          taskSet,
        },
      },
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(intent.readyAuthority.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      reviserAuthority,
      intent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const reviserRoute = assertPostPlanAgentRoute(
      intent.readyAuthority.execution.chapterExecutionContext.postPlanRoutePlan,
      "reviser",
    );
    const reviserInvocation = buildAgentInvocationV0(
      reviserBundleEnvelope,
      reviserAgentContextKey,
      intent.readyAuthority.snapshot.reviserPromptTemplateVersion,
      reviserRoute,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(intent.readyAuthority.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      reviserAuthority,
      intent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const reviserBlob = buildAgentBundleBlobV0(
      reviserBundleEnvelope,
      reviserAgentContextKey,
      mutableTypedClone<AgentBundleProjectionAuditSnapshotV0>(intent.readyAuthority.snapshot.projectionAuditSnapshot, "projection audit snapshot"),
      reviserAuthority,
      intent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    expectBlobWrite(this.#dependencies.bundleStore.compareAndSetAbsent(reviserBlob), "Reviser bundle");
    const reviserIntent: FormalReviserIntentAuthorityBlobV0 = {
      schemaVersion: "formal-reviser-intent-authority-v0",
      root: intent.root,
      auditorResultAuthorityHash: resultStage.authorityHash,
      taskSet,
      reviserAgentContextKey,
      reviserBundleEnvelope,
      reviserInvocation,
    };
    const reviserStage = this.#publishFormalStage(intent.root, "REVISER_INTENT", reviserIntent as unknown as JsonValue);
    return Object.freeze({
      status: "REVISER_READY",
      issueSet,
      reviser: this.#reviserHandle(reviserStage, reviserInvocation.invocationHash),
    });
  }

  async finalizeFormalReviser(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
    readonly draft: string;
  }): Promise<ArtifactCommitResultV0> {
    const verified = await this.#verifyFormalReviserInvocation(input.reviser, false);
    if (typeof input.draft !== "string") fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Reviser draft must be an exact string");
    const reviserIntent = this.#loadReviserIntentAuthority(verified.handle.authorityHash);
    const auditorResult = this.#loadAuditorResultAuthority(reviserIntent.auditorResultAuthorityHash);
    const auditorIntent = this.#loadAuditorIntentAuthority(auditorResult.auditorIntentAuthorityHash);
    const priorResult = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(auditorIntent.root, "REVISER_RESULT"),
    );
    if (priorResult.state === "PRESENT") {
      const retained = this.#loadReviserResultAuthority(priorResult.value.authorityHash);
      this.#verifyReviserResultResolution(retained, verified.targetDraft, verified.invocation.invocationHash, reviserIntent, auditorResult);
      if (
        retained.reviserIntentAuthorityHash !== verified.handle.authorityHash ||
        retained.draft !== input.draft || retained.draftContentHash !== sha256Utf8(input.draft) ||
        retained.parentDraftHash !== sha256Utf8(auditorIntent.writerDraft) ||
        retained.producerContextHash !== verified.invocation.authorityHash ||
        !canonicalEqual(retained.root, auditorIntent.root)
      ) fail("CONTRACT_EDGE_MISMATCH", "Formal Reviser provider response conflicts with the canonical durable result");
      return this.#completeFormalReviserResult(verified, auditorIntent, priorResult.value, retained);
    }
    const resolutionAttestation = buildReviserTaskResolutionAttestationV0({
      issueSet: auditorResult.issueSet,
      taskSet: reviserIntent.taskSet,
      sourceDraft: verified.targetDraft,
      revisedDraft: input.draft,
      reviserInvocationHash: verified.invocation.invocationHash,
    });
    const resultStage = this.#publishFormalStage(auditorIntent.root, "REVISER_RESULT", {
      schemaVersion: "formal-reviser-result-authority-v1",
      root: auditorIntent.root,
      reviserIntentAuthorityHash: verified.handle.authorityHash,
      producerAgent: "REVISER",
      parentDraftHash: sha256Utf8(auditorIntent.writerDraft),
      producerContextHash: verified.invocation.authorityHash,
      draft: input.draft,
      draftContentHash: sha256Utf8(input.draft),
      resolutionAttestation,
    } as unknown as JsonValue);
    const resultAuthority = this.#loadReviserResultAuthority(resultStage.authorityHash);
    return this.#completeFormalReviserResult(verified, auditorIntent, resultStage, resultAuthority);
  }

  async readFormalReviserResultDraft(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
  }): Promise<string | undefined> {
    const verified = await this.#verifyFormalReviserInvocation(input.reviser, false);
    const reviserIntent = this.#loadReviserIntentAuthority(verified.handle.authorityHash);
    const auditorResult = this.#loadAuditorResultAuthority(reviserIntent.auditorResultAuthorityHash);
    const auditorIntent = this.#loadAuditorIntentAuthority(auditorResult.auditorIntentAuthorityHash);
    const result = this.#dependencies.formalChainStageStore.read(
      formalChainStageSlotHashV0(auditorIntent.root, "REVISER_RESULT"),
    );
    if (result.state !== "PRESENT") {
      const keys = this.#dependencies.formalChainAuthorityStore.listKeys(undefined, 1_000);
      if (keys.length === 1_000 && this.#dependencies.formalChainAuthorityStore.listKeys(keys[999], 1).length !== 0) {
        fail("CONTEXT_WORK_LIMIT", "Formal Reviser result recovery exceeds the bounded authority journal");
      }
      const matches: FormalReviserResultAuthorityBlobV1[] = [];
      for (const key of keys) {
        const read = this.#dependencies.formalChainAuthorityStore.read(key);
        if (read.state !== "PRESENT") fail("CONTEXT_HASH_MISMATCH", "Formal Reviser authority key became absent during recovery");
        if (
          read.value === null || typeof read.value !== "object" || Array.isArray(read.value) ||
          (read.value as { readonly schemaVersion?: unknown }).schemaVersion !== "formal-reviser-result-authority-v1"
        ) continue;
        const candidate = this.#loadReviserResultAuthority(key);
        if (
          candidate.reviserIntentAuthorityHash !== verified.handle.authorityHash ||
          candidate.parentDraftHash !== sha256Utf8(auditorIntent.writerDraft) ||
          candidate.producerContextHash !== verified.invocation.authorityHash ||
          !canonicalEqual(candidate.root, auditorIntent.root)
        ) continue;
        this.#verifyReviserResultResolution(
          candidate,
          verified.targetDraft,
          verified.invocation.invocationHash,
          reviserIntent,
          auditorResult,
        );
        matches.push(candidate);
      }
      if (matches.length === 0) return undefined;
      if (matches.length !== 1) {
        fail("CONTRACT_EDGE_MISMATCH", "Formal Reviser invocation has conflicting durable result candidates");
      }
      const retained = matches[0]!;
      this.#publishFormalStage(auditorIntent.root, "REVISER_RESULT", retained as unknown as JsonValue);
      return retained.draft;
    }
    const retained = this.#loadReviserResultAuthority(result.value.authorityHash);
    this.#verifyReviserResultResolution(retained, verified.targetDraft, verified.invocation.invocationHash, reviserIntent, auditorResult);
    if (
      retained.reviserIntentAuthorityHash !== verified.handle.authorityHash ||
      retained.parentDraftHash !== sha256Utf8(auditorIntent.writerDraft) ||
      retained.producerContextHash !== verified.invocation.authorityHash ||
      !canonicalEqual(retained.root, auditorIntent.root)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser durable result is not bound to the exact invocation intent");
    return retained.draft;
  }

  async resolveFormalReviserRoute(
    candidate: FormalReviserInvocationHandleV0,
  ): Promise<Immutable<ResolvedRoute>> {
    const verified = await this.#verifyFormalReviserInvocation(candidate, false);
    return resolvedRouteFromFrozenTokenV0(verified.invocation.payload.payload.modelRoute);
  }

  async verifyFormalReviserInvocation(
    candidate: FormalReviserInvocationHandleV0,
  ): Promise<VerifiedFormalReviserInvocationV0> {
    return this.#verifyFormalReviserInvocation(candidate, true);
  }

  async #completeFormalReviserResult(
    verified: VerifiedFormalReviserInvocationV0,
    auditorIntent: FormalAuditorIntentAuthorityBlobV0,
    resultStage: Immutable<FormalChainStageRecordV0>,
    resultAuthority: FormalReviserResultAuthorityBlobV1,
  ): Promise<ArtifactCommitResultV0> {
    if (
      resultStage.stage !== "REVISER_RESULT" ||
      resultStage.authorityHash !== sha256CanonicalJson(resultAuthority as unknown as JsonValue) ||
      !canonicalEqual(resultStage.root, auditorIntent.root)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser result stage is outside the exact chain root");
    const artifactCommit = await this.#finalizeReviserDraftOrThrow({
      readyAuthority: auditorIntent.readyAuthority,
      reviser: verified,
      writerDraft: auditorIntent.writerDraft,
      draft: resultAuthority.draft,
      formalChainAuthorityHash: resultStage.authorityHash,
    });
    this.#publishFormalStage(auditorIntent.root, "COMMITTED", {
      schemaVersion: "formal-chain-committed-authority-v0",
      root: auditorIntent.root,
      producerAgent: "REVISER",
      parentDraftHash: sha256Utf8(auditorIntent.writerDraft),
      producerContextHash: verified.invocation.authorityHash,
      resultAuthorityHash: resultStage.authorityHash,
      artifactCommit,
    } as unknown as JsonValue);
    return artifactCommit;
  }

  #writerPublicationAuthorityFromAuditorIntent(
    auditorIntent: FormalAuditorIntentAuthorityBlobV0,
  ): ArtifactCommitPublicationAuthorityV0 {
    const ready = auditorIntent.ready;
    const snapshot = auditorIntent.readyAuthority.snapshot;
    const candidates = ready.validationContext.payload.disclosurePolicies.map((policy) =>
      snapshot.compileInput.readerDisclosureStates.find((candidate) => candidate.payload.factId === policy.factId));
    if (candidates.some((candidate) => candidate === undefined)) {
      return fail("DISCLOSURE_COVERAGE_UNAVAILABLE", "Recovered Writer publication lacks disclosure reader state");
    }
    const manuscriptSnapshotRevision = candidates[0]?.payload.manuscriptSnapshotRevision
      ?? snapshot.repeatableReadBases.manuscriptSnapshotRevision;
    if (candidates.some((candidate) => !canonicalEqual(candidate!.payload.manuscriptSnapshotRevision, manuscriptSnapshotRevision))) {
      return fail("DELTA_ATTESTATION_STALE", "Recovered Writer publication has mixed manuscript bases");
    }
    const sourceDependency = snapshot.codexEntryPin === undefined ? null : {
      authority: "codex-store-entry-v0" as const,
      artifactId: snapshot.codexEntryPin.entryId,
      revision: `v${snapshot.codexEntryPin.version}`,
      contentHash: snapshot.codexEntryPin.entryHash,
    };
    const retainedReadyAuthority = {
      schemaVersion: "artifact-publication-authority-v2" as const,
      executionContextId: ready.result.executionContextId,
      compilationKey: ready.result.compilationKey,
      compilationKeyHash: ready.result.compilationKeyHash,
      manuscriptSnapshotRevision,
      sourceDependency,
      invocationAuthorityHash: ready.invocation.authorityHash,
      validationContextHash: ready.validationContext.validationSubjectHash,
      validationPlanHash: ready.validationPlan.validationPlanHash,
      writerAgentContextId: ready.readyManifest.writerAgentContextId,
      machineTokenAuthorityHash: ready.readyManifest.machineTokenAuthorityHash,
      bundleHash: ready.readyManifest.bundleHash,
    };
    return deepFreeze({
      executionContextId: ready.result.executionContextId,
      invocationAuthorityHash: ready.invocation.authorityHash,
      writerInvocationHash: ready.invocation.invocationHash,
      draftContentHash: sha256Utf8(auditorIntent.writerDraft),
      ...(sourceDependency === null ? {} : { sourceDependency }),
      chapterSpecRevision: snapshot.compileInput.expectedChapterSpecRevision,
      manuscriptSnapshotRevision,
      retainedReadyAuthority,
    });
  }

  formalReviserPublicationAuthority(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
    readonly draft: string;
  }): ArtifactCommitPublicationAuthorityV3 {
    return this.#formalReviserPublicationAuthority(input, false);
  }

  #formalReviserPublicationAuthority(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
    readonly draft: string;
  }, allowLegacyV0WithoutCommittedStage: boolean): ArtifactCommitPublicationAuthorityV3 {
      if (typeof input.draft !== "string") return fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Reviser publication draft must be an exact string");
      const handle = canonicalClone<FormalReviserInvocationHandleV0>(input.reviser, "formal Reviser publication handle");
      if (handle.schemaVersion !== "formal-reviser-invocation-handle-v0" || handle.stageSlotHash !== formalChainStageSlotHashV0(handle.root, "REVISER_INTENT")) return fail("CONTEXT_HASH_MISMATCH", "Formal Reviser publication handle is stale");
      const intentStage = this.#dependencies.formalChainStageStore.read(handle.stageSlotHash);
      if (intentStage.state !== "PRESENT" || intentStage.value.authorityHash !== handle.authorityHash || intentStage.value.stage !== "REVISER_INTENT") return fail("CONTEXT_HASH_MISMATCH", "Formal Reviser publication intent is stale");
      const reviserIntent = this.#loadReviserIntentAuthority(handle.authorityHash);
      if (reviserIntent.reviserInvocation.invocationHash !== handle.invocationHash) return fail("CONTEXT_HASH_MISMATCH", "Formal Reviser publication invocation is stale");
      const auditorResult = this.#loadAuditorResultAuthority(reviserIntent.auditorResultAuthorityHash);
      const auditorIntent = this.#loadAuditorIntentAuthority(auditorResult.auditorIntentAuthorityHash);
      const resultSlot = formalChainStageSlotHashV0(handle.root, "REVISER_RESULT");
      const resultStage = this.#dependencies.formalChainStageStore.read(resultSlot);
      if (resultStage.state !== "PRESENT" || resultStage.value.stage !== "REVISER_RESULT" || !canonicalEqual(resultStage.value.root, handle.root)) return fail("CONTEXT_HASH_MISMATCH", "Formal Reviser publication result is unavailable");
      const retainedCommittedStage = this.#dependencies.formalChainStageStore.read(
        formalChainStageSlotHashV0(handle.root, "COMMITTED"),
      );
      const result = this.#loadCommittedReviserResultAuthority(
        resultStage.value.authorityHash,
        retainedCommittedStage.state === "PRESENT"
          ? { root: handle.root, resultStage: resultStage.value, committedStage: retainedCommittedStage.value }
          : allowLegacyV0WithoutCommittedStage
            ? { root: handle.root, resultStage: resultStage.value }
            : undefined,
      );
      if (result.schemaVersion === "formal-reviser-result-authority-v1") {
        this.#verifyReviserResultResolution(
          result,
          auditorIntent.reviserTargetDraft,
          reviserIntent.reviserInvocation.invocationHash,
          reviserIntent,
          auditorResult,
        );
      } else {
        if (
          !allowLegacyV0WithoutCommittedStage &&
          (retainedCommittedStage.state !== "PRESENT" || retainedCommittedStage.value.stage !== "COMMITTED")
        ) {
          return fail("CONTEXT_HASH_MISMATCH", "Historical formal Reviser v0 publication authority is not read-only COMMITTED state");
        }
        if (retainedCommittedStage.state === "PRESENT") {
          const committed = this.#loadCommittedAuthority(retainedCommittedStage.value.authorityHash);
          if (committed.producerAgent !== "REVISER" || committed.resultAuthorityHash !== resultStage.value.authorityHash) {
            return fail("CONTEXT_HASH_MISMATCH", "Historical formal Reviser v0 publication authority is cross-spliced");
          }
        }
      }
      if (
        result.reviserIntentAuthorityHash !== handle.authorityHash || result.draft !== input.draft ||
        result.draftContentHash !== sha256Utf8(input.draft) || result.parentDraftHash !== sha256Utf8(auditorIntent.writerDraft) ||
        result.producerContextHash !== reviserIntent.reviserInvocation.authorityHash
      ) return fail("CONTEXT_HASH_MISMATCH", "Formal Reviser publication result is stale");
      const candidates = auditorIntent.ready.validationContext.payload.disclosurePolicies.map((policy) =>
        auditorIntent.readyAuthority.snapshot.compileInput.readerDisclosureStates.find((candidate) => candidate.payload.factId === policy.factId));
      if (candidates.some((candidate) => candidate === undefined)) return fail("DISCLOSURE_COVERAGE_UNAVAILABLE", "Formal Reviser publication lacks disclosure reader state");
      const manuscriptSnapshotRevision = candidates[0]?.payload.manuscriptSnapshotRevision
        ?? auditorIntent.readyAuthority.snapshot.repeatableReadBases.manuscriptSnapshotRevision;
      if (candidates.some((candidate) => !canonicalEqual(candidate!.payload.manuscriptSnapshotRevision, manuscriptSnapshotRevision))) return fail("DELTA_ATTESTATION_STALE", "Formal Reviser publication has mixed manuscript bases");
      const sourceDependency = auditorIntent.readyAuthority.snapshot.codexEntryPin === undefined ? null : {
        authority: "codex-store-entry-v0" as const,
        artifactId: auditorIntent.readyAuthority.snapshot.codexEntryPin.entryId,
        revision: `v${auditorIntent.readyAuthority.snapshot.codexEntryPin.version}`,
        contentHash: auditorIntent.readyAuthority.snapshot.codexEntryPin.entryHash,
      };
      const retainedReadyAuthority = {
        schemaVersion: "artifact-publication-authority-v2" as const,
        executionContextId: auditorIntent.ready.result.executionContextId,
        compilationKey: auditorIntent.ready.result.compilationKey,
        compilationKeyHash: auditorIntent.ready.result.compilationKeyHash,
        manuscriptSnapshotRevision,
        sourceDependency,
        invocationAuthorityHash: auditorIntent.ready.invocation.authorityHash,
        validationContextHash: auditorIntent.ready.validationContext.validationSubjectHash,
        validationPlanHash: auditorIntent.ready.validationPlan.validationPlanHash,
        writerAgentContextId: auditorIntent.ready.readyManifest.writerAgentContextId,
        machineTokenAuthorityHash: auditorIntent.ready.readyManifest.machineTokenAuthorityHash,
        bundleHash: auditorIntent.ready.readyManifest.bundleHash,
      };
      const finalPublicationAuthority = {
        ...retainedReadyAuthority,
        schemaVersion: "artifact-publication-authority-v3" as const,
        producerAgent: "REVISER" as const,
        parentDraftHash: result.parentDraftHash,
        producerBundleHash: reviserIntent.reviserInvocation.bundleHash,
        producerAgentContextId: reviserIntent.reviserInvocation.agentContextId,
        producerContextHash: reviserIntent.reviserInvocation.authorityHash,
        formalChainAuthorityHash: resultStage.value.authorityHash,
      };
      const expected: ArtifactCommitPublicationAuthorityV3 = {
        executionContextId: handle.root.executionContextId,
        invocationAuthorityHash: auditorIntent.ready.invocation.authorityHash,
        producerInvocationHash: reviserIntent.reviserInvocation.invocationHash,
        producerAgent: "REVISER",
        parentDraftHash: result.parentDraftHash,
        producerBundleHash: reviserIntent.reviserInvocation.bundleHash,
        producerAgentContextId: reviserIntent.reviserInvocation.agentContextId,
        formalChainAuthorityHash: resultStage.value.authorityHash,
        draftContentHash: result.draftContentHash,
        ...(sourceDependency === null ? {} : { sourceDependency }),
        chapterSpecRevision: auditorIntent.readyAuthority.snapshot.compileInput.expectedChapterSpecRevision,
        manuscriptSnapshotRevision,
        retainedReadyAuthority,
        finalPublicationAuthority,
      };
      return deepFreeze(expected);
  }

  isFormalReviserPublicationAuthority(input: {
    readonly reviser: FormalReviserInvocationHandleV0;
    readonly draft: string;
    readonly authority: ArtifactCommitPublicationAuthorityV3;
  }): boolean {
    try {
      return canonicalEqual(this.formalReviserPublicationAuthority(input), input.authority);
    } catch {
      return false;
    }
  }

  async #finalizeReviserDraftOrThrow(input: {
    readonly readyAuthority: ReadyWriterAuthorityV0;
    readonly reviser: VerifiedFormalReviserInvocationV0;
    readonly writerDraft: string;
    readonly draft: string;
    readonly formalChainAuthorityHash: Sha256;
  }): Promise<CommittedArtifactReceiptV0> {
    if (this.#artifactCommitPersistence === undefined) return fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Reviser finalization store is unavailable");
    const ready = await this.verifyReadyArtifacts(input.readyAuthority);
    this.#readyAuthorities.set(ready.result.executionContextId, input.readyAuthority);
    if (ready.validationContext.payload.canonicalAtoms.length > 1) {
      return fail("UNSUPPORTED_CANON_CONSTRAINT", "V0 production finalization supports at most one canonical scalar atom");
    }
    const readyAuthority = this.#readyAuthorities.get(ready.result.executionContextId);
    if (readyAuthority === undefined) return fail("CONTEXT_HASH_MISMATCH", "Formal Reviser retained Writer READY authority is unavailable");
    const draftHash = sha256Utf8(input.draft);
    const parentDraftHash = sha256Utf8(input.writerDraft);
    const sourceDependency = readyAuthority.snapshot.codexEntryPin === undefined ? null : {
      authority: "codex-store-entry-v0" as const,
      artifactId: readyAuthority.snapshot.codexEntryPin.entryId,
      revision: `v${readyAuthority.snapshot.codexEntryPin.version}`,
      contentHash: readyAuthority.snapshot.codexEntryPin.entryHash,
    };
    const disclosureCandidates = ready.validationContext.payload.disclosurePolicies.map((policy) => {
      const readerState = readyAuthority.snapshot.compileInput.readerDisclosureStates.find(
        (candidate) => candidate.payload.factId === policy.factId,
      );
      if (readerState === undefined) return fail("DISCLOSURE_COVERAGE_UNAVAILABLE", "Frozen scalar disclosure policy lacks its exact pinned reader state");
      return { factId: policy.factId, readerState };
    });
    const disclosureManuscriptRevision = disclosureCandidates[0]?.readerState.payload.manuscriptSnapshotRevision
      ?? readyAuthority.snapshot.repeatableReadBases.manuscriptSnapshotRevision;
    if (disclosureCandidates.some((candidate) => !canonicalEqual(candidate.readerState.payload.manuscriptSnapshotRevision, disclosureManuscriptRevision))) {
      return fail("DELTA_ATTESTATION_STALE", "Scalar disclosure candidates do not share one retained manuscript base");
    }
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
    const finalPublicationAuthority = Object.freeze({
      ...retainedReadyAuthority,
      schemaVersion: "artifact-publication-authority-v3" as const,
      producerAgent: "REVISER" as const,
      parentDraftHash,
      producerBundleHash: input.reviser.invocation.bundleHash,
      producerAgentContextId: input.reviser.invocation.agentContextId,
      producerContextHash: input.reviser.invocation.authorityHash,
      formalChainAuthorityHash: input.formalChainAuthorityHash,
    });
    const artifactId = `reviser-artifact:${sha256CanonicalJson({
      executionContextId: ready.result.executionContextId,
      draftContentHash: draftHash,
      producerAgent: "REVISER",
      parentDraftHash,
      producerBundleHash: input.reviser.invocation.bundleHash,
      producerAgentContextId: input.reviser.invocation.agentContextId,
      producerContextHash: input.reviser.invocation.authorityHash,
      formalChainAuthorityHash: input.formalChainAuthorityHash,
    })}`;
    const boundDraftIdentity = {
      artifactId,
      draftContentHash: draftHash,
      executionContextId: ready.result.executionContextId,
      sourceBundleHash: input.reviser.invocation.bundleHash,
      sourceAgentContextId: input.reviser.invocation.agentContextId,
      producerContextHash: input.reviser.invocation.authorityHash,
    };
    const scalarEvidence = ready.validationContext.payload.canonicalAtoms.length === 1
      ? evaluateScalarDraftEvidenceV0(ready.validationContext.payload, input.draft)
      : undefined;
    const results = this.#executeFrozenValidators(ready, input.draft);
    const completions = ready.validationPlan.payload.requiredValidators.map((validator) => {
      const result = results.find((candidate) => candidate.payload.validatorId === validator.validatorId);
      if (result === undefined) return fail("VALIDATOR_COMPLETION_MISMATCH", "Reviser validator completion lacks its exact result");
      return {
        ...validator,
        validationPlanHash: ready.validationPlan.validationPlanHash,
        artifactId,
        draftContentHash: draftHash,
        bundleHash: input.reviser.invocation.bundleHash,
        agentContextId: input.reviser.invocation.agentContextId,
        producerContextHash: input.reviser.invocation.authorityHash,
        resultPayloadHash: result.resultPayloadHash,
      };
    });
    const validationAuthority = mutableTypedClone<ValidationAttestationAuthorityV0>({
      validationContext: ready.validationContext,
      supportRegistry: readyAuthority.snapshot.compileInput.validationSupportRegistry,
      expectedSupportRegistryHash: readyAuthority.snapshot.compileInput.expectedValidationSupportRegistryHash,
      eventOrderAuthority: readyAuthority.snapshot.compileInput.eventOrder,
      expectedEventOrderRevision: readyAuthority.snapshot.compileInput.eventOrder.revision,
      validationPlan: ready.validationPlan,
      boundDraftIdentity,
      completions,
      results,
      expectedValidationPolicyVersion: readyAuthority.snapshot.runProtocolFence.validationPolicyVersion,
    }, "Reviser validation authority");
    const validationAttestation = buildValidationAttestationV0(
      `validation-attestation:${sha256CanonicalJson({ artifactId, draftHash, validationPlanHash: ready.validationPlan.validationPlanHash })}`,
      validationAuthority,
    );
    const candidateSet = buildDisclosureCandidateFactSetEnvelopeV0({
      manuscriptSnapshotRevision: disclosureManuscriptRevision,
      candidates: disclosureCandidates,
    });
    const claimEvidence = disclosureCandidates.length === 0
      ? undefined
      : extractScalarDraftClaimEvidenceV0(ready.validationContext.payload, input.draft, scalarEvidence);
    const evidenceSpanRefs = claimEvidence === undefined ? [] : [{
      authority: "reviser-draft-scalar-claim-v0",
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
    const extractorVersion = disclosureCandidates.length === 0
      ? "empty-disclosure-extractor-v0"
      : "scalar-claim-disclosure-extractor-v0";
    const deltaSet = buildDisclosureDeltaSetEnvelopeV0({
      artifactId,
      draftContentHash: draftHash,
      manuscriptSnapshotRevision: disclosureManuscriptRevision,
      deltas,
      candidateFactSetHash: candidateSet.candidateFactSetHash,
      evidenceSetHash: evidenceSet.evidenceSetHash,
      extractionPolicyVersion: extractorVersion,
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
      expectedExtractorVersion: extractorVersion,
      expectedDisclosureReducerVersion: "disclosure-reducer-v0",
    }, "Reviser disclosure authority");
    const disclosureDeltaAttestation = buildDisclosureDeltaAttestationV0(disclosureAuthority);
    const publicationAuthority: ArtifactCommitPublicationAuthorityV3 = Object.freeze({
      executionContextId: ready.result.executionContextId,
      invocationAuthorityHash: ready.invocation.authorityHash,
      producerInvocationHash: input.reviser.invocation.invocationHash,
      producerAgent: "REVISER",
      parentDraftHash,
      producerBundleHash: input.reviser.invocation.bundleHash,
      producerAgentContextId: input.reviser.invocation.agentContextId,
      formalChainAuthorityHash: input.formalChainAuthorityHash,
      draftContentHash: draftHash,
      ...(ready.sourceDependency === undefined ? {} : { sourceDependency: ready.sourceDependency }),
      chapterSpecRevision: readyAuthority.snapshot.compileInput.expectedChapterSpecRevision,
      manuscriptSnapshotRevision: disclosureManuscriptRevision,
      retainedReadyAuthority,
      finalPublicationAuthority,
    });
    return this.#dependencies.commitUnderSourcePublicationFence(readyAuthority.snapshot, () =>
      commitArtifactForRuntimeV3(this.#artifactCommitPersistence!, this, publicationAuthority, {
        artifactId,
        chapterSpecArtifactId: readyAuthority.snapshot.compileInput.chapterSpec.artifactId,
        chapterSpecRevision: readyAuthority.snapshot.compileInput.expectedChapterSpecRevision,
        manuscriptSnapshotRevision: disclosureManuscriptRevision,
        chapterNumber: readyAuthority.compiled.routeSignals.chapterNumber,
        ...(sourceDependency === null ? {} : { sourceDependency }),
        draft: input.draft,
        boundDraftIdentity,
        producerAgent: "REVISER",
        parentDraftHash,
        producerInvocation: {
          invocationHash: input.reviser.invocation.invocationHash,
          authorityHash: input.reviser.invocation.authorityHash,
          bundleHash: input.reviser.invocation.bundleHash,
          agentContextId: input.reviser.invocation.agentContextId,
          executionContextId: input.reviser.invocation.executionContextId,
          targetAgent: "REVISER",
          frozenToolCount: 0,
        },
        formalChainAuthorityHash: input.formalChainAuthorityHash,
        validationContextHash: ready.validationContext.validationSubjectHash,
        validationPlanHash: ready.validationPlan.validationPlanHash,
        validationAttestation,
        validationAuthority,
        disclosureDeltaAttestation,
        disclosureAuthority,
        expectedCommitPolicyVersion: "artifact-commit-policy-v0",
        publicationAuthority: finalPublicationAuthority,
      }),
    );
  }

  #executeFrozenValidators(
    ready: VerifiedReadyWriterContextV0,
    draft: string,
  ): readonly Immutable<ValidatorResultEnvelopeV0>[] {
    const scalarEvidence = ready.validationContext.payload.canonicalAtoms.length === 1
      ? evaluateScalarDraftEvidenceV0(ready.validationContext.payload, draft)
      : undefined;
    const results = ready.validationPlan.payload.requiredValidators.map((validator) => {
      const execution = executeImmutableValidatorV0(validator, ready.validationContext.payload, draft, scalarEvidence);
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
      fail(parsedCode.success ? parsedCode.data : "INCOMPLETE_CONTEXT_CONTRACT", "Formal draft validation blocked the next authority stage");
    }
    return Object.freeze(results);
  }

  #writerProducerBinding(ready: VerifiedReadyWriterContextV0): DraftProducerBindingV0 {
    return {
      sourceEnvelope: ready.bundleEnvelope,
      sourceAgentContextKey: ready.agentContextKey,
      sourceInvocation: ready.invocation,
      sourceBundleAuthority: { targetAgent: "WRITER" },
      expectedProducerContextIssuanceHash: ready.invocation.authorityHash,
    };
  }

  #publishFormalStage(
    root: Immutable<FormalChainRootV0>,
    stageName: FormalChainStageRecordV0["stage"],
    authorityCandidate: JsonValue,
  ): Immutable<FormalChainStageRecordV0> {
    const authority = canonicalClone<JsonValue>(authorityCandidate, `${stageName} authority`);
    expectBlobWrite(this.#dependencies.formalChainAuthorityStore.compareAndSetAbsent(authority), `${stageName} authority`);
    const stage = buildFormalChainStageRecordV0({ root, stage: stageName, authority });
    const outcome = this.#dependencies.formalChainStageStore.compareAndSetAbsent(stage);
    if (outcome.status === "CONFLICT" || !canonicalEqual(outcome.current, stage)) {
      fail("CONTRACT_EDGE_MISMATCH", `${stageName} durable stage conflicts with a prior canonical result`);
    }
    return outcome.current;
  }

  #readFormalAuthority(hash: Sha256): JsonValue {
    const result = this.#dependencies.formalChainAuthorityStore.read(hash);
    if (result.state !== "PRESENT" || sha256CanonicalJson(result.value) !== hash) {
      fail("CONTEXT_HASH_MISMATCH", "Formal chain authority blob is missing or stale");
    }
    return result.value;
  }

  #assertFormalRootPointer(
    pointer: FormalChainRootPointerV0,
    intent: FormalAuditorIntentAuthorityBlobV0,
  ): void {
    if (
      !canonicalEqual(pointer.root, intent.root) ||
      !canonicalEqual(pointer.chapterSpecRevision, intent.ready.result.compilationKey.chapterSpecRevision) ||
      pointer.compilationKeyHash !== intent.ready.result.compilationKeyHash ||
      pointer.readyManifestHash !== sha256CanonicalJson(intent.ready.readyManifest as unknown as JsonValue) ||
      pointer.auditorIntentAuthorityHash !== sha256CanonicalJson(intent as unknown as JsonValue)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal root pointer differs from the retained READY Auditor intent");
  }

  #verifyRetainedFormalIssueSet(
    intent: FormalAuditorIntentAuthorityBlobV0,
    candidate: unknown,
  ): FormalAuditIssueSetEnvelopeV1 {
    let decoded: unknown;
    try { decoded = JSON.parse(canonicalJsonStringify(candidate as JsonValue)); }
    catch { return fail("CONTEXT_HASH_MISMATCH", "Formal Auditor retained issue set is not canonical JSON"); }
    const parsed = FormalAuditIssueSetEnvelopeV1Schema.safeParse(decoded);
    if (!parsed.success || !canonicalEqual(parsed.data, candidate)) {
      return fail("CONTEXT_HASH_MISMATCH", "Formal Auditor retained issue set requires exact no-repair data");
    }
    const writerProducer = this.#writerProducerBinding(intent.ready);
    const authority: FormalAuditIssueSetAuthorityV1 = {
      auditorEnvelope: intent.auditorBundleEnvelope,
      auditorAgentContextKey: intent.auditorAgentContextKey,
      auditorInvocation: intent.auditorInvocation,
      auditorBundleAuthority: { targetAgent: "AUDITOR", auditedDraftProducer: writerProducer },
      auditorInvocationIssuanceHash: intent.auditorInvocation.authorityHash,
    };
    const verified = buildFormalAuditIssueSetEnvelopeV1(
      parsed.data.payload,
      authority,
      intent.readyAuthority.snapshot.projectionAuditSnapshot,
      intent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const read = this.#dependencies.formalAuditIssueStore.read(verified.issueSetHash);
    if (read.state !== "PRESENT" || !canonicalEqual(read.value, verified) || !canonicalEqual(verified, parsed.data)) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Auditor result lacks its exact verified issue-set blob");
    }
    return verified;
  }

  #loadCommittedAuthority(hash: Sha256): FormalChainCommittedAuthorityBlobV0 {
    const value = this.#readFormalAuthority(hash);
    const record = value as { readonly [key: string]: JsonValue };
    if (
      value === null || Array.isArray(value) || typeof value !== "object" ||
      Object.keys(value).sort().join("|") !== "artifactCommit|parentDraftHash|producerAgent|producerContextHash|resultAuthorityHash|root|schemaVersion" ||
      record.schemaVersion !== "formal-chain-committed-authority-v0" ||
      (record.producerAgent !== "WRITER" && record.producerAgent !== "REVISER")
    ) fail("CONTEXT_HASH_MISMATCH", "Formal COMMITTED authority has an invalid exact shape");
    return value as unknown as FormalChainCommittedAuthorityBlobV0;
  }

  #loadAuditorIntentAuthority(hash: Sha256): FormalAuditorIntentAuthorityBlobV0 {
    const value = this.#readFormalAuthority(hash);
    const record = value as { readonly [key: string]: JsonValue };
    if (
      value === null || Array.isArray(value) || typeof value !== "object" ||
      Object.keys(value).sort().join("|") !== "auditedDraft|auditorAgentContextKey|auditorBundleEnvelope|auditorInvocation|ready|readyAuthority|reviserTargetDraft|root|schemaVersion|writerDraft|writerValidatorResults" ||
      record.schemaVersion !== "formal-auditor-intent-authority-v0"
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Auditor intent authority has an invalid exact shape");
    return value as unknown as FormalAuditorIntentAuthorityBlobV0;
  }

  #loadAuditorResultAuthority(hash: Sha256): FormalAuditorResultAuthorityBlobV0 {
    const value = this.#readFormalAuthority(hash);
    const record = value as { readonly [key: string]: JsonValue };
    if (
      value === null || Array.isArray(value) || typeof value !== "object" ||
      Object.keys(value).sort().join("|") !== "auditorIntentAuthorityHash|issueSet|root|schemaVersion" ||
      record.schemaVersion !== "formal-auditor-result-authority-v0"
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Auditor result authority has an invalid exact shape");
    return value as unknown as FormalAuditorResultAuthorityBlobV0;
  }

  #loadReviserIntentAuthority(hash: Sha256): FormalReviserIntentAuthorityBlobV0 {
    const value = this.#readFormalAuthority(hash);
    const record = value as { readonly [key: string]: JsonValue };
    if (
      value === null || Array.isArray(value) || typeof value !== "object" ||
      Object.keys(value).sort().join("|") !== "auditorResultAuthorityHash|reviserAgentContextKey|reviserBundleEnvelope|reviserInvocation|root|schemaVersion|taskSet" ||
      record.schemaVersion !== "formal-reviser-intent-authority-v0"
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser intent authority has an invalid exact shape");
    return value as unknown as FormalReviserIntentAuthorityBlobV0;
  }

  #loadReviserResultAuthority(hash: Sha256): FormalReviserResultAuthorityBlobV1 {
    const value = this.#readFormalAuthority(hash);
    const record = value as { readonly [key: string]: JsonValue };
    if (
      value === null || Array.isArray(value) || typeof value !== "object" ||
      Object.keys(value).sort().join("|") !== "draft|draftContentHash|parentDraftHash|producerAgent|producerContextHash|resolutionAttestation|reviserIntentAuthorityHash|root|schemaVersion" ||
      record.schemaVersion !== "formal-reviser-result-authority-v1" || record.producerAgent !== "REVISER" ||
      typeof record.draft !== "string"
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser result authority has an invalid exact shape");
    const result = value as unknown as FormalReviserResultAuthorityBlobV1;
    if (sha256Utf8(result.draft) !== result.draftContentHash) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser result draft hash is stale");
    ReviserTaskResolutionAttestationV0Schema.parse(result.resolutionAttestation);
    return result;
  }

  #loadCommittedReviserResultAuthority(
    hash: Sha256,
    legacyOrigin?: Readonly<{
      root: FormalChainRootV0;
      resultStage: FormalChainStageRecordV0;
      committedStage?: FormalChainStageRecordV0;
    }>,
  ): FormalReviserResultAuthorityBlobV0 | FormalReviserResultAuthorityBlobV1 {
    const value = this.#readFormalAuthority(hash);
    const schemaVersion = value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as { readonly schemaVersion?: unknown }).schemaVersion
      : undefined;
    if (schemaVersion === "formal-reviser-result-authority-v1") {
      return this.#loadReviserResultAuthority(hash);
    }
    if (legacyOrigin === undefined) {
      fail("CONTEXT_HASH_MISMATCH", "Historical formal Reviser result lacks its exact legacy COMMITTED origin");
    }
    if (legacyOrigin.committedStage === undefined) {
      this.#assertLegacyPendingReviserV0({ root: legacyOrigin.root, resultStage: legacyOrigin.resultStage });
    } else {
      this.#assertLegacyCommittedReviserV0({
        root: legacyOrigin.root,
        resultStage: legacyOrigin.resultStage,
        committedStage: legacyOrigin.committedStage,
      });
    }
    const record = value as { readonly [key: string]: JsonValue };
    if (
      value === null || Array.isArray(value) || typeof value !== "object" ||
      Object.keys(value).sort().join("|") !== "draft|draftContentHash|parentDraftHash|producerAgent|producerContextHash|reviserIntentAuthorityHash|root|schemaVersion" ||
      record.schemaVersion !== "formal-reviser-result-authority-v0" || record.producerAgent !== "REVISER" ||
      typeof record.draft !== "string"
    ) fail("CONTEXT_HASH_MISMATCH", "Historical formal Reviser result authority has an invalid exact shape");
    const result = value as unknown as FormalReviserResultAuthorityBlobV0;
    if (sha256Utf8(result.draft) !== result.draftContentHash) {
      fail("CONTEXT_HASH_MISMATCH", "Historical formal Reviser result draft hash is stale");
    }
    return result;
  }

  #verifyReviserResultResolution(
    result: FormalReviserResultAuthorityBlobV1,
    targetDraft: BoundDraftInput<"PROSE_GENERATOR">,
    reviserInvocationHash: Sha256,
    reviserIntent: FormalReviserIntentAuthorityBlobV0,
    auditorResult: FormalAuditorResultAuthorityBlobV0,
  ): void {
    verifyReviserTaskResolutionAttestationV0(result.resolutionAttestation, {
      issueSet: auditorResult.issueSet,
      taskSet: reviserIntent.taskSet,
      sourceDraft: targetDraft,
      revisedDraft: result.draft,
      reviserInvocationHash,
    });
  }

  #auditorHandle(
    stage: Immutable<FormalChainStageRecordV0>,
    invocationHash: Sha256,
  ): Immutable<FormalAuditorInvocationHandleV0> {
    return deepFreeze({
      schemaVersion: "formal-auditor-invocation-handle-v0",
      root: stage.root,
      stageSlotHash: stage.slotHash,
      authorityHash: stage.authorityHash,
      invocationHash,
    });
  }

  #reviserHandle(
    stage: Immutable<FormalChainStageRecordV0>,
    invocationHash: Sha256,
  ): Immutable<FormalReviserInvocationHandleV0> {
    return deepFreeze({
      schemaVersion: "formal-reviser-invocation-handle-v0",
      root: stage.root,
      stageSlotHash: stage.slotHash,
      authorityHash: stage.authorityHash,
      invocationHash,
    });
  }

  async #verifyFormalAuditorInvocation(
    candidate: FormalAuditorInvocationHandleV0,
    assertCurrent: boolean,
  ): Promise<VerifiedFormalAuditorInvocationV0> {
    const handle = canonicalClone<FormalAuditorInvocationHandleV0>(candidate, "formal Auditor handle");
    if (
      Object.keys(handle).sort().join("|") !== "authorityHash|invocationHash|root|schemaVersion|stageSlotHash" ||
      handle.schemaVersion !== "formal-auditor-invocation-handle-v0" ||
      handle.stageSlotHash !== formalChainStageSlotHashV0(handle.root, "AUDITOR_INTENT")
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Auditor handle is not an exact runtime issuance");
    const stage = this.#dependencies.formalChainStageStore.read(handle.stageSlotHash);
    if (
      stage.state !== "PRESENT" || stage.value.stage !== "AUDITOR_INTENT" ||
      stage.value.authorityHash !== handle.authorityHash || !canonicalEqual(stage.value.root, handle.root)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Auditor durable intent is missing or mismatched");
    const authority = this.#loadAuditorIntentAuthority(handle.authorityHash);
    const ready = await this.verifyReadyArtifacts(authority.readyAuthority);
    if (!canonicalEqual(ready, authority.ready)) fail("CONTEXT_HASH_MISMATCH", "Formal Auditor retained READY issuance is stale");
    this.#readyAuthorities.set(ready.result.executionContextId, authority.readyAuthority);
    const producer = this.#writerProducerBinding(ready);
    const auditedDraft = verifyBoundDraftInputV0(
      "AUDITOR",
      authority.auditedDraft,
      producer,
      authority.readyAuthority.snapshot.projectionAuditSnapshot,
      authority.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    verifyBoundDraftInputV0(
      "PROSE_GENERATOR",
      authority.reviserTargetDraft,
      producer,
      authority.readyAuthority.snapshot.projectionAuditSnapshot,
      authority.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    if (!canonicalEqual(this.#executeFrozenValidators(ready, authority.writerDraft), authority.writerValidatorResults)) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Writer validator results differ from the durable stage");
    }
    const auditorBundleAuthority: AuditorBundleAuthorityV0 = { targetAgent: "AUDITOR", auditedDraftProducer: producer };
    const bundleEnvelope = verifyAgentBundleEnvelopeV0(
      authority.auditorBundleEnvelope,
      authority.auditorAgentContextKey,
      authority.readyAuthority.snapshot.projectionAuditSnapshot,
      auditorBundleAuthority,
      authority.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const invocation = verifyAgentInvocationV0(
      authority.auditorInvocation,
      bundleEnvelope,
      authority.auditorAgentContextKey,
      authority.readyAuthority.snapshot.projectionAuditSnapshot,
      auditorBundleAuthority,
      authority.auditorInvocation.authorityHash,
      authority.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    if (invocation.invocationHash !== handle.invocationHash || invocation.payload.payload.frozenToolCatalog.length !== 0) {
      fail("CONTRACT_EDGE_MISMATCH", "Formal Auditor invocation identity/tools mismatch");
    }
    const bundleRead = this.#dependencies.bundleStore.read(bundleEnvelope.bundleHash);
    if (bundleRead.state !== "PRESENT" || !canonicalEqual(bundleRead.blob.payload, bundleEnvelope.payload)) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Auditor bundle blob is missing or mismatched");
    }
    if (assertCurrent) {
      await this.#dependencies.assertPinsCurrent(authority.readyAuthority.snapshot, "BEFORE_AUDITOR_INVOCATION");
    }
    return Object.freeze({
      handle,
      auditedDraft,
      bundleEnvelope,
      agentContextKey: authority.auditorAgentContextKey,
      invocation,
    });
  }

  async #verifyFormalReviserInvocation(
    candidate: FormalReviserInvocationHandleV0,
    assertCurrent: boolean,
  ): Promise<VerifiedFormalReviserInvocationV0> {
    const handle = canonicalClone<FormalReviserInvocationHandleV0>(candidate, "formal Reviser handle");
    if (
      Object.keys(handle).sort().join("|") !== "authorityHash|invocationHash|root|schemaVersion|stageSlotHash" ||
      handle.schemaVersion !== "formal-reviser-invocation-handle-v0" ||
      handle.stageSlotHash !== formalChainStageSlotHashV0(handle.root, "REVISER_INTENT")
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser handle is not an exact runtime issuance");
    const stage = this.#dependencies.formalChainStageStore.read(handle.stageSlotHash);
    if (
      stage.state !== "PRESENT" || stage.value.stage !== "REVISER_INTENT" ||
      stage.value.authorityHash !== handle.authorityHash || !canonicalEqual(stage.value.root, handle.root)
    ) fail("CONTEXT_HASH_MISMATCH", "Formal Reviser durable intent is missing or mismatched");
    const authority = this.#loadReviserIntentAuthority(handle.authorityHash);
    const auditorResult = this.#loadAuditorResultAuthority(authority.auditorResultAuthorityHash);
    const auditorIntent = this.#loadAuditorIntentAuthority(auditorResult.auditorIntentAuthorityHash);
    const auditorHandle = this.#auditorHandle({
      schemaVersion: "formal-chain-stage-v0",
      slotHash: formalChainStageSlotHashV0(auditorIntent.root, "AUDITOR_INTENT"),
      root: auditorIntent.root,
      stage: "AUDITOR_INTENT",
      authorityHash: auditorResult.auditorIntentAuthorityHash,
    }, auditorIntent.auditorInvocation.invocationHash);
    await this.#verifyFormalAuditorInvocation(auditorHandle, false);
    const writerProducer = this.#writerProducerBinding(auditorIntent.ready);
    const auditorBundleAuthority: AuditorBundleAuthorityV0 = { targetAgent: "AUDITOR", auditedDraftProducer: writerProducer };
    const issueAuthority: FormalAuditIssueSetAuthorityV1 = {
      auditorEnvelope: auditorIntent.auditorBundleEnvelope,
      auditorAgentContextKey: auditorIntent.auditorAgentContextKey,
      auditorInvocation: auditorIntent.auditorInvocation,
      auditorBundleAuthority,
      auditorInvocationIssuanceHash: auditorIntent.auditorInvocation.authorityHash,
    };
    const issueSet = buildFormalAuditIssueSetEnvelopeV1(
      auditorResult.issueSet.payload,
      issueAuthority,
      auditorIntent.readyAuthority.snapshot.projectionAuditSnapshot,
      auditorIntent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const issueRead = this.#dependencies.formalAuditIssueStore.read(issueSet.issueSetHash);
    if (issueRead.state !== "PRESENT" || !canonicalEqual(issueRead.value, issueSet)) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Reviser invocation lacks its exact verified issue-set blob");
    }
    const taskAuthority = {
      targetDraft: auditorIntent.reviserTargetDraft,
      targetDraftProducer: writerProducer,
      sourceIssueSet: issueSet,
      sourceIssueSetAuthority: issueAuthority,
    };
    const taskSet = verifyReviserTaskSetEnvelopeV0(
      authority.taskSet,
      taskAuthority,
      auditorIntent.readyAuthority.snapshot.projectionAuditSnapshot,
      auditorIntent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const taskRead = this.#dependencies.formalReviserTaskStore.read(taskSet.taskSetHash);
    if (taskRead.state !== "PRESENT" || !canonicalEqual(taskRead.value, taskSet)) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Reviser invocation lacks its exact verified task-set blob");
    }
    const reviserAuthority: ReviserBundleAuthorityV0 = { targetAgent: "REVISER", ...taskAuthority };
    const bundleEnvelope = verifyAgentBundleEnvelopeV0(
      authority.reviserBundleEnvelope,
      authority.reviserAgentContextKey,
      auditorIntent.readyAuthority.snapshot.projectionAuditSnapshot,
      reviserAuthority,
      auditorIntent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    const invocation = verifyAgentInvocationV0(
      authority.reviserInvocation,
      bundleEnvelope,
      authority.reviserAgentContextKey,
      auditorIntent.readyAuthority.snapshot.projectionAuditSnapshot,
      reviserAuthority,
      authority.reviserInvocation.authorityHash,
      auditorIntent.readyAuthority.snapshot.machineTokenAuthorityHash,
    );
    if (invocation.invocationHash !== handle.invocationHash || invocation.payload.payload.frozenToolCatalog.length !== 0) {
      fail("CONTRACT_EDGE_MISMATCH", "Formal Reviser invocation identity/tools mismatch");
    }
    const bundleRead = this.#dependencies.bundleStore.read(bundleEnvelope.bundleHash);
    if (bundleRead.state !== "PRESENT" || !canonicalEqual(bundleRead.blob.payload, bundleEnvelope.payload)) {
      fail("CONTEXT_HASH_MISMATCH", "Formal Reviser bundle blob is missing or mismatched");
    }
    if (assertCurrent) {
      await this.#dependencies.assertPinsCurrent(auditorIntent.readyAuthority.snapshot, "BEFORE_REVISER_INVOCATION");
    }
    return Object.freeze({
      handle,
      targetDraft: auditorIntent.reviserTargetDraft,
      issueSet,
      taskSet,
      bundleEnvelope,
      agentContextKey: authority.reviserAgentContextKey,
      invocation,
    });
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

  private async verifyReadyArtifacts(
    input: ReadyWriterAuthorityV0,
  ): Promise<VerifiedReadyWriterContextV0> {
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
