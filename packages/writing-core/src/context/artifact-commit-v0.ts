import {
  ArtifactCommitEnvelopeV2Schema,
  ArtifactChapterHeadV0Schema,
  ArtifactPendingRecordV2Schema,
  ArtifactPublicationAuthorityV2Schema,
  ArtifactDraftPublicationGrantV2Schema,
  ArtifactCommitEnvelopeV3Schema,
  ArtifactPendingRecordV3Schema,
  ArtifactPublicationAuthorityV3Schema,
  ArtifactDraftPublicationGrantV3Schema,
  BoundDraftIdentitySchema,
  CommittedArtifactReceiptV0Schema,
  type ArtifactCommitEnvelopeV2,
  type ArtifactChapterHeadV0,
  type ArtifactChapterHeadPredecessorV0,
  type ArtifactPendingRecordV2,
  type ArtifactPublicationAuthorityV2,
  type ArtifactDraftPublicationGrantV2,
  type ArtifactCommitEnvelopeV3,
  type ArtifactPendingRecordV3,
  type ArtifactPublicationAuthorityV3,
  type ArtifactDraftPublicationGrantV3,
  type CompilationKey,
  type BoundDraftIdentity,
  type CommittedArtifactReceiptV0,
  type DisclosureDeltaAttestationV0,
  type DisclosureDeltaSetEnvelopeV0,
  type ReaderDisclosureStateTransitionV0,
  type RevisionRef,
  type Sha256,
  type ValidationAttestation,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";

import { canonicalJsonStringify, sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import { invocationAuthorityHashV0 } from "./invocation-authority-hash-v0.js";
import {
  verifyDisclosureDeltaAttestationV0,
  verifyDisclosureDeltaSetEnvelopeV0,
  verifyValidationAttestationForDraftBytesV0,
  verifyValidationAttestationV0,
  type DisclosureDeltaAttestationAuthorityV0,
  type ValidationAttestationAuthorityV0,
} from "./validation-v0.js";
import { verifyPipelineOwnedArtifactCommitPersistenceV0 } from "../pipeline/pipeline.js";
const MAX_SAFE_NODES = 50_000;
const MAX_CONTAINER_WIDTH = 10_000;
const MAX_STRING_BYTES = 16_384;

export class ArtifactCommitV0Error extends TypeError {
  readonly code: WriterContextErrorCode;
  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "ArtifactCommitV0Error";
    this.code = code;
  }
}

function fail(code: WriterContextErrorCode, message: string): never {
  throw new ArtifactCommitV0Error(code, message);
}

function isSafePlainData(root: unknown): boolean {
  const stack: Array<{ value: unknown; exit: boolean }> = [{ value: root, exit: false }];
  const active = new Set<object>();
  let nodes = 0;
  try {
    while (stack.length > 0) {
      const frame = stack.pop()!;
      if (frame.exit) { active.delete(frame.value as object); continue; }
      nodes += 1;
      if (nodes > MAX_SAFE_NODES) return false;
      const value = frame.value;
      if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) continue;
      if (typeof value === "string") { if (Buffer.byteLength(value, "utf8") > MAX_STRING_BYTES) return false; continue; }
      if (typeof value !== "object" || active.has(value)) return false;
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null && !Array.isArray(value)) return false;
      active.add(value);
      stack.push({ value, exit: true });
      const keys = Reflect.ownKeys(value);
      if (keys.length > MAX_CONTAINER_WIDTH || nodes + keys.length > MAX_SAFE_NODES) return false;
      if (Array.isArray(value)) {
        const length = Object.getOwnPropertyDescriptor(value, "length");
        if (prototype !== Array.prototype || length === undefined || !("value" in length) || keys.length !== length.value + 1) return false;
      }
      for (const key of keys) {
        if (key === "length" && Array.isArray(value)) continue;
        if (typeof key !== "string" || Buffer.byteLength(key, "utf8") > MAX_STRING_BYTES) return false;
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return false;
        stack.push({ value: descriptor.value, exit: false });
      }
    }
    return true;
  } catch { return false; }
}

function canonical(input: unknown, label: string): string {
  if (!isSafePlainData(input)) fail("CONTEXT_WORK_LIMIT", `${label} must be bounded acyclic descriptor-safe data`);
  try { return JSON.stringify(JSON.parse(JSON.stringify(input))); }
  catch { return fail("INCOMPLETE_CONTEXT_CONTRACT", `${label} must be JSON data`); }
}

function cloneFreeze<T>(input: T): Readonly<T> {
  const clone = JSON.parse(canonical(input, "commit authority")) as T;
  const stack: object[] = typeof clone === "object" && clone !== null ? [clone] : [];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const key of Reflect.ownKeys(current)) {
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (descriptor !== undefined && "value" in descriptor && descriptor.value !== null && typeof descriptor.value === "object") stack.push(descriptor.value);
    }
    Object.freeze(current);
  }
  return clone;
}

function same(left: unknown, right: unknown): boolean {
  return sha256CanonicalJson(left as JsonValue) === sha256CanonicalJson(right as JsonValue);
}

function canonicalRevisionKey(ref: RevisionRef): string {
  return JSON.stringify([ref.authority, ref.artifactId, ref.revision, ref.contentHash]);
}

function verifyArtifactPublicationAuthorityV2(candidate: unknown): Readonly<ArtifactPublicationAuthorityV2> {
  const original = canonical(candidate, "artifact publication authority");
  const parsed = ArtifactPublicationAuthorityV2Schema.safeParse(JSON.parse(original));
  if (!parsed.success || canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify(JSON.parse(original) as JsonValue)) {
    fail("CONTEXT_HASH_MISMATCH", "Artifact publication authority requires strict no-repair parsing");
  }
  if (
    sha256CanonicalJson(parsed.data.compilationKey as unknown as JsonValue) !== parsed.data.compilationKeyHash
  ) fail("CONTEXT_HASH_MISMATCH", "Artifact publication authority compilation key is stale");
  return cloneFreeze(parsed.data);
}

function buildArtifactDraftPublicationGrantV2(input: {
  readonly readyAuthority: ArtifactPublicationAuthorityV2;
  readonly writerInvocationHash: Sha256;
  readonly draftContentHash: Sha256;
  readonly boundDraftIdentity: BoundDraftIdentity;
}): Readonly<ArtifactDraftPublicationGrantV2> {
  const readyAuthority = verifyArtifactPublicationAuthorityV2(input.readyAuthority);
  const derivedInvocationAuthorityHash = invocationAuthorityHashV0(input.writerInvocationHash, {
    bundleHash: readyAuthority.bundleHash,
    agentContextId: readyAuthority.writerAgentContextId,
    executionContextId: readyAuthority.executionContextId,
  });
  if (derivedInvocationAuthorityHash !== readyAuthority.invocationAuthorityHash) {
    fail("CONTEXT_HASH_MISMATCH", "Draft publication grant Writer invocation authority is stale");
  }
  const candidate = {
    schemaVersion: "artifact-draft-publication-grant-v2" as const,
    readyAuthorityHash: sha256CanonicalJson(readyAuthority as unknown as JsonValue),
    readyAuthority,
    executionContextId: readyAuthority.executionContextId,
    writerInvocationHash: input.writerInvocationHash,
    draftContentHash: input.draftContentHash,
    boundDraftIdentity: input.boundDraftIdentity,
  };
  const parsed = ArtifactDraftPublicationGrantV2Schema.safeParse(candidate);
  if (!parsed.success ||
    parsed.data.boundDraftIdentity.executionContextId !== parsed.data.executionContextId ||
    parsed.data.boundDraftIdentity.draftContentHash !== parsed.data.draftContentHash ||
    parsed.data.boundDraftIdentity.sourceBundleHash !== readyAuthority.bundleHash ||
    parsed.data.boundDraftIdentity.sourceAgentContextId !== readyAuthority.writerAgentContextId ||
    parsed.data.boundDraftIdentity.producerContextHash !== readyAuthority.invocationAuthorityHash
  ) fail("CONTEXT_HASH_MISMATCH", "Draft publication grant is outside its exact retained READY authority");
  return cloneFreeze(parsed.data);
}

export function verifyArtifactDraftPublicationGrantV2(candidate: unknown): Readonly<ArtifactDraftPublicationGrantV2> {
  const original = canonical(candidate, "artifact draft publication grant");
  const parsed = ArtifactDraftPublicationGrantV2Schema.safeParse(JSON.parse(original));
  if (!parsed.success || canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify(JSON.parse(original) as JsonValue)) {
    fail("CONTEXT_HASH_MISMATCH", "Artifact draft publication grant requires strict no-repair parsing");
  }
  const rebuilt = buildArtifactDraftPublicationGrantV2({
    readyAuthority: parsed.data.readyAuthority,
    writerInvocationHash: parsed.data.writerInvocationHash,
    draftContentHash: parsed.data.draftContentHash,
    boundDraftIdentity: parsed.data.boundDraftIdentity,
  });
  if (!same(parsed.data, rebuilt)) fail("CONTEXT_HASH_MISMATCH", "Artifact draft publication grant is stale");
  return rebuilt;
}

function verifyArtifactPublicationAuthorityV3(candidate: unknown): Readonly<ArtifactPublicationAuthorityV3> {
  const original = canonical(candidate, "artifact V3 publication authority");
  const parsed = ArtifactPublicationAuthorityV3Schema.safeParse(JSON.parse(original));
  if (!parsed.success || canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify(JSON.parse(original) as JsonValue)) {
    fail("CONTEXT_HASH_MISMATCH", "Artifact V3 publication authority requires strict no-repair parsing");
  }
  if (sha256CanonicalJson(parsed.data.compilationKey as unknown as JsonValue) !== parsed.data.compilationKeyHash) {
    fail("CONTEXT_HASH_MISMATCH", "Artifact V3 publication authority compilation key is stale");
  }
  return cloneFreeze(parsed.data);
}

function buildArtifactDraftPublicationGrantV3(input: {
  readonly readyAuthority: ArtifactPublicationAuthorityV2;
  readonly finalAuthority: ArtifactPublicationAuthorityV3;
  readonly producerInvocationHash: Sha256;
  readonly draftContentHash: Sha256;
  readonly boundDraftIdentity: BoundDraftIdentity;
}): Readonly<ArtifactDraftPublicationGrantV3> {
  const readyAuthority = verifyArtifactPublicationAuthorityV2(input.readyAuthority);
  const finalAuthority = verifyArtifactPublicationAuthorityV3(input.finalAuthority);
  const derivedProducerAuthorityHash = invocationAuthorityHashV0(input.producerInvocationHash, {
    bundleHash: finalAuthority.producerBundleHash,
    agentContextId: finalAuthority.producerAgentContextId,
    executionContextId: finalAuthority.executionContextId,
  });
  if (
    derivedProducerAuthorityHash !== finalAuthority.producerContextHash ||
    finalAuthority.executionContextId !== readyAuthority.executionContextId ||
    finalAuthority.writerAgentContextId !== readyAuthority.writerAgentContextId ||
    finalAuthority.machineTokenAuthorityHash !== readyAuthority.machineTokenAuthorityHash ||
    finalAuthority.bundleHash !== readyAuthority.bundleHash ||
    finalAuthority.invocationAuthorityHash !== readyAuthority.invocationAuthorityHash ||
    !same(finalAuthority.compilationKey, readyAuthority.compilationKey) ||
    finalAuthority.compilationKeyHash !== readyAuthority.compilationKeyHash ||
    finalAuthority.validationContextHash !== readyAuthority.validationContextHash ||
    finalAuthority.validationPlanHash !== readyAuthority.validationPlanHash
  ) fail("CONTEXT_HASH_MISMATCH", "Artifact V3 final authority is outside its retained Writer READY root");
  const candidate = {
    schemaVersion: "artifact-draft-publication-grant-v3" as const,
    readyAuthorityHash: sha256CanonicalJson(readyAuthority as unknown as JsonValue),
    readyAuthority,
    finalAuthorityHash: sha256CanonicalJson(finalAuthority as unknown as JsonValue),
    finalAuthority,
    executionContextId: readyAuthority.executionContextId,
    producerInvocationHash: input.producerInvocationHash,
    draftContentHash: input.draftContentHash,
    boundDraftIdentity: input.boundDraftIdentity,
  };
  const parsed = ArtifactDraftPublicationGrantV3Schema.safeParse(candidate);
  if (!parsed.success ||
    parsed.data.boundDraftIdentity.executionContextId !== parsed.data.executionContextId ||
    parsed.data.boundDraftIdentity.draftContentHash !== parsed.data.draftContentHash ||
    parsed.data.boundDraftIdentity.sourceBundleHash !== finalAuthority.producerBundleHash ||
    parsed.data.boundDraftIdentity.sourceAgentContextId !== finalAuthority.producerAgentContextId ||
    parsed.data.boundDraftIdentity.producerContextHash !== finalAuthority.producerContextHash
  ) fail("CONTEXT_HASH_MISMATCH", "Artifact V3 grant is outside its exact final producer authority");
  return cloneFreeze(parsed.data);
}

export function verifyArtifactDraftPublicationGrantV3(candidate: unknown): Readonly<ArtifactDraftPublicationGrantV3> {
  const original = canonical(candidate, "artifact V3 draft publication grant");
  const parsed = ArtifactDraftPublicationGrantV3Schema.safeParse(JSON.parse(original));
  if (!parsed.success || canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify(JSON.parse(original) as JsonValue)) {
    fail("CONTEXT_HASH_MISMATCH", "Artifact V3 grant requires strict no-repair parsing");
  }
  const rebuilt = buildArtifactDraftPublicationGrantV3({
    readyAuthority: parsed.data.readyAuthority,
    finalAuthority: parsed.data.finalAuthority,
    producerInvocationHash: parsed.data.producerInvocationHash,
    draftContentHash: parsed.data.draftContentHash,
    boundDraftIdentity: parsed.data.boundDraftIdentity,
  });
  if (!same(parsed.data, rebuilt)) fail("CONTEXT_HASH_MISMATCH", "Artifact V3 grant is stale");
  return rebuilt;
}

export interface FormalWriterInvocationIdentityV0 {
  readonly invocationHash: Sha256;
  readonly authorityHash: Sha256;
  readonly bundleHash: Sha256;
  readonly agentContextId: Sha256;
  readonly executionContextId: Sha256;
  readonly targetAgent: "WRITER";
  readonly frozenToolCount: 0;
}

export interface FormalProducerInvocationIdentityV3 {
  readonly invocationHash: Sha256;
  readonly authorityHash: Sha256;
  readonly bundleHash: Sha256;
  readonly agentContextId: Sha256;
  readonly executionContextId: Sha256;
  readonly targetAgent: "WRITER" | "REVISER";
  readonly frozenToolCount: 0;
}

export interface ArtifactCommitAuthorityV0 {
  readonly artifactId: string;
  readonly chapterSpecArtifactId: string;
  readonly chapterSpecRevision: RevisionRef;
  readonly manuscriptSnapshotRevision: RevisionRef;
  readonly chapterNumber: number;
  readonly sourceDependency?: RevisionRef | null;
  readonly expectedChapterHead: ArtifactChapterHeadPredecessorV0 | null;
  readonly draft: string;
  readonly boundDraftIdentity: BoundDraftIdentity;
  readonly writerInvocation: FormalWriterInvocationIdentityV0;
  readonly validationContextHash: Sha256;
  readonly validationPlanHash: Sha256;
  readonly validationAttestation: ValidationAttestation;
  readonly validationAuthority: ValidationAttestationAuthorityV0;
  readonly disclosureDeltaAttestation: DisclosureDeltaAttestationV0;
  readonly disclosureAuthority: DisclosureDeltaAttestationAuthorityV0;
  readonly expectedCommitPolicyVersion: string;
  readonly publicationAuthority: ArtifactPublicationAuthorityV2;
}

export interface ArtifactCommitAuthorityV3 {
  readonly artifactId: string;
  readonly chapterSpecArtifactId: string;
  readonly chapterSpecRevision: RevisionRef;
  readonly manuscriptSnapshotRevision: RevisionRef;
  readonly chapterNumber: number;
  readonly sourceDependency?: RevisionRef | null;
  readonly expectedChapterHead: ArtifactChapterHeadPredecessorV0 | null;
  readonly draft: string;
  readonly boundDraftIdentity: BoundDraftIdentity;
  readonly producerAgent: "REVISER";
  readonly parentDraftHash: Sha256;
  readonly producerInvocation: FormalProducerInvocationIdentityV3;
  readonly formalChainAuthorityHash: Sha256;
  readonly validationContextHash: Sha256;
  readonly validationPlanHash: Sha256;
  readonly validationAttestation: ValidationAttestation;
  readonly validationAuthority: ValidationAttestationAuthorityV0;
  readonly disclosureDeltaAttestation: DisclosureDeltaAttestationV0;
  readonly disclosureAuthority: DisclosureDeltaAttestationAuthorityV0;
  readonly expectedCommitPolicyVersion: string;
  readonly publicationAuthority: ArtifactPublicationAuthorityV3;
}

export interface ArtifactCommitAtomicRequestV0 {
  readonly pending: ArtifactPendingRecordV2 | ArtifactPendingRecordV3;
  readonly envelope: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3;
  readonly transitions: readonly ReaderDisclosureStateTransitionV0[];
  readonly expectedChapterHeadHash: Sha256 | null;
  readonly chapterHead: ArtifactChapterHeadV0;
}

/** Replicated monotonic anchor for the private formal-chain journal. The
 * authoritative writer-context journal accepts it only after the exact READY
 * manifest has already been retained. */
export interface FormalJournalMonotonicHeadV1 {
  readonly schemaVersion: "formal-journal-monotonic-head-v1";
  readonly sequence: number;
  readonly committedOffset: number;
  readonly frameHash: Sha256;
  readonly previousFrameHash: Sha256;
  readonly readyExecutionContextId: Sha256;
  readonly readyManifestHash: Sha256;
  readonly previousHeadHash: Sha256 | null;
  readonly headHash: Sha256;
}

export function buildFormalJournalMonotonicHeadV1(
  input: Omit<FormalJournalMonotonicHeadV1, "schemaVersion" | "headHash">,
): Readonly<FormalJournalMonotonicHeadV1> {
  const base = cloneFreeze({ schemaVersion: "formal-journal-monotonic-head-v1" as const, ...input });
  const hashes = [base.frameHash, base.previousFrameHash, base.readyExecutionContextId, base.readyManifestHash];
  if (
    !Number.isSafeInteger(base.sequence) || base.sequence < 1 ||
    !Number.isSafeInteger(base.committedOffset) || base.committedOffset <= 0 ||
    hashes.some((value) => !/^sha256:[a-f0-9]{64}$/.test(value)) ||
    (base.previousHeadHash !== null && !/^sha256:[a-f0-9]{64}$/.test(base.previousHeadHash))
  ) return fail("CONTEXT_HASH_MISMATCH", "formal journal monotonic head identity is invalid");
  return cloneFreeze({ ...base, headHash: sha256CanonicalJson(base as unknown as JsonValue) });
}

export function verifyFormalJournalMonotonicHeadV1(candidate: unknown): Readonly<FormalJournalMonotonicHeadV1> {
  let parsed: unknown;
  try { parsed = JSON.parse(canonical(candidate, "formal journal monotonic head")); }
  catch { return fail("CONTEXT_HASH_MISMATCH", "formal journal monotonic head is not strict canonical JSON"); }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fail("CONTEXT_HASH_MISMATCH", "formal journal monotonic head is invalid");
  }
  const keys = Object.keys(parsed).sort();
  const expected = ["committedOffset", "frameHash", "headHash", "previousFrameHash", "previousHeadHash", "readyExecutionContextId", "readyManifestHash", "schemaVersion", "sequence"].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    return fail("CONTEXT_HASH_MISMATCH", "formal journal monotonic head has unknown or missing fields");
  }
  const value = parsed as FormalJournalMonotonicHeadV1;
  if (value.schemaVersion !== "formal-journal-monotonic-head-v1") {
    return fail("CONTEXT_HASH_MISMATCH", "formal journal monotonic head version is invalid");
  }
  const rebuilt = buildFormalJournalMonotonicHeadV1({
    sequence: value.sequence,
    committedOffset: value.committedOffset,
    frameHash: value.frameHash,
    previousFrameHash: value.previousFrameHash,
    readyExecutionContextId: value.readyExecutionContextId,
    readyManifestHash: value.readyManifestHash,
    previousHeadHash: value.previousHeadHash,
  });
  if (!same(value, rebuilt)) return fail("CONTEXT_HASH_MISMATCH", "formal journal monotonic head is stale");
  return rebuilt;
}

export interface ArtifactCommitStoreV0 {
  compareAndSetFormalJournalHead(head: FormalJournalMonotonicHeadV1): "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  readFormalJournalHead(): { readonly state: "ABSENT" } | { readonly state: "PRESENT"; readonly head: FormalJournalMonotonicHeadV1 };
  compareAndSetPublicationGrant(grant: ArtifactDraftPublicationGrantV2 | ArtifactDraftPublicationGrantV3): "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  compareAndSetAuthorityBlob(key: Sha256, value: JsonValue): "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  readAuthorityBlob(key: Sha256): { readonly state: "ABSENT" } | { readonly state: "PRESENT"; readonly value: JsonValue };
  compareAndSetPending(record: ArtifactPendingRecordV2 | ArtifactPendingRecordV3): "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  atomicCommit(request: ArtifactCommitAtomicRequestV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  readArtifact(artifactId: string):
    | { readonly state: "ABSENT" }
    | { readonly state: "PENDING"; readonly pending: ArtifactPendingRecordV2 | ArtifactPendingRecordV3 }
    | { readonly state: "COMMITTED"; readonly commit: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3 };
  readReaderState(factId: string):
    | { readonly state: "ABSENT" }
    | { readonly state: "PRESENT"; readonly revision: RevisionRef; readonly value: ReaderDisclosureStateTransitionV0["nextState"] };
  readChapterArtifact(chapterNumber: number):
    | { readonly state: "ABSENT" }
    | { readonly state: "PENDING"; readonly pending: ArtifactPendingRecordV2 | ArtifactPendingRecordV3 }
    | { readonly state: "COMMITTED"; readonly commit: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3 };
  readChapterHead(chapterNumber: number): { readonly state: "ABSENT" } | { readonly state: "PRESENT"; readonly head: ArtifactChapterHeadV0 };
}

export function buildArtifactChapterHeadV0(input: Omit<ArtifactChapterHeadV0, "schemaVersion" | "headHash">): Readonly<ArtifactChapterHeadV0> {
  const payload = cloneFreeze({ schemaVersion: "artifact-chapter-head-v0" as const, ...input });
  if (!Number.isSafeInteger(payload.chapterNumber) || payload.chapterNumber <= 0 || !Number.isSafeInteger(payload.revision) || payload.revision <= 0 || payload.artifactId.trim().length === 0) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", "Artifact chapter head identity is invalid");
  }
  return cloneFreeze({ ...payload, headHash: sha256CanonicalJson(payload as unknown as JsonValue) });
}

export function verifyArtifactChapterHeadV0(candidate: unknown): Readonly<ArtifactChapterHeadV0> {
  const result = ArtifactChapterHeadV0Schema.safeParse(JSON.parse(canonical(candidate, "artifact chapter head")));
  if (!result.success) return fail("CONTEXT_HASH_MISMATCH", "Artifact chapter head has an invalid strict shape");
  const parsed = cloneFreeze(result.data);
  const rebuilt = buildArtifactChapterHeadV0({
    chapterNumber: parsed.chapterNumber,
    revision: parsed.revision,
    artifactId: parsed.artifactId,
    artifactCommitHash: parsed.artifactCommitHash,
    predecessorHeadHash: parsed.predecessorHeadHash,
  });
  if (!same(parsed, rebuilt)) return fail("CONTEXT_HASH_MISMATCH", "Artifact chapter head is stale");
  return rebuilt;
}

/** Publicly shapable, but only capabilities registered in the private WeakMap carry authority. */
export interface RuntimeOwnedArtifactCommitPersistenceV0 {
  readonly kind: "runtime-owned-artifact-commit-persistence-v0";
}

/** Exact Pipeline-owned finalization identity. Deliberately absent from the package root barrel. */
export interface ArtifactCommitPublicationAuthorityV0 {
  readonly executionContextId: Sha256;
  readonly invocationAuthorityHash: Sha256;
  readonly writerInvocationHash: Sha256;
  readonly draftContentHash: Sha256;
  readonly sourceDependency?: RevisionRef;
  readonly chapterSpecRevision: RevisionRef;
  readonly manuscriptSnapshotRevision: RevisionRef;
  readonly retainedReadyAuthority: ArtifactPublicationAuthorityV2;
}

export interface ArtifactCommitPublicationAuthorityV3 {
  readonly executionContextId: Sha256;
  readonly invocationAuthorityHash: Sha256;
  readonly producerInvocationHash: Sha256;
  readonly producerAgent: "REVISER";
  readonly parentDraftHash: Sha256;
  readonly producerBundleHash: Sha256;
  readonly producerAgentContextId: Sha256;
  readonly formalChainAuthorityHash: Sha256;
  readonly draftContentHash: Sha256;
  readonly sourceDependency?: RevisionRef;
  readonly chapterSpecRevision: RevisionRef;
  readonly manuscriptSnapshotRevision: RevisionRef;
  readonly retainedReadyAuthority: ArtifactPublicationAuthorityV2;
  readonly finalPublicationAuthority: ArtifactPublicationAuthorityV3;
}

const runtimeOwnedArtifactCommitStores = new WeakMap<RuntimeOwnedArtifactCommitPersistenceV0, {
  readonly store: ArtifactCommitStoreV0;
  owner?: object;
  publicationGuard?: (authority: Readonly<ArtifactCommitPublicationAuthorityV0 | ArtifactCommitPublicationAuthorityV3>) => boolean;
}>();

/**
 * A structural receipt is intentionally insufficient publication authority.
 * Only commitArtifactForRuntimeV0 can bind the exact returned receipt object to
 * the complete envelope that the guarded runtime intended and durably wrote.
 */
const pipelineIntendedArtifactCommits = new WeakMap<object, Readonly<{
  readonly capability: RuntimeOwnedArtifactCommitPersistenceV0;
  readonly owner: object;
  readonly publicationAuthority: ArtifactCommitPublicationAuthorityV0 | ArtifactCommitPublicationAuthorityV3;
  readonly envelope: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3;
}>>();

/** Internal composition seam. It is deliberately omitted from the package root barrel. */
export function createArtifactCommitPersistenceCapabilityV0(store: ArtifactCommitStoreV0): RuntimeOwnedArtifactCommitPersistenceV0 {
  const capability = Object.freeze({ kind: "runtime-owned-artifact-commit-persistence-v0" as const });
  runtimeOwnedArtifactCommitStores.set(capability, { store });
  return capability;
}

export function bindArtifactCommitPersistenceOwnerV0(capability: RuntimeOwnedArtifactCommitPersistenceV0, owner: object): void {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || (entry.owner !== undefined && entry.owner !== owner)) fail("CONTEXT_HASH_MISMATCH", "artifact persistence cannot be rebound");
  entry.owner = owner;
}

/** Internal formal-journal replication seam. The exact already-bound
 * materializer owner is required; a structural capability or physical import
 * cannot read or advance a production head. */
export function readFormalJournalHeadForRuntimeV1(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
): ReturnType<ArtifactCommitStoreV0["readFormalJournalHead"]> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || entry.owner !== owner) {
    return fail("CONTEXT_HASH_MISMATCH", "formal journal head read is outside the exact runtime owner");
  }
  const result = entry.store.readFormalJournalHead();
  return result.state === "ABSENT"
    ? Object.freeze({ state: "ABSENT" as const })
    : Object.freeze({ state: "PRESENT" as const, head: verifyFormalJournalMonotonicHeadV1(result.head) });
}

export function compareAndSetFormalJournalHeadForRuntimeV1(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  candidate: unknown,
): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || entry.owner !== owner) {
    return fail("CONTEXT_HASH_MISMATCH", "formal journal head write is outside the exact runtime owner");
  }
  return entry.store.compareAndSetFormalJournalHead(verifyFormalJournalMonotonicHeadV1(candidate));
}

/** Composition-only read seam. It exposes one pinned state, never the store/capability. */
export function loadReaderDisclosureStateV0(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  factId: string,
): ReturnType<ArtifactCommitStoreV0["readReaderState"]> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || factId.trim().length === 0) fail("CONTEXT_HASH_MISMATCH", "reader-state composition authority is unavailable");
  return entry.store.readReaderState(factId);
}

/** Installed exactly once by Pipeline before any caller callback can run. */
export function bindArtifactCommitPublicationGuardV0(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  guard: (authority: Readonly<ArtifactCommitPublicationAuthorityV0 | ArtifactCommitPublicationAuthorityV3>) => boolean,
): void {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || entry.owner !== owner || entry.publicationGuard !== undefined) {
    fail("CONTEXT_HASH_MISMATCH", "artifact publication guard cannot be installed or replaced");
  }
  entry.publicationGuard = guard;
}

function publicationArtifactIdV0(authority: Readonly<ArtifactCommitPublicationAuthorityV0>): string {
  return `writer-artifact:${sha256CanonicalJson({
    executionContextId: authority.executionContextId,
    draftContentHash: authority.draftContentHash,
    producerContextHash: authority.invocationAuthorityHash,
  })}`;
}

function publicationArtifactIdV3(authority: Readonly<ArtifactCommitPublicationAuthorityV3>): string {
  return `reviser-artifact:${sha256CanonicalJson({
    executionContextId: authority.executionContextId,
    draftContentHash: authority.draftContentHash,
    producerAgent: authority.producerAgent,
    parentDraftHash: authority.parentDraftHash,
    producerBundleHash: authority.producerBundleHash,
    producerAgentContextId: authority.producerAgentContextId,
    producerContextHash: authority.finalPublicationAuthority.producerContextHash,
    formalChainAuthorityHash: authority.formalChainAuthorityHash,
  })}`;
}

function assertBoundDraftPublicationAuthorityV0(
  candidate: unknown,
  authority: Readonly<ArtifactCommitPublicationAuthorityV0>,
): Readonly<BoundDraftIdentity> {
  const parsed = BoundDraftIdentitySchema.safeParse(candidate);
  if (!parsed.success ||
    parsed.data.artifactId !== publicationArtifactIdV0(authority) ||
    parsed.data.executionContextId !== authority.executionContextId ||
    parsed.data.producerContextHash !== authority.invocationAuthorityHash ||
    parsed.data.draftContentHash !== authority.draftContentHash
  ) fail("CONTEXT_HASH_MISMATCH", "artifact record is outside the active Pipeline Writer publication tuple");
  return cloneFreeze(parsed.data);
}

function assertEnvelopePublicationAuthorityV0(
  candidate: unknown,
  authority: Readonly<ArtifactCommitPublicationAuthorityV0>,
): Readonly<ArtifactCommitEnvelopeV2> {
  const envelope = verifyArtifactCommitEnvelopeV0(candidate);
  const retained = verifyArtifactPublicationAuthorityV2(authority.retainedReadyAuthority);
  const grant = buildArtifactDraftPublicationGrantV2({
    readyAuthority: retained,
    writerInvocationHash: authority.writerInvocationHash,
    draftContentHash: authority.draftContentHash,
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
  });
  assertBoundDraftPublicationAuthorityV0(envelope.payload.boundDraftIdentity, authority);
  if (
    envelope.payload.artifactId !== publicationArtifactIdV0(authority) ||
    envelope.payload.writerExecutionContextId !== authority.executionContextId ||
    envelope.payload.writerProducerContextHash !== authority.invocationAuthorityHash ||
    envelope.payload.draftContentHash !== authority.draftContentHash ||
    !same(envelope.payload.sourceDependency, authority.sourceDependency ?? null) ||
    !same(envelope.payload.chapterSpecRevision, authority.chapterSpecRevision) ||
    !same(envelope.payload.manuscriptSnapshotRevision, authority.manuscriptSnapshotRevision)
    || envelope.payload.publicationGrantHash !== sha256CanonicalJson(grant as unknown as JsonValue)
  ) fail("CONTEXT_HASH_MISMATCH", "artifact commit envelope is outside the active publication tuple");
  return envelope;
}

function assertPendingPublicationAuthorityV0(
  candidate: Readonly<ArtifactPendingRecordV2>,
  authority: Readonly<ArtifactCommitPublicationAuthorityV0>,
): void {
  const retained = verifyArtifactPublicationAuthorityV2(authority.retainedReadyAuthority);
  const grant = buildArtifactDraftPublicationGrantV2({
    readyAuthority: retained,
    writerInvocationHash: authority.writerInvocationHash,
    draftContentHash: authority.draftContentHash,
    boundDraftIdentity: candidate.boundDraftIdentity,
  });
  assertBoundDraftPublicationAuthorityV0(candidate.boundDraftIdentity, authority);
  if (
    candidate.artifactId !== publicationArtifactIdV0(authority) ||
    candidate.draftContentHash !== authority.draftContentHash ||
    !same(candidate.sourceDependency, authority.sourceDependency ?? null) ||
    !same(candidate.chapterSpecRevision, authority.chapterSpecRevision) ||
    !same(candidate.manuscriptSnapshotRevision, authority.manuscriptSnapshotRevision)
    || candidate.publicationGrantHash !== sha256CanonicalJson(grant as unknown as JsonValue)
  ) fail("CONTEXT_HASH_MISMATCH", "PENDING artifact record is outside the active publication tuple");
}

function assertBoundDraftPublicationAuthorityV3(
  candidate: unknown,
  authority: Readonly<ArtifactCommitPublicationAuthorityV3>,
): Readonly<BoundDraftIdentity> {
  const parsed = BoundDraftIdentitySchema.safeParse(candidate);
  if (!parsed.success ||
    parsed.data.artifactId !== publicationArtifactIdV3(authority) ||
    parsed.data.executionContextId !== authority.executionContextId ||
    parsed.data.sourceBundleHash !== authority.producerBundleHash ||
    parsed.data.sourceAgentContextId !== authority.producerAgentContextId ||
    parsed.data.producerContextHash !== authority.finalPublicationAuthority.producerContextHash ||
    parsed.data.draftContentHash !== authority.draftContentHash
  ) fail("CONTEXT_HASH_MISMATCH", "V3 artifact record is outside the active Pipeline Reviser publication tuple");
  return cloneFreeze(parsed.data);
}

function assertEnvelopePublicationAuthorityV3(
  candidate: unknown,
  authority: Readonly<ArtifactCommitPublicationAuthorityV3>,
): Readonly<ArtifactCommitEnvelopeV3> {
  const envelope = verifyArtifactCommitEnvelopeV3(candidate);
  const grant = buildArtifactDraftPublicationGrantV3({
    readyAuthority: authority.retainedReadyAuthority,
    finalAuthority: authority.finalPublicationAuthority,
    producerInvocationHash: authority.producerInvocationHash,
    draftContentHash: authority.draftContentHash,
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
  });
  assertBoundDraftPublicationAuthorityV3(envelope.payload.boundDraftIdentity, authority);
  if (
    envelope.payload.artifactId !== publicationArtifactIdV3(authority) ||
    envelope.payload.producerExecutionContextId !== authority.executionContextId ||
    envelope.payload.producerAgent !== authority.producerAgent ||
    envelope.payload.parentDraftHash !== authority.parentDraftHash ||
    envelope.payload.producerBundleHash !== authority.producerBundleHash ||
    envelope.payload.producerAgentContextId !== authority.producerAgentContextId ||
    envelope.payload.producerContextHash !== authority.finalPublicationAuthority.producerContextHash ||
    envelope.payload.producerInvocationHash !== authority.producerInvocationHash ||
    envelope.payload.formalChainAuthorityHash !== authority.formalChainAuthorityHash ||
    envelope.payload.draftContentHash !== authority.draftContentHash ||
    !same(envelope.payload.sourceDependency, authority.sourceDependency ?? null) ||
    !same(envelope.payload.chapterSpecRevision, authority.chapterSpecRevision) ||
    !same(envelope.payload.manuscriptSnapshotRevision, authority.manuscriptSnapshotRevision) ||
    envelope.payload.publicationGrantHash !== sha256CanonicalJson(grant as unknown as JsonValue)
  ) fail("CONTEXT_HASH_MISMATCH", "V3 artifact commit envelope is outside the active publication tuple");
  return envelope;
}

function assertPendingPublicationAuthorityV3(
  candidate: Readonly<ArtifactPendingRecordV3>,
  authority: Readonly<ArtifactCommitPublicationAuthorityV3>,
): void {
  const grant = buildArtifactDraftPublicationGrantV3({
    readyAuthority: authority.retainedReadyAuthority,
    finalAuthority: authority.finalPublicationAuthority,
    producerInvocationHash: authority.producerInvocationHash,
    draftContentHash: authority.draftContentHash,
    boundDraftIdentity: candidate.boundDraftIdentity,
  });
  assertBoundDraftPublicationAuthorityV3(candidate.boundDraftIdentity, authority);
  if (
    candidate.artifactId !== publicationArtifactIdV3(authority) ||
    candidate.draftContentHash !== authority.draftContentHash ||
    candidate.producerAgent !== authority.producerAgent ||
    candidate.parentDraftHash !== authority.parentDraftHash ||
    candidate.producerContextHash !== authority.finalPublicationAuthority.producerContextHash ||
    candidate.formalChainAuthorityHash !== authority.formalChainAuthorityHash ||
    !same(candidate.sourceDependency, authority.sourceDependency ?? null) ||
    !same(candidate.chapterSpecRevision, authority.chapterSpecRevision) ||
    !same(candidate.manuscriptSnapshotRevision, authority.manuscriptSnapshotRevision) ||
    candidate.publicationGrantHash !== sha256CanonicalJson(grant as unknown as JsonValue)
  ) fail("CONTEXT_HASH_MISMATCH", "V3 PENDING artifact record is outside the active publication tuple");
}

function assertAuthorityBlobPublicationAuthorityV0(
  candidate: unknown,
  authority: Readonly<ArtifactCommitPublicationAuthorityV0>,
): void {
  const clone = cloneFreeze(candidate) as Record<string, unknown>;
  const publication = ArtifactPublicationAuthorityV2Schema.safeParse(clone);
  if (publication.success) {
    if (!same(publication.data, authority.retainedReadyAuthority)) fail("CONTEXT_HASH_MISMATCH", "artifact publication root differs from retained READY authority");
    return;
  }
  const direct = Object.getOwnPropertyDescriptor(clone, "boundDraftIdentity");
  if (direct !== undefined && "value" in direct) {
    assertBoundDraftPublicationAuthorityV0(direct.value, authority);
    return;
  }
  const validation = Object.getOwnPropertyDescriptor(clone, "validationAuthority");
  if (validation === undefined || !("value" in validation) || validation.value === null || typeof validation.value !== "object") {
    fail("CONTEXT_HASH_MISMATCH", "artifact authority blob lacks exact bound-draft publication identity");
  }
  const bound = Object.getOwnPropertyDescriptor(validation.value, "boundDraftIdentity");
  if (bound === undefined || !("value" in bound)) {
    fail("CONTEXT_HASH_MISMATCH", "artifact disclosure authority lacks exact bound-draft identity");
  }
  assertBoundDraftPublicationAuthorityV0(bound.value, authority);
  const execution = Object.getOwnPropertyDescriptor(clone, "executionContextId");
  if (execution === undefined || !("value" in execution) || execution.value !== authority.executionContextId) {
    fail("CONTEXT_HASH_MISMATCH", "artifact disclosure authority is outside the active execution context");
  }
}

function assertAuthorityBlobPublicationAuthorityV3(
  candidate: unknown,
  authority: Readonly<ArtifactCommitPublicationAuthorityV3>,
): void {
  const clone = cloneFreeze(candidate) as Record<string, unknown>;
  const readyPublication = ArtifactPublicationAuthorityV2Schema.safeParse(clone);
  if (readyPublication.success) {
    if (!same(readyPublication.data, authority.retainedReadyAuthority)) fail("CONTEXT_HASH_MISMATCH", "V3 artifact publication root differs from retained Writer READY authority");
    return;
  }
  const finalPublication = ArtifactPublicationAuthorityV3Schema.safeParse(clone);
  if (finalPublication.success) {
    if (!same(finalPublication.data, authority.finalPublicationAuthority)) fail("CONTEXT_HASH_MISMATCH", "V3 artifact publication root differs from final Reviser authority");
    return;
  }
  const direct = Object.getOwnPropertyDescriptor(clone, "boundDraftIdentity");
  if (direct !== undefined && "value" in direct) {
    assertBoundDraftPublicationAuthorityV3(direct.value, authority);
    return;
  }
  const validation = Object.getOwnPropertyDescriptor(clone, "validationAuthority");
  if (validation === undefined || !("value" in validation) || validation.value === null || typeof validation.value !== "object") {
    fail("CONTEXT_HASH_MISMATCH", "V3 artifact authority blob lacks exact bound-draft publication identity");
  }
  const bound = Object.getOwnPropertyDescriptor(validation.value, "boundDraftIdentity");
  if (bound === undefined || !("value" in bound)) {
    fail("CONTEXT_HASH_MISMATCH", "V3 artifact disclosure authority lacks exact bound-draft identity");
  }
  assertBoundDraftPublicationAuthorityV3(bound.value, authority);
  const execution = Object.getOwnPropertyDescriptor(clone, "executionContextId");
  if (execution === undefined || !("value" in execution) || execution.value !== authority.executionContextId) {
    fail("CONTEXT_HASH_MISMATCH", "V3 artifact disclosure authority is outside the active execution context");
  }
}

function artifactCommitStoreForRuntimeV0(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  authorityCandidate: ArtifactCommitPublicationAuthorityV0,
): ArtifactCommitStoreV0 {
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || entry.owner !== owner) fail("CONTEXT_HASH_MISMATCH", "artifact commit persistence capability is not owned by this runtime");
  const authority = cloneFreeze(authorityCandidate);
  const requirePublication = (): void => {
    if (entry.publicationGuard === undefined || !entry.publicationGuard(authority)) {
      fail("CONTEXT_HASH_MISMATCH", "artifact operation is outside the exact Pipeline Writer publication authority");
    }
  };
  requirePublication();
  const guarded: ArtifactCommitStoreV0 = {
    compareAndSetFormalJournalHead: () => fail("CONTEXT_HASH_MISMATCH", "formal journal head cannot enter an artifact publication scope"),
    readFormalJournalHead: () => fail("CONTEXT_HASH_MISMATCH", "formal journal head cannot enter an artifact publication scope"),
    compareAndSetPublicationGrant: (candidate) => {
      requirePublication();
      const grant = verifyArtifactDraftPublicationGrantV2(candidate);
      assertBoundDraftPublicationAuthorityV0(grant.boundDraftIdentity, authority);
      if (!same(grant.readyAuthority, authority.retainedReadyAuthority) ||
        grant.writerInvocationHash !== authority.writerInvocationHash ||
        grant.draftContentHash !== authority.draftContentHash ||
        grant.executionContextId !== authority.executionContextId
      ) fail("CONTEXT_HASH_MISMATCH", "Draft publication grant differs from the active Pipeline publication tuple");
      return entry.store.compareAndSetPublicationGrant(grant);
    },
    compareAndSetAuthorityBlob: (key, value) => {
      requirePublication();
      assertAuthorityBlobPublicationAuthorityV0(value, authority);
      return entry.store.compareAndSetAuthorityBlob(key, value);
    },
    readAuthorityBlob: (key) => {
      requirePublication();
      const result = entry.store.readAuthorityBlob(key);
      if (result.state === "PRESENT") assertAuthorityBlobPublicationAuthorityV0(result.value, authority);
      return result;
    },
    compareAndSetPending: (record) => {
      requirePublication();
      if (record.schemaVersion !== "artifact-pending-v2") fail("CONTEXT_HASH_MISMATCH", "V3 PENDING record cannot enter the Writer V2 publication scope");
      assertPendingPublicationAuthorityV0(record, authority);
      return entry.store.compareAndSetPending(record);
    },
    atomicCommit: (request) => {
      requirePublication();
      if (request.pending.schemaVersion !== "artifact-pending-v2" || request.envelope.payload.schemaVersion !== "artifact-commit-v2") {
        fail("CONTEXT_HASH_MISMATCH", "V3 commit cannot enter the Writer V2 publication scope");
      }
      assertPendingPublicationAuthorityV0(request.pending, authority);
      assertEnvelopePublicationAuthorityV0(request.envelope, authority);
      return entry.store.atomicCommit(request);
    },
    readArtifact: (artifactId) => {
      requirePublication();
      if (artifactId !== publicationArtifactIdV0(authority)) fail("CONTEXT_HASH_MISMATCH", "artifact reread is outside the active publication tuple");
      const result = entry.store.readArtifact(artifactId);
      if (result.state === "PENDING") {
        if (result.pending.schemaVersion !== "artifact-pending-v2") fail("CONTEXT_HASH_MISMATCH", "V3 PENDING record cannot enter the Writer V2 publication scope");
        assertPendingPublicationAuthorityV0(result.pending, authority);
      }
      if (result.state === "COMMITTED") {
        if (result.commit.payload.schemaVersion !== "artifact-commit-v2") fail("CONTEXT_HASH_MISMATCH", "V3 commit cannot enter the Writer V2 publication scope");
        assertEnvelopePublicationAuthorityV0(result.commit, authority);
      }
      return result;
    },
    readReaderState: (factId) => { requirePublication(); return entry.store.readReaderState(factId); },
    readChapterArtifact: (chapterNumber) => {
      requirePublication();
      const result = entry.store.readChapterArtifact(chapterNumber);
      if (result.state === "PENDING") {
        if (result.pending.schemaVersion !== "artifact-pending-v2") fail("CONTEXT_HASH_MISMATCH", "V3 PENDING record cannot enter the Writer V2 publication scope");
        assertPendingPublicationAuthorityV0(result.pending, authority);
      }
      if (result.state === "COMMITTED") {
        if (result.commit.payload.schemaVersion !== "artifact-commit-v2") fail("CONTEXT_HASH_MISMATCH", "V3 commit cannot enter the Writer V2 publication scope");
        assertEnvelopePublicationAuthorityV0(result.commit, authority);
      }
      return result;
    },
    readChapterHead: (chapterNumber) => { requirePublication(); return entry.store.readChapterHead(chapterNumber); },
  };
  return Object.freeze(guarded);
}

function artifactCommitStoreForRuntimeV3(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  authorityCandidate: ArtifactCommitPublicationAuthorityV3,
): ArtifactCommitStoreV0 {
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || entry.owner !== owner) fail("CONTEXT_HASH_MISMATCH", "artifact commit persistence capability is not owned by this runtime");
  const authority = cloneFreeze(authorityCandidate);
  verifyArtifactPublicationAuthorityV3(authority.finalPublicationAuthority);
  const requirePublication = (): void => {
    if (entry.publicationGuard === undefined || !entry.publicationGuard(authority)) {
      fail("CONTEXT_HASH_MISMATCH", "artifact operation is outside the exact Pipeline Reviser publication authority");
    }
  };
  requirePublication();
  const guarded: ArtifactCommitStoreV0 = {
    compareAndSetFormalJournalHead: () => fail("CONTEXT_HASH_MISMATCH", "formal journal head cannot enter an artifact publication scope"),
    readFormalJournalHead: () => fail("CONTEXT_HASH_MISMATCH", "formal journal head cannot enter an artifact publication scope"),
    compareAndSetPublicationGrant: (candidate) => {
      requirePublication();
      if (candidate.schemaVersion !== "artifact-draft-publication-grant-v3") fail("CONTEXT_HASH_MISMATCH", "Writer V2 grant cannot enter the Reviser V3 publication scope");
      const grant = verifyArtifactDraftPublicationGrantV3(candidate);
      assertBoundDraftPublicationAuthorityV3(grant.boundDraftIdentity, authority);
      if (!same(grant.readyAuthority, authority.retainedReadyAuthority) ||
        !same(grant.finalAuthority, authority.finalPublicationAuthority) ||
        grant.producerInvocationHash !== authority.producerInvocationHash ||
        grant.draftContentHash !== authority.draftContentHash ||
        grant.executionContextId !== authority.executionContextId
      ) fail("CONTEXT_HASH_MISMATCH", "V3 draft publication grant differs from the active Pipeline publication tuple");
      return entry.store.compareAndSetPublicationGrant(grant);
    },
    compareAndSetAuthorityBlob: (key, value) => {
      requirePublication();
      assertAuthorityBlobPublicationAuthorityV3(value, authority);
      return entry.store.compareAndSetAuthorityBlob(key, value);
    },
    readAuthorityBlob: (key) => {
      requirePublication();
      const result = entry.store.readAuthorityBlob(key);
      if (result.state === "PRESENT") assertAuthorityBlobPublicationAuthorityV3(result.value, authority);
      return result;
    },
    compareAndSetPending: (record) => {
      requirePublication();
      if (record.schemaVersion !== "artifact-pending-v3") fail("CONTEXT_HASH_MISMATCH", "Writer V2 PENDING record cannot enter the Reviser V3 publication scope");
      assertPendingPublicationAuthorityV3(record, authority);
      return entry.store.compareAndSetPending(record);
    },
    atomicCommit: (request) => {
      requirePublication();
      if (request.pending.schemaVersion !== "artifact-pending-v3" || request.envelope.payload.schemaVersion !== "artifact-commit-v3") {
        fail("CONTEXT_HASH_MISMATCH", "Writer V2 commit cannot enter the Reviser V3 publication scope");
      }
      assertPendingPublicationAuthorityV3(request.pending, authority);
      assertEnvelopePublicationAuthorityV3(request.envelope, authority);
      return entry.store.atomicCommit(request);
    },
    readArtifact: (artifactId) => {
      requirePublication();
      if (artifactId !== publicationArtifactIdV3(authority)) fail("CONTEXT_HASH_MISMATCH", "V3 artifact reread is outside the active publication tuple");
      const result = entry.store.readArtifact(artifactId);
      if (result.state === "PENDING") {
        if (result.pending.schemaVersion !== "artifact-pending-v3") fail("CONTEXT_HASH_MISMATCH", "Writer V2 PENDING record cannot enter the Reviser V3 publication scope");
        assertPendingPublicationAuthorityV3(result.pending, authority);
      }
      if (result.state === "COMMITTED") {
        if (result.commit.payload.schemaVersion !== "artifact-commit-v3") fail("CONTEXT_HASH_MISMATCH", "Writer V2 commit cannot enter the Reviser V3 publication scope");
        assertEnvelopePublicationAuthorityV3(result.commit, authority);
      }
      return result;
    },
    readReaderState: (factId) => { requirePublication(); return entry.store.readReaderState(factId); },
    readChapterArtifact: (chapterNumber) => {
      requirePublication();
      const result = entry.store.readChapterArtifact(chapterNumber);
      if (result.state === "PENDING") {
        if (result.pending.schemaVersion !== "artifact-pending-v3") fail("CONTEXT_HASH_MISMATCH", "Writer V2 PENDING record cannot enter the Reviser V3 publication scope");
        assertPendingPublicationAuthorityV3(result.pending, authority);
      }
      if (result.state === "COMMITTED") {
        if (result.commit.payload.schemaVersion !== "artifact-commit-v3") fail("CONTEXT_HASH_MISMATCH", "Writer V2 commit cannot enter the Reviser V3 publication scope");
        assertEnvelopePublicationAuthorityV3(result.commit, authority);
      }
      return result;
    },
    readChapterHead: (chapterNumber) => { requirePublication(); return entry.store.readChapterHead(chapterNumber); },
  };
  return Object.freeze(guarded);
}

export function buildArtifactPendingRecordV0(input: {
  readonly artifactId: string;
  readonly chapterSpecArtifactId: string;
  readonly chapterSpecRevision: RevisionRef;
  readonly manuscriptSnapshotRevision: RevisionRef;
  readonly publicationGrantHash: Sha256;
  readonly chapterNumber: number;
  readonly sourceDependency?: RevisionRef | null;
  readonly draftContentHash: Sha256;
  readonly boundDraftIdentity: BoundDraftIdentity;
  readonly intendedArtifactCommitHash: Sha256;
  readonly expectedChapterHead: ArtifactChapterHeadPredecessorV0 | null;
}): Readonly<ArtifactPendingRecordV2> {
  const clonedInput = cloneFreeze(input);
  const safeInput = cloneFreeze({ ...clonedInput, sourceDependency: clonedInput.sourceDependency ?? null });
  const parsed = ArtifactPendingRecordV2Schema.safeParse({
    schemaVersion: "artifact-pending-v2",
    ...safeInput,
    lifecycle: "PENDING",
  });
  if (!parsed.success || canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify({ schemaVersion: "artifact-pending-v2", ...safeInput, lifecycle: "PENDING" } as unknown as JsonValue)) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", "Artifact pending record is not strict canonical data");
  }
  return cloneFreeze(parsed.data);
}

export function buildArtifactPendingRecordV3(input: {
  readonly artifactId: string;
  readonly chapterSpecArtifactId: string;
  readonly chapterSpecRevision: RevisionRef;
  readonly manuscriptSnapshotRevision: RevisionRef;
  readonly publicationGrantHash: Sha256;
  readonly chapterNumber: number;
  readonly sourceDependency?: RevisionRef | null;
  readonly draftContentHash: Sha256;
  readonly boundDraftIdentity: BoundDraftIdentity;
  readonly producerAgent: "REVISER";
  readonly parentDraftHash: Sha256;
  readonly producerContextHash: Sha256;
  readonly formalChainAuthorityHash: Sha256;
  readonly intendedArtifactCommitHash: Sha256;
  readonly expectedChapterHead: ArtifactChapterHeadPredecessorV0 | null;
}): Readonly<ArtifactPendingRecordV3> {
  const clonedInput = cloneFreeze(input);
  const safeInput = cloneFreeze({ ...clonedInput, sourceDependency: clonedInput.sourceDependency ?? null });
  const candidate = { schemaVersion: "artifact-pending-v3" as const, ...safeInput, lifecycle: "PENDING" as const };
  const parsed = ArtifactPendingRecordV3Schema.safeParse(candidate);
  if (!parsed.success || canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify(candidate as unknown as JsonValue)) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", "Artifact V3 pending record is not strict canonical data");
  }
  if (parsed.data.boundDraftIdentity.producerContextHash !== parsed.data.producerContextHash) {
    fail("CONTRACT_EDGE_MISMATCH", "Artifact V3 pending producer identity is invalid");
  }
  return cloneFreeze(parsed.data);
}

function deriveTransitions(authority: ArtifactCommitAuthorityV0 | ArtifactCommitAuthorityV3): ReaderDisclosureStateTransitionV0[] {
  const candidates = new Map(authority.disclosureAuthority.candidateSet.payload.candidates.map((item) => [item.factId, item]));
  return authority.disclosureAuthority.deltaSet.payload.deltas.map((delta) => {
    const candidate = candidates.get(delta.factId);
    if (candidate === undefined) return fail("DELTA_ATTESTATION_STALE", "Delta is outside the candidate universe");
    const policy = authority.validationAuthority.validationContext.payload.disclosurePolicies.find((item) => item.factId === delta.factId);
    if (policy === undefined) return fail("DELTA_ATTESTATION_STALE", "Delta is outside the frozen disclosure-policy universe");
    if (delta.mode === "HINT") {
      if (!policy.preRevealModes.includes("HINT")) fail("DELTA_ATTESTATION_STALE", "HINT is forbidden by the frozen pre-reveal policy");
    } else if (policy.earliestExplicitAt?.kind === "CHAPTER") {
      if (authority.chapterNumber < policy.earliestExplicitAt.chapterNumber) {
        fail("DELTA_ATTESTATION_STALE", "EXPLICIT disclosure is earlier than frozen chapter authority");
      }
    } else if (policy.earliestExplicitAt?.kind === "EVENT") {
      const earliestEventId = policy.earliestExplicitAt.eventId;
      const event = authority.validationAuthority.eventOrderAuthority.orderedEvents.find((item) => item.eventId === earliestEventId);
      if (event === undefined) fail("STALE_CONTEXT", "EXPLICIT disclosure event is absent from frozen event order");
      fail("UNSUPPORTED_CANON_CONSTRAINT", "V0 cannot prove chapter placement after an event-gated explicit boundary");
    }
    const evidenceByKey = new Map(candidate.readerState.payload.evidenceSpanRefs.map((ref) => [canonicalRevisionKey(ref), ref]));
    for (const ref of delta.evidenceSpanRefs) evidenceByKey.set(canonicalRevisionKey(ref), ref);
    const nextState = {
      manuscriptSnapshotRevision: candidate.readerState.payload.manuscriptSnapshotRevision,
      factId: candidate.factId,
      state: delta.nextState,
      evidenceSpanRefs: [...evidenceByKey.values()].sort((a, b) => {
        const left = canonicalRevisionKey(a);
        const right = canonicalRevisionKey(b);
        return left < right ? -1 : left > right ? 1 : 0;
      }),
    };
    const nextHash = sha256CanonicalJson(nextState as JsonValue);
    return {
      factId: candidate.factId,
      baseRevision: candidate.readerState.readerStateRevision,
      baseState: candidate.readerState.payload,
      nextRevision: {
        authority: candidate.readerState.readerStateRevision.authority,
        artifactId: candidate.readerState.readerStateRevision.artifactId,
        revision: `commit:${nextHash.slice("sha256:".length)}`,
        contentHash: nextHash,
      },
      nextState,
    };
  });
}

export function isScalarReaderGenesisTransitionV0(
  transition: ReaderDisclosureStateTransitionV0,
  envelope: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3,
  validationAuthority: ValidationAttestationAuthorityV0,
  disclosureAuthority: DisclosureDeltaAttestationAuthorityV0,
): boolean {
  const source = envelope.payload.sourceDependency;
  const atoms = validationAuthority.validationContext.payload.canonicalAtoms;
  const atom = atoms.length === 1 && "factId" in atoms[0]! ? atoms[0] : undefined;
  const candidates = disclosureAuthority.candidateSet.payload.candidates;
  const candidate = candidates.length === 1 ? candidates[0] : undefined;
  const policies = validationAuthority.validationContext.payload.disclosurePolicies;
  const policy = policies.length === 1 ? policies[0] : undefined;
  const manuscript = transition.baseState.manuscriptSnapshotRevision;
  if (
    source === null || source.authority !== "codex-store-entry-v0" || !/^v\d+$/u.test(source.revision) ||
    atom === undefined || atom.predicateSchemaId !== "m1.scalar.number" || atom.predicateSchemaVersion !== 0 ||
    atom.entityId !== source.artifactId || atom.factId !== transition.factId || source.revision !== `v${atom.editorialRevision}` ||
    envelope.payload.chapterSpecArtifactId !== envelope.payload.chapterSpecRevision.artifactId ||
    !same(manuscript, envelope.payload.manuscriptSnapshotRevision) ||
    candidate === undefined || candidate.factId !== transition.factId ||
    !same(candidate.readerState.readerStateRevision, transition.baseRevision) ||
    !same(candidate.readerState.payload, transition.baseState) ||
    !same(candidate.readerState.payload.manuscriptSnapshotRevision, disclosureAuthority.candidateSet.payload.manuscriptSnapshotRevision) ||
    policy === undefined || policy.factId !== transition.factId ||
    policy.earliestExplicitAt?.kind !== "CHAPTER" || policy.earliestExplicitAt.chapterNumber !== envelope.payload.chapterNumber ||
    policy.preRevealModes.length !== 1 || policy.preRevealModes[0] !== "NONE" ||
    policy.allowedHintRefs.length !== 0 || policy.forbiddenAliases.length !== 0
  ) return false;
  const atomHash = sha256CanonicalJson(atom as unknown as JsonValue);
  const sourceHandle = {
    stableId: atom.factId,
    authority: `codex-store:${source.artifactId}`,
    revision: source.revision,
    contentHash: atomHash,
  };
  const policyPayload = {
    factId: atom.factId,
    atomHash,
    sourceHandle,
    eventOrderRevision: validationAuthority.eventOrderAuthority.revision,
    manuscriptSnapshotRevision: transition.baseState.manuscriptSnapshotRevision,
  };
  const policyHash = sha256CanonicalJson(policyPayload as unknown as JsonValue);
  const expectedPolicyRevision: RevisionRef = {
    authority: "writer-context-public-disclosure-v0",
    artifactId: `disclosure-policy:${atom.factId}`,
    revision: policyHash,
    contentHash: policyHash,
  };
  return same(policy.authorityRevision, expectedPolicyRevision) &&
    transition.baseRevision.authority === "writer-context-scalar-genesis-v0" &&
    transition.baseRevision.artifactId === `reader-disclosure:${transition.factId}` &&
    transition.baseRevision.revision === `source:${source.revision}:${source.contentHash}` &&
    transition.baseRevision.contentHash === sha256CanonicalJson(transition.baseState as unknown as JsonValue) &&
    transition.baseState.factId === transition.factId &&
    transition.baseState.state === "UNREVEALED" &&
    transition.baseState.evidenceSpanRefs.length === 0 &&
    transition.nextState.state === "EXPLICIT";
}

export function buildArtifactCommitEnvelopeV0(
  authorityCandidate: ArtifactCommitAuthorityV0,
): Readonly<ArtifactCommitEnvelopeV2> {
  const authority = cloneFreeze(authorityCandidate) as ArtifactCommitAuthorityV0;
  const publicationAuthority = verifyArtifactPublicationAuthorityV2(authority.publicationAuthority);
  if (
    authority.chapterSpecArtifactId !== authority.chapterSpecRevision.artifactId ||
    !same(authority.manuscriptSnapshotRevision, authority.disclosureAuthority.candidateSet.payload.manuscriptSnapshotRevision) ||
    publicationAuthority.executionContextId !== authority.writerInvocation.executionContextId ||
    !same(publicationAuthority.compilationKey.chapterSpecRevision, authority.chapterSpecRevision) ||
    !same(publicationAuthority.manuscriptSnapshotRevision, authority.manuscriptSnapshotRevision) ||
    !same(publicationAuthority.sourceDependency, authority.sourceDependency ?? null) ||
    publicationAuthority.invocationAuthorityHash !== authority.writerInvocation.authorityHash ||
    publicationAuthority.validationContextHash !== authority.validationContextHash ||
    publicationAuthority.validationPlanHash !== authority.validationPlanHash
  ) fail("CONTEXT_HASH_MISMATCH", "Commit is outside the exact frozen ChapterSpec/manuscript authority");
  const identityResult = BoundDraftIdentitySchema.safeParse(authority.boundDraftIdentity);
  if (!identityResult.success) fail("INCOMPLETE_CONTEXT_CONTRACT", "Bound draft identity does not match its strict schema");
  const identity = identityResult.data;
  const draftHash = sha256Utf8(authority.draft);
  const invocation = authority.writerInvocation;
  if (
    identity.artifactId !== authority.artifactId || identity.draftContentHash !== draftHash ||
    identity.executionContextId !== invocation.executionContextId ||
    identity.sourceBundleHash !== invocation.bundleHash || identity.sourceAgentContextId !== invocation.agentContextId ||
    identity.producerContextHash !== invocation.authorityHash || invocation.targetAgent !== "WRITER" || invocation.frozenToolCount !== 0
  ) fail("CONTEXT_HASH_MISMATCH", "Draft identity does not match the exact formal Writer invocation");
  const publicationGrant = buildArtifactDraftPublicationGrantV2({
    readyAuthority: publicationAuthority,
    writerInvocationHash: invocation.invocationHash,
    draftContentHash: draftHash,
    boundDraftIdentity: identity,
  });
  const publicationGrantHash = sha256CanonicalJson(publicationGrant as unknown as JsonValue);
  const validation = verifyValidationAttestationV0(authority.validationAttestation, authority.validationAuthority);
  verifyValidationAttestationForDraftBytesV0(validation, authority.draft);
  if (validation.blockingViolationCount !== 0) fail("VALIDATOR_COMPLETION_MISMATCH", "Blocking validation cannot authorize commit");
  const deltaSet = verifyDisclosureDeltaSetEnvelopeV0(
    authority.disclosureAuthority.deltaSet,
    authority.disclosureAuthority.candidateSet,
    authority.disclosureAuthority.evidenceSet,
    authority.disclosureAuthority.expectedCandidateFactSetHash,
    authority.disclosureAuthority.expectedEvidenceSetHash,
  );
  const deltaAttestation = verifyDisclosureDeltaAttestationV0(
    authority.disclosureDeltaAttestation,
    authority.disclosureAuthority,
  );
  if (
    validation.artifactId !== authority.artifactId || validation.draftContentHash !== draftHash ||
    validation.validationPlanHash !== authority.validationPlanHash ||
    authority.validationAuthority.validationContext.validationSubjectHash !== authority.validationContextHash ||
    deltaAttestation.validationAttestationId !== validation.attestationId
  ) fail("CONTEXT_HASH_MISMATCH", "Commit authority identities do not form one exact Writer artifact");
  const transitions = deriveTransitions(authority);
  const validationAuthorityHash = sha256CanonicalJson(authority.validationAuthority as unknown as JsonValue);
  const disclosureAuthorityHash = sha256CanonicalJson(authority.disclosureAuthority as unknown as JsonValue);
  const payload = {
    schemaVersion: "artifact-commit-v2" as const,
    artifactId: authority.artifactId,
    chapterSpecArtifactId: authority.chapterSpecArtifactId,
    chapterSpecRevision: authority.chapterSpecRevision,
    manuscriptSnapshotRevision: authority.manuscriptSnapshotRevision,
    publicationGrantHash,
    chapterNumber: authority.chapterNumber,
    sourceDependency: authority.sourceDependency ?? null,
    expectedChapterHead: authority.expectedChapterHead,
    expectedLifecycle: "PENDING" as const,
    nextLifecycle: "COMMITTED" as const,
    draftUtf8ByteLength: Buffer.byteLength(authority.draft, "utf8"),
    draftUtf8Base64: Buffer.from(authority.draft, "utf8").toString("base64url"),
    draftContentHash: draftHash,
    boundDraftIdentity: identity,
    writerBundleHash: invocation.bundleHash,
    writerAgentContextId: invocation.agentContextId,
    writerExecutionContextId: invocation.executionContextId,
    writerProducerContextHash: invocation.authorityHash,
    writerInvocationHash: invocation.invocationHash,
    validationContextHash: authority.validationContextHash,
    validationPlanHash: authority.validationPlanHash,
    validationAuthorityHash,
    disclosureAuthorityHash,
    validationAttestation: validation,
    disclosureCandidateSet: authority.disclosureAuthority.candidateSet,
    disclosureEvidenceSet: authority.disclosureAuthority.evidenceSet,
    disclosureDeltaSet: deltaSet,
    disclosureDeltaAttestation: deltaAttestation,
    candidateFactSetHash: authority.disclosureAuthority.expectedCandidateFactSetHash,
    evidenceSetHash: authority.disclosureAuthority.expectedEvidenceSetHash,
    readerStateTransitions: transitions,
    validationPolicyVersion: validation.validationPolicyVersion,
    extractionPolicyVersion: deltaSet.payload.extractionPolicyVersion,
    extractorVersion: deltaAttestation.extractorVersion,
    disclosureReducerVersion: deltaAttestation.disclosureReducerVersion,
    commitPolicyVersion: authority.expectedCommitPolicyVersion,
  };
  const parsed = ArtifactCommitEnvelopeV2Schema.safeParse({ artifactCommitHash: sha256CanonicalJson(payload as JsonValue), payload });
  if (!parsed.success) return fail("INCOMPLETE_CONTEXT_CONTRACT", `Derived artifact commit does not match its strict schema: ${parsed.error.issues[0]?.path.join(".") ?? "unknown"}`);
  return cloneFreeze(parsed.data);
}

export function buildArtifactCommitEnvelopeV3(
  authorityCandidate: ArtifactCommitAuthorityV3,
): Readonly<ArtifactCommitEnvelopeV3> {
  const authority = cloneFreeze(authorityCandidate) as ArtifactCommitAuthorityV3;
  const publicationAuthority = verifyArtifactPublicationAuthorityV3(authority.publicationAuthority);
  const invocation = authority.producerInvocation;
  if (
    authority.chapterSpecArtifactId !== authority.chapterSpecRevision.artifactId ||
    !same(authority.manuscriptSnapshotRevision, authority.disclosureAuthority.candidateSet.payload.manuscriptSnapshotRevision) ||
    publicationAuthority.executionContextId !== invocation.executionContextId ||
    publicationAuthority.producerAgent !== authority.producerAgent ||
    publicationAuthority.parentDraftHash !== authority.parentDraftHash ||
    publicationAuthority.producerBundleHash !== invocation.bundleHash ||
    publicationAuthority.producerAgentContextId !== invocation.agentContextId ||
    publicationAuthority.producerContextHash !== invocation.authorityHash ||
    publicationAuthority.formalChainAuthorityHash !== authority.formalChainAuthorityHash ||
    !same(publicationAuthority.compilationKey.chapterSpecRevision, authority.chapterSpecRevision) ||
    !same(publicationAuthority.manuscriptSnapshotRevision, authority.manuscriptSnapshotRevision) ||
    !same(publicationAuthority.sourceDependency, authority.sourceDependency ?? null) ||
    publicationAuthority.validationContextHash !== authority.validationContextHash ||
    publicationAuthority.validationPlanHash !== authority.validationPlanHash
  ) fail("CONTEXT_HASH_MISMATCH", "V3 commit is outside its exact final publication authority");
  if (
    authority.producerAgent !== "REVISER" || invocation.targetAgent !== "REVISER" ||
    authority.parentDraftHash === null || invocation.frozenToolCount !== 0
  ) fail("CONTRACT_EDGE_MISMATCH", "Task 18 V3 commit requires one tool-free Reviser child draft");
  const identityResult = BoundDraftIdentitySchema.safeParse(authority.boundDraftIdentity);
  if (!identityResult.success) fail("INCOMPLETE_CONTEXT_CONTRACT", "V3 bound draft identity does not match its strict schema");
  const identity = identityResult.data;
  const draftHash = sha256Utf8(authority.draft);
  if (
    identity.artifactId !== authority.artifactId || identity.draftContentHash !== draftHash ||
    identity.executionContextId !== invocation.executionContextId ||
    identity.sourceBundleHash !== invocation.bundleHash || identity.sourceAgentContextId !== invocation.agentContextId ||
    identity.producerContextHash !== invocation.authorityHash
  ) fail("CONTEXT_HASH_MISMATCH", "V3 draft identity does not match the exact Reviser invocation");
  const publicationGrant = buildArtifactDraftPublicationGrantV3({
    readyAuthority: {
      schemaVersion: "artifact-publication-authority-v2",
      executionContextId: publicationAuthority.executionContextId,
      compilationKey: publicationAuthority.compilationKey,
      compilationKeyHash: publicationAuthority.compilationKeyHash,
      manuscriptSnapshotRevision: publicationAuthority.manuscriptSnapshotRevision,
      sourceDependency: publicationAuthority.sourceDependency,
      invocationAuthorityHash: publicationAuthority.invocationAuthorityHash,
      validationContextHash: publicationAuthority.validationContextHash,
      validationPlanHash: publicationAuthority.validationPlanHash,
      writerAgentContextId: publicationAuthority.writerAgentContextId,
      machineTokenAuthorityHash: publicationAuthority.machineTokenAuthorityHash,
      bundleHash: publicationAuthority.bundleHash,
    },
    finalAuthority: publicationAuthority,
    producerInvocationHash: invocation.invocationHash,
    draftContentHash: draftHash,
    boundDraftIdentity: identity,
  });
  const publicationGrantHash = sha256CanonicalJson(publicationGrant as unknown as JsonValue);
  const validation = verifyValidationAttestationV0(authority.validationAttestation, authority.validationAuthority);
  verifyValidationAttestationForDraftBytesV0(validation, authority.draft);
  if (validation.blockingViolationCount !== 0) fail("VALIDATOR_COMPLETION_MISMATCH", "Blocking V3 validation cannot authorize commit");
  const deltaSet = verifyDisclosureDeltaSetEnvelopeV0(
    authority.disclosureAuthority.deltaSet,
    authority.disclosureAuthority.candidateSet,
    authority.disclosureAuthority.evidenceSet,
    authority.disclosureAuthority.expectedCandidateFactSetHash,
    authority.disclosureAuthority.expectedEvidenceSetHash,
  );
  const deltaAttestation = verifyDisclosureDeltaAttestationV0(
    authority.disclosureDeltaAttestation,
    authority.disclosureAuthority,
  );
  if (
    validation.artifactId !== authority.artifactId || validation.draftContentHash !== draftHash ||
    validation.validationPlanHash !== authority.validationPlanHash ||
    authority.validationAuthority.validationContext.validationSubjectHash !== authority.validationContextHash ||
    deltaAttestation.validationAttestationId !== validation.attestationId
  ) fail("CONTEXT_HASH_MISMATCH", "V3 commit authorities do not form one exact Reviser artifact");
  const transitions = deriveTransitions(authority);
  const validationAuthorityHash = sha256CanonicalJson(authority.validationAuthority as unknown as JsonValue);
  const disclosureAuthorityHash = sha256CanonicalJson(authority.disclosureAuthority as unknown as JsonValue);
  const payload = {
    schemaVersion: "artifact-commit-v3" as const,
    artifactId: authority.artifactId,
    chapterSpecArtifactId: authority.chapterSpecArtifactId,
    chapterSpecRevision: authority.chapterSpecRevision,
    manuscriptSnapshotRevision: authority.manuscriptSnapshotRevision,
    publicationGrantHash,
    chapterNumber: authority.chapterNumber,
    sourceDependency: authority.sourceDependency ?? null,
    expectedChapterHead: authority.expectedChapterHead,
    expectedLifecycle: "PENDING" as const,
    nextLifecycle: "COMMITTED" as const,
    draftUtf8ByteLength: Buffer.byteLength(authority.draft, "utf8"),
    draftUtf8Base64: Buffer.from(authority.draft, "utf8").toString("base64url"),
    draftContentHash: draftHash,
    boundDraftIdentity: identity,
    producerAgent: authority.producerAgent,
    parentDraftHash: authority.parentDraftHash,
    producerBundleHash: invocation.bundleHash,
    producerAgentContextId: invocation.agentContextId,
    producerExecutionContextId: invocation.executionContextId,
    producerContextHash: invocation.authorityHash,
    producerInvocationHash: invocation.invocationHash,
    formalChainAuthorityHash: authority.formalChainAuthorityHash,
    validationContextHash: authority.validationContextHash,
    validationPlanHash: authority.validationPlanHash,
    validationAuthorityHash,
    disclosureAuthorityHash,
    validationAttestation: validation,
    disclosureCandidateSet: authority.disclosureAuthority.candidateSet,
    disclosureEvidenceSet: authority.disclosureAuthority.evidenceSet,
    disclosureDeltaSet: deltaSet,
    disclosureDeltaAttestation: deltaAttestation,
    candidateFactSetHash: authority.disclosureAuthority.expectedCandidateFactSetHash,
    evidenceSetHash: authority.disclosureAuthority.expectedEvidenceSetHash,
    readerStateTransitions: transitions,
    validationPolicyVersion: validation.validationPolicyVersion,
    extractionPolicyVersion: deltaSet.payload.extractionPolicyVersion,
    extractorVersion: deltaAttestation.extractorVersion,
    disclosureReducerVersion: deltaAttestation.disclosureReducerVersion,
    commitPolicyVersion: authority.expectedCommitPolicyVersion,
  };
  const parsed = ArtifactCommitEnvelopeV3Schema.safeParse({ artifactCommitHash: sha256CanonicalJson(payload as JsonValue), payload });
  if (!parsed.success) return fail("INCOMPLETE_CONTEXT_CONTRACT", `Derived V3 artifact commit does not match its strict schema: ${parsed.error.issues[0]?.path.join(".") ?? "unknown"}`);
  return cloneFreeze(parsed.data);
}

export function verifyArtifactCommitEnvelopeV3(candidate: unknown): Readonly<ArtifactCommitEnvelopeV3> {
  const original = canonical(candidate, "artifact V3 commit envelope");
  const parsed = ArtifactCommitEnvelopeV3Schema.safeParse(JSON.parse(original));
  if (!parsed.success || canonical(parsed.data, "parsed V3 artifact commit") !== original) {
    return fail("CONTEXT_HASH_MISMATCH", "Artifact V3 commit requires strict no-repair parsing");
  }
  if (parsed.data.artifactCommitHash !== sha256CanonicalJson(parsed.data.payload as JsonValue)) {
    return fail("CONTEXT_HASH_MISMATCH", "Artifact V3 commit hash is stale");
  }
  const draftBytes = Buffer.from(parsed.data.payload.draftUtf8Base64, "base64url");
  if (
    draftBytes.toString("base64url") !== parsed.data.payload.draftUtf8Base64 ||
    draftBytes.byteLength !== parsed.data.payload.draftUtf8ByteLength ||
    sha256Utf8(draftBytes.toString("utf8")) !== parsed.data.payload.draftContentHash ||
    parsed.data.payload.boundDraftIdentity.draftContentHash !== parsed.data.payload.draftContentHash ||
    parsed.data.payload.boundDraftIdentity.producerContextHash !== parsed.data.payload.producerContextHash ||
    parsed.data.payload.producerAgent !== "REVISER" || parsed.data.payload.parentDraftHash === null
  ) return fail("CONTEXT_HASH_MISMATCH", "Artifact V3 draft/provenance identity is stale");
  return cloneFreeze(parsed.data);
}

export function verifyArtifactCommitEnvelopeV0(candidate: unknown): Readonly<ArtifactCommitEnvelopeV2> {
  const original = canonical(candidate, "artifact commit envelope");
  const parsed = ArtifactCommitEnvelopeV2Schema.safeParse(JSON.parse(original));
  if (!parsed.success || canonical(parsed.data, "parsed artifact commit") !== original) {
    return fail("CONTEXT_HASH_MISMATCH", "Artifact commit requires strict no-repair parsing");
  }
  if (parsed.data.artifactCommitHash !== sha256CanonicalJson(parsed.data.payload as JsonValue)) {
    return fail("CONTEXT_HASH_MISMATCH", "Artifact commit hash is stale");
  }
  const draftBytes = Buffer.from(parsed.data.payload.draftUtf8Base64, "base64url");
  if (
    draftBytes.toString("base64url") !== parsed.data.payload.draftUtf8Base64 ||
    draftBytes.byteLength !== parsed.data.payload.draftUtf8ByteLength ||
    sha256Utf8(draftBytes.toString("utf8")) !== parsed.data.payload.draftContentHash ||
    parsed.data.payload.boundDraftIdentity.draftContentHash !== parsed.data.payload.draftContentHash
  ) return fail("CONTEXT_HASH_MISMATCH", "Artifact commit draft bytes/hash identity is stale");
  return cloneFreeze(parsed.data);
}

export function verifyArtifactCommitAuthorityBlobsV0(
  envelopeCandidate: unknown,
  validationAuthorityCandidate: unknown,
  disclosureAuthorityCandidate: unknown,
  publicationGrantCandidate: unknown,
): Readonly<ArtifactCommitEnvelopeV2> {
  const envelope = verifyArtifactCommitEnvelopeV0(envelopeCandidate);
  const validationAuthority = cloneFreeze(validationAuthorityCandidate) as ValidationAttestationAuthorityV0;
  const disclosureAuthority = cloneFreeze(disclosureAuthorityCandidate) as DisclosureDeltaAttestationAuthorityV0;
  const publicationGrant = verifyArtifactDraftPublicationGrantV2(publicationGrantCandidate);
  const publicationAuthority = publicationGrant.readyAuthority;
  if (
    sha256CanonicalJson(validationAuthority as unknown as JsonValue) !== envelope.payload.validationAuthorityHash ||
    sha256CanonicalJson(disclosureAuthority as unknown as JsonValue) !== envelope.payload.disclosureAuthorityHash ||
    sha256CanonicalJson(publicationGrant as unknown as JsonValue) !== envelope.payload.publicationGrantHash ||
    publicationGrant.draftContentHash !== envelope.payload.draftContentHash ||
    publicationGrant.writerInvocationHash !== envelope.payload.writerInvocationHash ||
    !same(publicationGrant.boundDraftIdentity, envelope.payload.boundDraftIdentity)
  ) fail("CONTEXT_HASH_MISMATCH", "Artifact attestation authority blob hash is stale");
  if (!same(disclosureAuthority.validationAuthority, validationAuthority)) {
    fail("CONTEXT_HASH_MISMATCH", "Disclosure authority does not embed the exact retained validation authority");
  }
  const rebuilt = buildArtifactCommitEnvelopeV0({
    artifactId: envelope.payload.artifactId,
    chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
    chapterSpecRevision: envelope.payload.chapterSpecRevision,
    manuscriptSnapshotRevision: envelope.payload.manuscriptSnapshotRevision,
    chapterNumber: envelope.payload.chapterNumber,
    ...(envelope.payload.sourceDependency === null ? {} : { sourceDependency: envelope.payload.sourceDependency }),
    expectedChapterHead: envelope.payload.expectedChapterHead,
    draft: Buffer.from(envelope.payload.draftUtf8Base64, "base64url").toString("utf8"),
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
    writerInvocation: {
      invocationHash: envelope.payload.writerInvocationHash,
      authorityHash: envelope.payload.writerProducerContextHash,
      bundleHash: envelope.payload.writerBundleHash,
      agentContextId: envelope.payload.writerAgentContextId,
      executionContextId: envelope.payload.writerExecutionContextId,
      targetAgent: "WRITER",
      frozenToolCount: 0,
    },
    validationContextHash: envelope.payload.validationContextHash,
    validationPlanHash: envelope.payload.validationPlanHash,
    validationAttestation: envelope.payload.validationAttestation,
    validationAuthority,
    disclosureDeltaAttestation: envelope.payload.disclosureDeltaAttestation,
    disclosureAuthority,
    expectedCommitPolicyVersion: envelope.payload.commitPolicyVersion,
    publicationAuthority,
  });
  if (!same(rebuilt, envelope)) fail("CONTEXT_HASH_MISMATCH", "Artifact commit cannot be rederived from retained authority blobs");
  return envelope;
}

export function verifyArtifactCommitAuthorityBlobsV3(
  envelopeCandidate: unknown,
  validationAuthorityCandidate: unknown,
  disclosureAuthorityCandidate: unknown,
  publicationGrantCandidate: unknown,
): Readonly<ArtifactCommitEnvelopeV3> {
  const envelope = verifyArtifactCommitEnvelopeV3(envelopeCandidate);
  const validationAuthority = cloneFreeze(validationAuthorityCandidate) as ValidationAttestationAuthorityV0;
  const disclosureAuthority = cloneFreeze(disclosureAuthorityCandidate) as DisclosureDeltaAttestationAuthorityV0;
  const publicationGrant = verifyArtifactDraftPublicationGrantV3(publicationGrantCandidate);
  if (
    sha256CanonicalJson(validationAuthority as unknown as JsonValue) !== envelope.payload.validationAuthorityHash ||
    sha256CanonicalJson(disclosureAuthority as unknown as JsonValue) !== envelope.payload.disclosureAuthorityHash ||
    sha256CanonicalJson(publicationGrant as unknown as JsonValue) !== envelope.payload.publicationGrantHash ||
    publicationGrant.draftContentHash !== envelope.payload.draftContentHash ||
    publicationGrant.producerInvocationHash !== envelope.payload.producerInvocationHash ||
    publicationGrant.finalAuthority.producerAgent !== envelope.payload.producerAgent ||
    publicationGrant.finalAuthority.parentDraftHash !== envelope.payload.parentDraftHash ||
    publicationGrant.finalAuthority.producerContextHash !== envelope.payload.producerContextHash ||
    publicationGrant.finalAuthority.formalChainAuthorityHash !== envelope.payload.formalChainAuthorityHash ||
    !same(publicationGrant.boundDraftIdentity, envelope.payload.boundDraftIdentity)
  ) fail("CONTEXT_HASH_MISMATCH", "Artifact V3 attestation authority blob hash is stale");
  if (!same(disclosureAuthority.validationAuthority, validationAuthority)) {
    fail("CONTEXT_HASH_MISMATCH", "V3 disclosure authority does not embed the exact retained validation authority");
  }
  const rebuilt = buildArtifactCommitEnvelopeV3({
    artifactId: envelope.payload.artifactId,
    chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
    chapterSpecRevision: envelope.payload.chapterSpecRevision,
    manuscriptSnapshotRevision: envelope.payload.manuscriptSnapshotRevision,
    chapterNumber: envelope.payload.chapterNumber,
    ...(envelope.payload.sourceDependency === null ? {} : { sourceDependency: envelope.payload.sourceDependency }),
    expectedChapterHead: envelope.payload.expectedChapterHead,
    draft: Buffer.from(envelope.payload.draftUtf8Base64, "base64url").toString("utf8"),
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
    producerAgent: envelope.payload.producerAgent,
    parentDraftHash: envelope.payload.parentDraftHash,
    producerInvocation: {
      invocationHash: envelope.payload.producerInvocationHash,
      authorityHash: envelope.payload.producerContextHash,
      bundleHash: envelope.payload.producerBundleHash,
      agentContextId: envelope.payload.producerAgentContextId,
      executionContextId: envelope.payload.producerExecutionContextId,
      targetAgent: envelope.payload.producerAgent,
      frozenToolCount: 0,
    },
    formalChainAuthorityHash: envelope.payload.formalChainAuthorityHash,
    validationContextHash: envelope.payload.validationContextHash,
    validationPlanHash: envelope.payload.validationPlanHash,
    validationAttestation: envelope.payload.validationAttestation,
    validationAuthority,
    disclosureDeltaAttestation: envelope.payload.disclosureDeltaAttestation,
    disclosureAuthority,
    expectedCommitPolicyVersion: envelope.payload.commitPolicyVersion,
    publicationAuthority: publicationGrant.finalAuthority,
  });
  if (!same(rebuilt, envelope)) fail("CONTEXT_HASH_MISMATCH", "Artifact V3 commit cannot be rederived from retained authority blobs");
  return envelope;
}

export function commitArtifactV0(
  authority: ArtifactCommitAuthorityV0,
  store: ArtifactCommitStoreV0,
): Readonly<CommittedArtifactReceiptV0> {
  const envelope = buildArtifactCommitEnvelopeV0(authority);
  const receipt = (): Readonly<CommittedArtifactReceiptV0> => {
    const receiptResult = CommittedArtifactReceiptV0Schema.safeParse({
      status: "COMMITTED",
      artifactId: envelope.payload.artifactId,
      artifactCommitHash: envelope.artifactCommitHash,
      draftContentHash: envelope.payload.draftContentHash,
      executionContextId: envelope.payload.writerExecutionContextId,
    });
    if (!receiptResult.success) fail("INCOMPLETE_CONTEXT_CONTRACT", "Derived committed receipt does not match its strict schema");
    return cloneFreeze(receiptResult.data);
  };
  const existing = store.readArtifact(envelope.payload.artifactId);
  if (existing.state === "COMMITTED") {
    if (!same(existing.commit, envelope)) fail("CONTEXT_HASH_MISMATCH", "Artifact identity is already committed to divergent authority");
    return receipt();
  }
  const currentHead = store.readChapterHead(envelope.payload.chapterNumber);
  const actualPredecessor: ArtifactChapterHeadPredecessorV0 | null = currentHead.state === "PRESENT" ? {
    chapterNumber: currentHead.head.chapterNumber,
    revision: currentHead.head.revision,
    artifactId: currentHead.head.artifactId,
    artifactCommitHash: currentHead.head.artifactCommitHash,
    headHash: currentHead.head.headHash,
  } : null;
  if (!same(actualPredecessor, envelope.payload.expectedChapterHead)) {
    fail("DELTA_ATTESTATION_STALE", "Prepared artifact predecessor is no longer the exact chapter head");
  }
  const chapterHead = buildArtifactChapterHeadV0({
    chapterNumber: envelope.payload.chapterNumber,
    revision: actualPredecessor === null ? 1 : actualPredecessor.revision + 1,
    artifactId: envelope.payload.artifactId,
    artifactCommitHash: envelope.artifactCommitHash,
    predecessorHeadHash: actualPredecessor?.headHash ?? null,
  });
  const pending = buildArtifactPendingRecordV0({
    artifactId: envelope.payload.artifactId,
    chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
    chapterSpecRevision: envelope.payload.chapterSpecRevision,
    manuscriptSnapshotRevision: envelope.payload.manuscriptSnapshotRevision,
    publicationGrantHash: envelope.payload.publicationGrantHash,
    chapterNumber: envelope.payload.chapterNumber,
    ...(envelope.payload.sourceDependency === null ? {} : { sourceDependency: envelope.payload.sourceDependency }),
    draftContentHash: envelope.payload.draftContentHash,
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
    intendedArtifactCommitHash: envelope.artifactCommitHash,
    expectedChapterHead: envelope.payload.expectedChapterHead,
  });
  const publicationGrant = buildArtifactDraftPublicationGrantV2({
    readyAuthority: authority.publicationAuthority,
    writerInvocationHash: authority.writerInvocation.invocationHash,
    draftContentHash: envelope.payload.draftContentHash,
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
  });
  const grantStatus = store.compareAndSetPublicationGrant(publicationGrant);
  if (grantStatus === "CONFLICT") fail("CONTEXT_HASH_MISMATCH", "Artifact draft publication grant conflicts with retained READY authority");
  const authorityBlobs = [
    [envelope.payload.validationAuthorityHash, authority.validationAuthority],
    [envelope.payload.disclosureAuthorityHash, authority.disclosureAuthority],
  ] as const;
  for (const [key, value] of authorityBlobs) {
    const written = store.compareAndSetAuthorityBlob(key, cloneFreeze(value) as unknown as JsonValue);
    if (written === "CONFLICT") fail("CONTEXT_HASH_MISMATCH", "Artifact attestation authority blob conflicts with retained bytes");
  }
  const prepared = store.compareAndSetPending(pending);
  if (prepared === "CONFLICT") fail("CONTEXT_HASH_MISMATCH", "Artifact PENDING identity or intended authority conflicts with retained authority");
  const status = store.atomicCommit({
    pending,
    envelope,
    transitions: envelope.payload.readerStateTransitions,
    expectedChapterHeadHash: envelope.payload.expectedChapterHead?.headHash ?? null,
    chapterHead,
  });
  if (status === "CONFLICT") fail("DELTA_ATTESTATION_STALE", "Artifact or reader-state CAS base is stale");
  const reread = store.readArtifact(envelope.payload.artifactId);
  if (reread.state !== "COMMITTED" || !same(reread.commit, envelope)) {
    fail("CONTEXT_HASH_MISMATCH", "Committed artifact did not reread as exact journal authority");
  }
  return receipt();
}

export function commitArtifactV3(
  authority: ArtifactCommitAuthorityV3,
  store: ArtifactCommitStoreV0,
): Readonly<CommittedArtifactReceiptV0> {
  const envelope = buildArtifactCommitEnvelopeV3(authority);
  const receipt = (): Readonly<CommittedArtifactReceiptV0> => {
    const receiptResult = CommittedArtifactReceiptV0Schema.safeParse({
      status: "COMMITTED",
      artifactId: envelope.payload.artifactId,
      artifactCommitHash: envelope.artifactCommitHash,
      draftContentHash: envelope.payload.draftContentHash,
      executionContextId: envelope.payload.producerExecutionContextId,
    });
    if (!receiptResult.success) fail("INCOMPLETE_CONTEXT_CONTRACT", "Derived V3 committed receipt does not match its strict schema");
    return cloneFreeze(receiptResult.data);
  };
  const existing = store.readArtifact(envelope.payload.artifactId);
  if (existing.state === "COMMITTED") {
    if (!same(existing.commit, envelope)) fail("CONTEXT_HASH_MISMATCH", "V3 artifact identity is already committed to divergent authority");
    return receipt();
  }
  const currentHead = store.readChapterHead(envelope.payload.chapterNumber);
  const actualPredecessor: ArtifactChapterHeadPredecessorV0 | null = currentHead.state === "PRESENT" ? {
    chapterNumber: currentHead.head.chapterNumber,
    revision: currentHead.head.revision,
    artifactId: currentHead.head.artifactId,
    artifactCommitHash: currentHead.head.artifactCommitHash,
    headHash: currentHead.head.headHash,
  } : null;
  if (!same(actualPredecessor, envelope.payload.expectedChapterHead)) {
    fail("DELTA_ATTESTATION_STALE", "Prepared V3 artifact predecessor is no longer the exact chapter head");
  }
  const chapterHead = buildArtifactChapterHeadV0({
    chapterNumber: envelope.payload.chapterNumber,
    revision: actualPredecessor === null ? 1 : actualPredecessor.revision + 1,
    artifactId: envelope.payload.artifactId,
    artifactCommitHash: envelope.artifactCommitHash,
    predecessorHeadHash: actualPredecessor?.headHash ?? null,
  });
  const pending = buildArtifactPendingRecordV3({
    artifactId: envelope.payload.artifactId,
    chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
    chapterSpecRevision: envelope.payload.chapterSpecRevision,
    manuscriptSnapshotRevision: envelope.payload.manuscriptSnapshotRevision,
    publicationGrantHash: envelope.payload.publicationGrantHash,
    chapterNumber: envelope.payload.chapterNumber,
    ...(envelope.payload.sourceDependency === null ? {} : { sourceDependency: envelope.payload.sourceDependency }),
    draftContentHash: envelope.payload.draftContentHash,
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
    producerAgent: envelope.payload.producerAgent,
    parentDraftHash: envelope.payload.parentDraftHash,
    producerContextHash: envelope.payload.producerContextHash,
    formalChainAuthorityHash: envelope.payload.formalChainAuthorityHash,
    intendedArtifactCommitHash: envelope.artifactCommitHash,
    expectedChapterHead: envelope.payload.expectedChapterHead,
  });
  const retainedReadyAuthority: ArtifactPublicationAuthorityV2 = {
    schemaVersion: "artifact-publication-authority-v2",
    executionContextId: authority.publicationAuthority.executionContextId,
    compilationKey: authority.publicationAuthority.compilationKey,
    compilationKeyHash: authority.publicationAuthority.compilationKeyHash,
    manuscriptSnapshotRevision: authority.publicationAuthority.manuscriptSnapshotRevision,
    sourceDependency: authority.publicationAuthority.sourceDependency,
    invocationAuthorityHash: authority.publicationAuthority.invocationAuthorityHash,
    validationContextHash: authority.publicationAuthority.validationContextHash,
    validationPlanHash: authority.publicationAuthority.validationPlanHash,
    writerAgentContextId: authority.publicationAuthority.writerAgentContextId,
    machineTokenAuthorityHash: authority.publicationAuthority.machineTokenAuthorityHash,
    bundleHash: authority.publicationAuthority.bundleHash,
  };
  const publicationGrant = buildArtifactDraftPublicationGrantV3({
    readyAuthority: retainedReadyAuthority,
    finalAuthority: authority.publicationAuthority,
    producerInvocationHash: authority.producerInvocation.invocationHash,
    draftContentHash: envelope.payload.draftContentHash,
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
  });
  const grantStatus = store.compareAndSetPublicationGrant(publicationGrant);
  if (grantStatus === "CONFLICT") fail("CONTEXT_HASH_MISMATCH", "Artifact V3 draft publication grant conflicts with retained authority");
  const authorityBlobs = [
    [envelope.payload.validationAuthorityHash, authority.validationAuthority],
    [envelope.payload.disclosureAuthorityHash, authority.disclosureAuthority],
  ] as const;
  for (const [key, value] of authorityBlobs) {
    const written = store.compareAndSetAuthorityBlob(key, cloneFreeze(value) as unknown as JsonValue);
    if (written === "CONFLICT") fail("CONTEXT_HASH_MISMATCH", "Artifact V3 attestation authority blob conflicts with retained bytes");
  }
  const prepared = store.compareAndSetPending(pending);
  if (prepared === "CONFLICT") fail("CONTEXT_HASH_MISMATCH", "Artifact V3 PENDING identity or intended authority conflicts with retained authority");
  const status = store.atomicCommit({
    pending,
    envelope,
    transitions: envelope.payload.readerStateTransitions,
    expectedChapterHeadHash: envelope.payload.expectedChapterHead?.headHash ?? null,
    chapterHead,
  });
  if (status === "CONFLICT") fail("DELTA_ATTESTATION_STALE", "Artifact V3 or reader-state CAS base is stale");
  const reread = store.readArtifact(envelope.payload.artifactId);
  if (reread.state !== "COMMITTED" || !same(reread.commit, envelope)) {
    fail("CONTEXT_HASH_MISMATCH", "Committed V3 artifact did not reread as exact journal authority");
  }
  return receipt();
}

function artifactCommitStoreForOwnerV0(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
): ArtifactCommitStoreV0 {
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || entry.owner !== owner) {
    fail("CONTEXT_HASH_MISMATCH", "artifact commit persistence capability is not owned by this runtime");
  }
  return entry.store;
}

/** Internal finalization seam: derives predecessor authority and publishes only the active exact tuple. */
export function commitArtifactForRuntimeV0(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  publicationAuthority: ArtifactCommitPublicationAuthorityV0,
  authorityCandidate: Omit<ArtifactCommitAuthorityV0, "expectedChapterHead">,
): Readonly<CommittedArtifactReceiptV0> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const store = artifactCommitStoreForRuntimeV0(capability, owner, publicationAuthority);
  const authority = cloneFreeze(authorityCandidate);
  assertBoundDraftPublicationAuthorityV0(authority.boundDraftIdentity, publicationAuthority);
  if (
    authority.artifactId !== publicationArtifactIdV0(publicationAuthority) ||
    sha256Utf8(authority.draft) !== publicationAuthority.draftContentHash ||
    authority.writerInvocation.executionContextId !== publicationAuthority.executionContextId ||
    authority.writerInvocation.authorityHash !== publicationAuthority.invocationAuthorityHash ||
    !same(authority.chapterSpecRevision, publicationAuthority.chapterSpecRevision) ||
    !same(authority.manuscriptSnapshotRevision, publicationAuthority.manuscriptSnapshotRevision)
    || !same(authority.publicationAuthority, publicationAuthority.retainedReadyAuthority)
  ) fail("CONTEXT_HASH_MISMATCH", "artifact finalization input differs from the active Pipeline publication tuple");
  const retained = store.readArtifact(authority.artifactId);
  let expectedChapterHead: ArtifactChapterHeadPredecessorV0 | null;
  if (retained.state === "PENDING") {
    expectedChapterHead = retained.pending.expectedChapterHead;
  } else if (retained.state === "COMMITTED") {
    expectedChapterHead = retained.commit.payload.expectedChapterHead;
  } else {
    const chapterHead = store.readChapterHead(authority.chapterNumber);
    expectedChapterHead = chapterHead.state === "ABSENT" ? null : {
      chapterNumber: chapterHead.head.chapterNumber,
      revision: chapterHead.head.revision,
      artifactId: chapterHead.head.artifactId,
      artifactCommitHash: chapterHead.head.artifactCommitHash,
      headHash: chapterHead.head.headHash,
    };
  }
  const intendedAuthority = cloneFreeze({ ...authority, expectedChapterHead });
  const intendedEnvelope = buildArtifactCommitEnvelopeV0(intendedAuthority);
  const committedReceipt = commitArtifactV0(intendedAuthority, store);
  if (committedReceipt.artifactCommitHash !== intendedEnvelope.artifactCommitHash) {
    fail("CONTEXT_HASH_MISMATCH", "runtime commit receipt differs from its complete intended envelope");
  }
  pipelineIntendedArtifactCommits.set(committedReceipt, Object.freeze({
    capability,
    owner,
    publicationAuthority: cloneFreeze(publicationAuthority),
    envelope: intendedEnvelope,
  }));
  return committedReceipt;
}

export function commitArtifactForRuntimeV3(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  publicationAuthority: ArtifactCommitPublicationAuthorityV3,
  authorityCandidate: Omit<ArtifactCommitAuthorityV3, "expectedChapterHead">,
): Readonly<CommittedArtifactReceiptV0> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const store = artifactCommitStoreForRuntimeV3(capability, owner, publicationAuthority);
  const authority = cloneFreeze(authorityCandidate);
  assertBoundDraftPublicationAuthorityV3(authority.boundDraftIdentity, publicationAuthority);
  if (
    authority.artifactId !== publicationArtifactIdV3(publicationAuthority) ||
    authority.producerAgent !== publicationAuthority.producerAgent ||
    authority.parentDraftHash !== publicationAuthority.parentDraftHash ||
    authority.formalChainAuthorityHash !== publicationAuthority.formalChainAuthorityHash ||
    sha256Utf8(authority.draft) !== publicationAuthority.draftContentHash ||
    authority.producerInvocation.executionContextId !== publicationAuthority.executionContextId ||
    authority.producerInvocation.invocationHash !== publicationAuthority.producerInvocationHash ||
    authority.producerInvocation.authorityHash !== publicationAuthority.finalPublicationAuthority.producerContextHash ||
    authority.producerInvocation.bundleHash !== publicationAuthority.producerBundleHash ||
    authority.producerInvocation.agentContextId !== publicationAuthority.producerAgentContextId ||
    !same(authority.chapterSpecRevision, publicationAuthority.chapterSpecRevision) ||
    !same(authority.manuscriptSnapshotRevision, publicationAuthority.manuscriptSnapshotRevision) ||
    !same(authority.publicationAuthority, publicationAuthority.finalPublicationAuthority)
  ) fail("CONTEXT_HASH_MISMATCH", "V3 artifact finalization input differs from the active Pipeline publication tuple");
  const retained = store.readArtifact(authority.artifactId);
  let expectedChapterHead: ArtifactChapterHeadPredecessorV0 | null;
  if (retained.state === "PENDING") {
    if (retained.pending.schemaVersion !== "artifact-pending-v3") fail("CONTEXT_HASH_MISMATCH", "Writer V2 PENDING record cannot resume a V3 finalization");
    expectedChapterHead = retained.pending.expectedChapterHead;
  } else if (retained.state === "COMMITTED") {
    if (retained.commit.payload.schemaVersion !== "artifact-commit-v3") fail("CONTEXT_HASH_MISMATCH", "Writer V2 commit cannot resume a V3 finalization");
    expectedChapterHead = retained.commit.payload.expectedChapterHead;
  } else {
    const chapterHead = store.readChapterHead(authority.chapterNumber);
    expectedChapterHead = chapterHead.state === "ABSENT" ? null : {
      chapterNumber: chapterHead.head.chapterNumber,
      revision: chapterHead.head.revision,
      artifactId: chapterHead.head.artifactId,
      artifactCommitHash: chapterHead.head.artifactCommitHash,
      headHash: chapterHead.head.headHash,
    };
  }
  const intendedAuthority = cloneFreeze({ ...authority, expectedChapterHead });
  const intendedEnvelope = buildArtifactCommitEnvelopeV3(intendedAuthority);
  const committedReceipt = commitArtifactV3(intendedAuthority, store);
  if (committedReceipt.artifactCommitHash !== intendedEnvelope.artifactCommitHash) {
    fail("CONTEXT_HASH_MISMATCH", "runtime V3 commit receipt differs from its complete intended envelope");
  }
  pipelineIntendedArtifactCommits.set(committedReceipt, Object.freeze({
    capability,
    owner,
    publicationAuthority: cloneFreeze(publicationAuthority),
    envelope: intendedEnvelope,
  }));
  return committedReceipt;
}

function parseCommittedReceiptV0(candidate: unknown): Readonly<CommittedArtifactReceiptV0> {
  const original = canonical(candidate, "committed artifact receipt");
  const parsed = CommittedArtifactReceiptV0Schema.safeParse(JSON.parse(original));
  if (
    !parsed.success ||
    canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify(JSON.parse(original) as JsonValue)
  ) {
    fail("CONTEXT_HASH_MISMATCH", "committed artifact receipt requires strict no-repair parsing");
  }
  return cloneFreeze(parsed.data);
}

function compareReceiptToCommitV0(
  receipt: Readonly<CommittedArtifactReceiptV0>,
  commit: Readonly<ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3>,
): void {
  const executionContextId = commit.payload.schemaVersion === "artifact-commit-v2"
    ? commit.payload.writerExecutionContextId
    : commit.payload.producerExecutionContextId;
  if (
    commit.payload.artifactId !== receipt.artifactId ||
    commit.artifactCommitHash !== receipt.artifactCommitHash ||
    commit.payload.draftContentHash !== receipt.draftContentHash ||
    executionContextId !== receipt.executionContextId
  ) fail("CONTEXT_HASH_MISMATCH", "structural receipt differs from exact durable COMMITTED authority");
}

/** Internal V2 restart seam with the same complete publication-tuple fence as
 * the original commit path. */
export function recoverCommittedArtifactForRuntimeV2(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  publicationAuthority: ArtifactCommitPublicationAuthorityV0,
  receiptCandidate: unknown,
): Readonly<{
  receipt: CommittedArtifactReceiptV0;
  commit: ArtifactCommitEnvelopeV2;
}> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const receipt = parseCommittedReceiptV0(receiptCandidate);
  if (
    receipt.artifactId !== publicationArtifactIdV0(publicationAuthority) ||
    receipt.executionContextId !== publicationAuthority.executionContextId ||
    receipt.draftContentHash !== publicationAuthority.draftContentHash
  ) fail("CONTEXT_HASH_MISMATCH", "historical V2 receipt is outside its exact retained publication tuple");
  const store = artifactCommitStoreForRuntimeV0(capability, owner, publicationAuthority);
  const reread = store.readArtifact(receipt.artifactId);
  if (reread.state !== "COMMITTED" || reread.commit.payload.schemaVersion !== "artifact-commit-v2") {
    fail("CONTEXT_HASH_MISMATCH", "historical V2 receipt lacks one exact durable COMMITTED authority");
  }
  const commit = verifyArtifactCommitEnvelopeV0(reread.commit);
  assertEnvelopePublicationAuthorityV0(commit, publicationAuthority);
  compareReceiptToCommitV0(receipt, commit);
  return Object.freeze({ receipt, commit });
}

/** Internal V3 restart seam. Unlike the historical structural reader, this
 * rebinds every durable V3 field to the exact publication authority rebuilt
 * from the retained formal chain before returning a receipt. */
export function recoverCommittedArtifactForRuntimeV3(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  publicationAuthority: ArtifactCommitPublicationAuthorityV3,
  receiptCandidate: unknown,
): Readonly<{
  receipt: CommittedArtifactReceiptV0;
  commit: ArtifactCommitEnvelopeV3;
}> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const receipt = parseCommittedReceiptV0(receiptCandidate);
  if (
    receipt.artifactId !== publicationArtifactIdV3(publicationAuthority) ||
    receipt.executionContextId !== publicationAuthority.executionContextId ||
    receipt.draftContentHash !== publicationAuthority.draftContentHash
  ) fail("CONTEXT_HASH_MISMATCH", "historical V3 receipt is outside its exact retained publication tuple");
  const store = artifactCommitStoreForRuntimeV3(capability, owner, publicationAuthority);
  const reread = store.readArtifact(receipt.artifactId);
  if (reread.state !== "COMMITTED" || reread.commit.payload.schemaVersion !== "artifact-commit-v3") {
    fail("CONTEXT_HASH_MISMATCH", "historical V3 receipt lacks one exact durable COMMITTED authority");
  }
  const commit = verifyArtifactCommitEnvelopeV3(reread.commit);
  assertEnvelopePublicationAuthorityV3(commit, publicationAuthority);
  compareReceiptToCommitV0(receipt, commit);
  return Object.freeze({ receipt, commit });
}

/** Internal historical probe used only while recovering an exact legacy
 * Reviser-result v0 graph whose artifact COMMITTED CAS may have preceded the
 * formal COMMITTED stage. The guarded store rebinds the complete V3 envelope
 * to the reconstructed publication tuple before any state is returned. */
export function probeCommittedArtifactForRuntimeV3(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  publicationAuthority: ArtifactCommitPublicationAuthorityV3,
):
  | Readonly<{ state: "ABSENT" }>
  | Readonly<{ state: "PENDING" }>
  | Readonly<{
      state: "COMMITTED";
      receipt: CommittedArtifactReceiptV0;
      commit: ArtifactCommitEnvelopeV3;
    }> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const store = artifactCommitStoreForRuntimeV3(capability, owner, publicationAuthority);
  const retained = store.readArtifact(publicationArtifactIdV3(publicationAuthority));
  if (retained.state === "ABSENT") return Object.freeze({ state: "ABSENT" });
  if (retained.state === "PENDING") return Object.freeze({ state: "PENDING" });
  if (retained.commit.payload.schemaVersion !== "artifact-commit-v3") {
    return fail("CONTEXT_HASH_MISMATCH", "historical Reviser v0 publication resolved to a non-V3 artifact");
  }
  const commit = ArtifactCommitEnvelopeV3Schema.parse(retained.commit);
  const receipt = parseCommittedReceiptV0({
    status: "COMMITTED",
    artifactId: commit.payload.artifactId,
    artifactCommitHash: commit.artifactCommitHash,
    draftContentHash: commit.payload.draftContentHash,
    executionContextId: commit.payload.producerExecutionContextId,
  });
  compareReceiptToCommitV0(receipt, commit);
  return Object.freeze({ state: "COMMITTED", receipt, commit });
}

/** Pipeline-only acceptance check. It must execute inside the same exact publication scope. */
export function verifyPipelineCommittedArtifactV0(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  publicationAuthority: ArtifactCommitPublicationAuthorityV0,
  receiptCandidate: unknown,
): Readonly<CommittedArtifactReceiptV0> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const intended = receiptCandidate !== null && typeof receiptCandidate === "object"
    ? pipelineIntendedArtifactCommits.get(receiptCandidate)
    : undefined;
  if (
    intended === undefined ||
    intended.capability !== capability ||
    intended.owner !== owner ||
    !same(intended.publicationAuthority, publicationAuthority)
  ) {
    fail("CONTEXT_HASH_MISMATCH", "structural receipt lacks runtime-owned complete commit intent");
  }
  const intendedEnvelope = intended.envelope;
  const receipt = parseCommittedReceiptV0(receiptCandidate);
  if (
    receipt.artifactId !== publicationArtifactIdV0(publicationAuthority) ||
    receipt.executionContextId !== publicationAuthority.executionContextId ||
    receipt.draftContentHash !== publicationAuthority.draftContentHash
  ) fail("CONTEXT_HASH_MISMATCH", "structural receipt is outside the active Pipeline publication tuple");
  const store = artifactCommitStoreForRuntimeV0(capability, owner, publicationAuthority);
  const reread = store.readArtifact(receipt.artifactId);
  if (reread.state !== "COMMITTED") fail("CONTEXT_HASH_MISMATCH", "formal artifact receipt lacks durable COMMITTED authority");
  if (reread.commit.payload.schemaVersion !== "artifact-commit-v2" || intendedEnvelope.payload.schemaVersion !== "artifact-commit-v2") {
    fail("CONTEXT_HASH_MISMATCH", "V3 commit cannot satisfy a Writer V2 Pipeline receipt");
  }
  assertEnvelopePublicationAuthorityV0(intendedEnvelope, publicationAuthority);
  if (!same(reread.commit, intendedEnvelope)) {
    fail("CONTEXT_HASH_MISMATCH", "durable COMMITTED authority differs from the complete runtime intent");
  }
  compareReceiptToCommitV0(receipt, reread.commit);
  return receipt;
}

export function verifyPipelineCommittedArtifactV3(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  publicationAuthority: ArtifactCommitPublicationAuthorityV3,
  receiptCandidate: unknown,
): Readonly<CommittedArtifactReceiptV0> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const intended = receiptCandidate !== null && typeof receiptCandidate === "object"
    ? pipelineIntendedArtifactCommits.get(receiptCandidate)
    : undefined;
  if (
    intended === undefined || intended.capability !== capability || intended.owner !== owner ||
    !same(intended.publicationAuthority, publicationAuthority) ||
    intended.envelope.payload.schemaVersion !== "artifact-commit-v3"
  ) fail("CONTEXT_HASH_MISMATCH", "structural V3 receipt lacks runtime-owned complete commit intent");
  const receipt = parseCommittedReceiptV0(receiptCandidate);
  if (
    receipt.artifactId !== publicationArtifactIdV3(publicationAuthority) ||
    receipt.executionContextId !== publicationAuthority.executionContextId ||
    receipt.draftContentHash !== publicationAuthority.draftContentHash
  ) fail("CONTEXT_HASH_MISMATCH", "structural V3 receipt is outside the active Pipeline publication tuple");
  const store = artifactCommitStoreForRuntimeV3(capability, owner, publicationAuthority);
  const reread = store.readArtifact(receipt.artifactId);
  if (reread.state !== "COMMITTED" || reread.commit.payload.schemaVersion !== "artifact-commit-v3") {
    fail("CONTEXT_HASH_MISMATCH", "formal V3 artifact receipt lacks durable COMMITTED authority");
  }
  assertEnvelopePublicationAuthorityV3(intended.envelope, publicationAuthority);
  if (!same(reread.commit, intended.envelope)) fail("CONTEXT_HASH_MISMATCH", "durable V3 COMMITTED authority differs from complete runtime intent");
  compareReceiptToCommitV0(receipt, reread.commit);
  return receipt;
}

/** Read-only prior-chapter gate; Pipeline calls this directly rather than a replaceable runtime method. */
export function requirePriorCommittedArtifactForRuntimeV0(
  capability: RuntimeOwnedArtifactCommitPersistenceV0,
  owner: object,
  chapterNumber: number,
): Readonly<CommittedArtifactReceiptV0> {
  verifyPipelineOwnedArtifactCommitPersistenceV0(capability);
  const prior = artifactCommitStoreForOwnerV0(capability, owner).readChapterArtifact(chapterNumber);
  if (prior.state !== "COMMITTED") fail("CONTEXT_HASH_MISMATCH", `Prior chapter ${chapterNumber} is not exact COMMITTED authority`);
  const receipt = parseCommittedReceiptV0({
    status: "COMMITTED",
    artifactId: prior.commit.payload.artifactId,
    artifactCommitHash: prior.commit.artifactCommitHash,
    draftContentHash: prior.commit.payload.draftContentHash,
    executionContextId: prior.commit.payload.schemaVersion === "artifact-commit-v2"
      ? prior.commit.payload.writerExecutionContextId
      : prior.commit.payload.producerExecutionContextId,
  });
  compareReceiptToCommitV0(receipt, prior.commit);
  return receipt;
}

export class InMemoryArtifactCommitStoreV0 implements ArtifactCommitStoreV0 {
  #formalJournalHead: FormalJournalMonotonicHeadV1 | undefined;
  readonly #artifacts = new Map<string, ArtifactPendingRecordV2 | ArtifactPendingRecordV3 | ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3>();
  readonly #publicationGrants = new Map<Sha256, ArtifactDraftPublicationGrantV2 | ArtifactDraftPublicationGrantV3>();
  readonly #authorityBlobs = new Map<Sha256, JsonValue>();
  readonly #readerStates = new Map<string, { revision: RevisionRef; value: ReaderDisclosureStateTransitionV0["nextState"] }>();
  readonly #chapterHeads = new Map<number, ArtifactChapterHeadV0>();
  constructor(initialReaderStates: readonly { readonly revision: RevisionRef; readonly value: ReaderDisclosureStateTransitionV0["nextState"] }[] = []) {
    for (const entry of initialReaderStates) {
      if (this.#readerStates.has(entry.value.factId) || entry.revision.contentHash !== sha256CanonicalJson(entry.value as JsonValue)) {
        fail("DELTA_ATTESTATION_STALE", "Initial reader-state authority is duplicated or stale");
      }
      this.#readerStates.set(entry.value.factId, cloneFreeze(entry));
    }
  }
  compareAndSetFormalJournalHead(candidate: FormalJournalMonotonicHeadV1): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const head = verifyFormalJournalMonotonicHeadV1(candidate);
    const current = this.#formalJournalHead;
    if (current !== undefined && same(current, head)) return "IDEMPOTENT";
    if (
      (current === undefined && head.previousHeadHash !== null) ||
      (current !== undefined && (
        head.sequence <= current.sequence ||
        head.previousHeadHash !== current.headHash
      ))
    ) return "CONFLICT";
    this.#formalJournalHead = head;
    return "APPLIED";
  }
  readFormalJournalHead(): ReturnType<ArtifactCommitStoreV0["readFormalJournalHead"]> {
    return this.#formalJournalHead === undefined
      ? Object.freeze({ state: "ABSENT" as const })
      : Object.freeze({ state: "PRESENT" as const, head: cloneFreeze(this.#formalJournalHead) });
  }
  compareAndSetPublicationGrant(candidate: ArtifactDraftPublicationGrantV2 | ArtifactDraftPublicationGrantV3): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const grant = candidate.schemaVersion === "artifact-draft-publication-grant-v2"
      ? verifyArtifactDraftPublicationGrantV2(candidate)
      : verifyArtifactDraftPublicationGrantV3(candidate);
    const key = sha256CanonicalJson(grant as unknown as JsonValue);
    const current = this.#publicationGrants.get(key);
    if (current === undefined) { this.#publicationGrants.set(key, grant); return "APPLIED"; }
    return same(current, grant) ? "IDEMPOTENT" : "CONFLICT";
  }
  compareAndSetAuthorityBlob(key: Sha256, value: JsonValue): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    if (sha256CanonicalJson(value) !== key) return "CONFLICT";
    const current = this.#authorityBlobs.get(key);
    if (current === undefined) { this.#authorityBlobs.set(key, cloneFreeze(value) as JsonValue); return "APPLIED"; }
    return same(current, value) ? "IDEMPOTENT" : "CONFLICT";
  }
  readAuthorityBlob(key: Sha256): ReturnType<ArtifactCommitStoreV0["readAuthorityBlob"]> {
    const value = this.#authorityBlobs.get(key);
    return value === undefined ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PRESENT", value: cloneFreeze(value) as JsonValue });
  }
  compareAndSetPending(record: ArtifactPendingRecordV2 | ArtifactPendingRecordV3): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const parsed = record.schemaVersion === "artifact-pending-v2"
      ? buildArtifactPendingRecordV0(record)
      : buildArtifactPendingRecordV3(record);
    const current = this.#artifacts.get(parsed.artifactId);
    if (current === undefined) { this.#artifacts.set(parsed.artifactId, parsed); return "APPLIED"; }
    if ("artifactCommitHash" in current) return current.artifactCommitHash === parsed.intendedArtifactCommitHash ? "IDEMPOTENT" : "CONFLICT";
    return same(current, parsed) ? "IDEMPOTENT" : "CONFLICT";
  }
  atomicCommit(request: ArtifactCommitAtomicRequestV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    if (
      (request.pending.schemaVersion === "artifact-pending-v2" && request.envelope.payload.schemaVersion !== "artifact-commit-v2") ||
      (request.pending.schemaVersion === "artifact-pending-v3" && request.envelope.payload.schemaVersion !== "artifact-commit-v3")
    ) return "CONFLICT";
    const envelope = request.envelope.payload.schemaVersion === "artifact-commit-v2"
      ? verifyArtifactCommitEnvelopeV0(request.envelope)
      : verifyArtifactCommitEnvelopeV3(request.envelope);
    if (
      request.pending.intendedArtifactCommitHash !== envelope.artifactCommitHash ||
      !same(request.pending.expectedChapterHead, envelope.payload.expectedChapterHead) ||
      request.expectedChapterHeadHash !== (envelope.payload.expectedChapterHead?.headHash ?? null)
    ) return "CONFLICT";
    const current = this.#artifacts.get(request.pending.artifactId);
    if (current !== undefined && "artifactCommitHash" in current) {
      const head = this.#chapterHeads.get(envelope.payload.chapterNumber);
      return same(current, envelope) && head !== undefined && same(head, request.chapterHead) ? "IDEMPOTENT" : "CONFLICT";
    }
    if (current === undefined || !same(current, request.pending) || !same(request.transitions, envelope.payload.readerStateTransitions)) return "CONFLICT";
    const validationBlob = this.#authorityBlobs.get(envelope.payload.validationAuthorityHash);
    const disclosureBlob = this.#authorityBlobs.get(envelope.payload.disclosureAuthorityHash);
    const publicationGrant = this.#publicationGrants.get(envelope.payload.publicationGrantHash);
    if (validationBlob === undefined || disclosureBlob === undefined || publicationGrant === undefined) return "CONFLICT";
    if (envelope.payload.schemaVersion === "artifact-commit-v2") {
      if (publicationGrant.schemaVersion !== "artifact-draft-publication-grant-v2") return "CONFLICT";
      verifyArtifactCommitAuthorityBlobsV0(envelope, validationBlob, disclosureBlob, publicationGrant);
    } else {
      if (publicationGrant.schemaVersion !== "artifact-draft-publication-grant-v3") return "CONFLICT";
      verifyArtifactCommitAuthorityBlobsV3(envelope, validationBlob, disclosureBlob, publicationGrant);
    }
    const validationAuthority = validationBlob as unknown as ValidationAttestationAuthorityV0;
    const disclosureAuthority = disclosureBlob as unknown as DisclosureDeltaAttestationAuthorityV0;
    const proposedHead = verifyArtifactChapterHeadV0(request.chapterHead);
    const currentHead = this.#chapterHeads.get(envelope.payload.chapterNumber);
    const currentHeadHash = currentHead?.headHash ?? null;
    if (
      request.expectedChapterHeadHash !== currentHeadHash || proposedHead.predecessorHeadHash !== currentHeadHash ||
      proposedHead.revision !== (currentHead?.revision ?? 0) + 1 || proposedHead.artifactId !== envelope.payload.artifactId ||
      proposedHead.artifactCommitHash !== envelope.artifactCommitHash
    ) return "CONFLICT";
    for (const transition of request.transitions) {
      const state = this.#readerStates.get(transition.factId);
      if (state === undefined ? !isScalarReaderGenesisTransitionV0(transition, envelope, validationAuthority, disclosureAuthority) :
        !same(state.revision, transition.baseRevision) || !same(state.value, transition.baseState)) return "CONFLICT";
    }
    for (const transition of request.transitions) this.#readerStates.set(transition.factId, cloneFreeze({ revision: transition.nextRevision, value: transition.nextState }));
    this.#artifacts.set(request.pending.artifactId, envelope);
    this.#chapterHeads.set(envelope.payload.chapterNumber, proposedHead);
    return "APPLIED";
  }
  readArtifact(artifactId: string): ReturnType<ArtifactCommitStoreV0["readArtifact"]> {
    const current = this.#artifacts.get(artifactId);
    if (current === undefined) return Object.freeze({ state: "ABSENT" });
    return "artifactCommitHash" in current
      ? (() => {
        const validation = this.#authorityBlobs.get(current.payload.validationAuthorityHash);
        const disclosure = this.#authorityBlobs.get(current.payload.disclosureAuthorityHash);
        const publication = this.#publicationGrants.get(current.payload.publicationGrantHash);
        if (validation === undefined || disclosure === undefined || publication === undefined) fail("CONTEXT_HASH_MISMATCH", "COMMITTED artifact has missing attestation authority");
        if (current.payload.schemaVersion === "artifact-commit-v2") {
          if (publication.schemaVersion !== "artifact-draft-publication-grant-v2") fail("CONTEXT_HASH_MISMATCH", "COMMITTED V2 artifact has a V3 publication grant");
          verifyArtifactCommitAuthorityBlobsV0(current, validation, disclosure, publication);
        } else {
          if (publication.schemaVersion !== "artifact-draft-publication-grant-v3") fail("CONTEXT_HASH_MISMATCH", "COMMITTED V3 artifact has a V2 publication grant");
          verifyArtifactCommitAuthorityBlobsV3(current, validation, disclosure, publication);
        }
        return Object.freeze({ state: "COMMITTED" as const, commit: cloneFreeze(current) });
      })()
      : Object.freeze({ state: "PENDING", pending: cloneFreeze(current) });
  }
  readReaderState(factId: string): ReturnType<ArtifactCommitStoreV0["readReaderState"]> {
    const current = this.#readerStates.get(factId);
    return current === undefined ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PRESENT", ...cloneFreeze(current) });
  }
  readChapterArtifact(chapterNumber: number): ReturnType<ArtifactCommitStoreV0["readChapterArtifact"]> {
    if (!Number.isSafeInteger(chapterNumber) || chapterNumber <= 0) fail("INCOMPLETE_CONTEXT_CONTRACT", "chapter number must be a positive safe integer");
    const head = this.#chapterHeads.get(chapterNumber);
    if (head !== undefined) {
      const committed = this.readArtifact(head.artifactId);
      if (committed.state !== "COMMITTED" || committed.commit.artifactCommitHash !== head.artifactCommitHash) fail("CONTEXT_HASH_MISMATCH", "chapter head does not reference exact COMMITTED authority");
      return committed;
    }
    const pending = [...this.#artifacts.values()].find((value): value is ArtifactPendingRecordV2 | ArtifactPendingRecordV3 => !("artifactCommitHash" in value) && value.chapterNumber === chapterNumber);
    return pending === undefined ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PENDING", pending: cloneFreeze(pending) });
  }
  readChapterHead(chapterNumber: number): ReturnType<ArtifactCommitStoreV0["readChapterHead"]> {
    const head = this.#chapterHeads.get(chapterNumber);
    return head === undefined ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PRESENT", head: cloneFreeze(head) });
  }
}
