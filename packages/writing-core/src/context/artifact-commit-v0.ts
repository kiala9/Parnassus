import {
  ArtifactCommitEnvelopeV0Schema,
  ArtifactChapterHeadV0Schema,
  ArtifactPendingRecordV0Schema,
  BoundDraftIdentitySchema,
  CommittedArtifactReceiptV0Schema,
  type ArtifactCommitEnvelopeV0,
  type ArtifactChapterHeadV0,
  type ArtifactChapterHeadPredecessorV0,
  type ArtifactPendingRecordV0,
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
import {
  verifyDisclosureDeltaAttestationV0,
  verifyDisclosureDeltaSetEnvelopeV0,
  verifyValidationAttestationForDraftBytesV0,
  verifyValidationAttestationV0,
  type DisclosureDeltaAttestationAuthorityV0,
  type ValidationAttestationAuthorityV0,
} from "./validation-v0.js";
import { isPipelineWriterCommitAuthorizedV0 } from "../pipeline/pipeline.js";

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

export interface FormalWriterInvocationIdentityV0 {
  readonly invocationHash: Sha256;
  readonly authorityHash: Sha256;
  readonly bundleHash: Sha256;
  readonly agentContextId: Sha256;
  readonly executionContextId: Sha256;
  readonly targetAgent: "WRITER";
  readonly frozenToolCount: 0;
}

export interface ArtifactCommitAuthorityV0 {
  readonly artifactId: string;
  readonly chapterSpecArtifactId: string;
  readonly chapterNumber: number;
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
}

export interface ArtifactCommitAtomicRequestV0 {
  readonly pending: ArtifactPendingRecordV0;
  readonly envelope: ArtifactCommitEnvelopeV0;
  readonly transitions: readonly ReaderDisclosureStateTransitionV0[];
  readonly expectedChapterHeadHash: Sha256 | null;
  readonly chapterHead: ArtifactChapterHeadV0;
}

export interface ArtifactCommitStoreV0 {
  compareAndSetAuthorityBlob(key: Sha256, value: JsonValue): "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  readAuthorityBlob(key: Sha256): { readonly state: "ABSENT" } | { readonly state: "PRESENT"; readonly value: JsonValue };
  compareAndSetPending(record: ArtifactPendingRecordV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  atomicCommit(request: ArtifactCommitAtomicRequestV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  readArtifact(artifactId: string):
    | { readonly state: "ABSENT" }
    | { readonly state: "PENDING"; readonly pending: ArtifactPendingRecordV0 }
    | { readonly state: "COMMITTED"; readonly commit: ArtifactCommitEnvelopeV0 };
  readReaderState(factId: string):
    | { readonly state: "ABSENT" }
    | { readonly state: "PRESENT"; readonly revision: RevisionRef; readonly value: ReaderDisclosureStateTransitionV0["nextState"] };
  readChapterArtifact(chapterNumber: number):
    | { readonly state: "ABSENT" }
    | { readonly state: "PENDING"; readonly pending: ArtifactPendingRecordV0 }
    | { readonly state: "COMMITTED"; readonly commit: ArtifactCommitEnvelopeV0 };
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

const runtimeOwnedArtifactCommitStores = new WeakMap<RuntimeOwnedArtifactCommitPersistenceV0, {
  readonly store: ArtifactCommitStoreV0;
  owner?: object;
}>();

/** Internal composition seam. It is deliberately omitted from the package root barrel. */
export function createArtifactCommitPersistenceCapabilityV0(store: ArtifactCommitStoreV0): RuntimeOwnedArtifactCommitPersistenceV0 {
  const capability = Object.freeze({ kind: "runtime-owned-artifact-commit-persistence-v0" as const });
  runtimeOwnedArtifactCommitStores.set(capability, { store });
  return capability;
}

export function bindArtifactCommitPersistenceOwnerV0(capability: RuntimeOwnedArtifactCommitPersistenceV0, owner: object): void {
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || (entry.owner !== undefined && entry.owner !== owner)) fail("CONTEXT_HASH_MISMATCH", "artifact persistence cannot be rebound");
  entry.owner = owner;
}

export function artifactCommitStoreForRuntimeV0(capability: RuntimeOwnedArtifactCommitPersistenceV0, owner: object): ArtifactCommitStoreV0 {
  const entry = runtimeOwnedArtifactCommitStores.get(capability);
  if (entry === undefined || entry.owner !== owner) fail("CONTEXT_HASH_MISMATCH", "artifact commit persistence capability is not owned by this runtime");
  const requirePublication = (): void => {
    if (!isPipelineWriterCommitAuthorizedV0(owner as never)) fail("CONTEXT_HASH_MISMATCH", "artifact mutation is outside Pipeline Writer publication authority");
  };
  const guarded: ArtifactCommitStoreV0 = {
    compareAndSetAuthorityBlob: (key, value) => { requirePublication(); return entry.store.compareAndSetAuthorityBlob(key, value); },
    readAuthorityBlob: entry.store.readAuthorityBlob.bind(entry.store),
    compareAndSetPending: (record) => { requirePublication(); return entry.store.compareAndSetPending(record); },
    atomicCommit: (request) => { requirePublication(); return entry.store.atomicCommit(request); },
    readArtifact: entry.store.readArtifact.bind(entry.store),
    readReaderState: entry.store.readReaderState.bind(entry.store),
    readChapterArtifact: entry.store.readChapterArtifact.bind(entry.store),
    readChapterHead: entry.store.readChapterHead.bind(entry.store),
  };
  return Object.freeze(guarded);
}

export function buildArtifactPendingRecordV0(input: {
  readonly artifactId: string;
  readonly chapterSpecArtifactId: string;
  readonly chapterNumber: number;
  readonly draftContentHash: Sha256;
  readonly boundDraftIdentity: BoundDraftIdentity;
  readonly intendedArtifactCommitHash: Sha256;
  readonly expectedChapterHead: ArtifactChapterHeadPredecessorV0 | null;
}): Readonly<ArtifactPendingRecordV0> {
  const safeInput = cloneFreeze(input);
  const parsed = ArtifactPendingRecordV0Schema.safeParse({
    schemaVersion: "artifact-pending-v0",
    ...safeInput,
    lifecycle: "PENDING",
  });
  if (!parsed.success || canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify({ schemaVersion: "artifact-pending-v0", ...safeInput, lifecycle: "PENDING" } as unknown as JsonValue)) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", "Artifact pending record is not strict canonical data");
  }
  return cloneFreeze(parsed.data);
}

function deriveTransitions(authority: ArtifactCommitAuthorityV0): ReaderDisclosureStateTransitionV0[] {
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

export function buildArtifactCommitEnvelopeV0(
  authorityCandidate: ArtifactCommitAuthorityV0,
): Readonly<ArtifactCommitEnvelopeV0> {
  const authority = cloneFreeze(authorityCandidate) as ArtifactCommitAuthorityV0;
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
    schemaVersion: "artifact-commit-v0" as const,
    artifactId: authority.artifactId,
    chapterSpecArtifactId: authority.chapterSpecArtifactId,
    chapterNumber: authority.chapterNumber,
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
  const parsed = ArtifactCommitEnvelopeV0Schema.safeParse({ artifactCommitHash: sha256CanonicalJson(payload as JsonValue), payload });
  if (!parsed.success) return fail("INCOMPLETE_CONTEXT_CONTRACT", `Derived artifact commit does not match its strict schema: ${parsed.error.issues[0]?.path.join(".") ?? "unknown"}`);
  return cloneFreeze(parsed.data);
}

export function verifyArtifactCommitEnvelopeV0(candidate: unknown): Readonly<ArtifactCommitEnvelopeV0> {
  const original = canonical(candidate, "artifact commit envelope");
  const parsed = ArtifactCommitEnvelopeV0Schema.safeParse(JSON.parse(original));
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
): Readonly<ArtifactCommitEnvelopeV0> {
  const envelope = verifyArtifactCommitEnvelopeV0(envelopeCandidate);
  const validationAuthority = cloneFreeze(validationAuthorityCandidate) as ValidationAttestationAuthorityV0;
  const disclosureAuthority = cloneFreeze(disclosureAuthorityCandidate) as DisclosureDeltaAttestationAuthorityV0;
  if (
    sha256CanonicalJson(validationAuthority as unknown as JsonValue) !== envelope.payload.validationAuthorityHash ||
    sha256CanonicalJson(disclosureAuthority as unknown as JsonValue) !== envelope.payload.disclosureAuthorityHash
  ) fail("CONTEXT_HASH_MISMATCH", "Artifact attestation authority blob hash is stale");
  if (!same(disclosureAuthority.validationAuthority, validationAuthority)) {
    fail("CONTEXT_HASH_MISMATCH", "Disclosure authority does not embed the exact retained validation authority");
  }
  const rebuilt = buildArtifactCommitEnvelopeV0({
    artifactId: envelope.payload.artifactId,
    chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
    chapterNumber: envelope.payload.chapterNumber,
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
  });
  if (!same(rebuilt, envelope)) fail("CONTEXT_HASH_MISMATCH", "Artifact commit cannot be rederived from retained authority blobs");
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
    chapterNumber: envelope.payload.chapterNumber,
    draftContentHash: envelope.payload.draftContentHash,
    boundDraftIdentity: envelope.payload.boundDraftIdentity,
    intendedArtifactCommitHash: envelope.artifactCommitHash,
    expectedChapterHead: envelope.payload.expectedChapterHead,
  });
  const prepared = store.compareAndSetPending(pending);
  if (prepared === "CONFLICT") fail("CONTEXT_HASH_MISMATCH", "Artifact PENDING identity or intended authority conflicts with retained authority");
  const authorityBlobs = [
    [envelope.payload.validationAuthorityHash, authority.validationAuthority],
    [envelope.payload.disclosureAuthorityHash, authority.disclosureAuthority],
  ] as const;
  for (const [key, value] of authorityBlobs) {
    const written = store.compareAndSetAuthorityBlob(key, cloneFreeze(value) as unknown as JsonValue);
    if (written === "CONFLICT") fail("CONTEXT_HASH_MISMATCH", "Artifact attestation authority blob conflicts with retained bytes");
  }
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

export class InMemoryArtifactCommitStoreV0 implements ArtifactCommitStoreV0 {
  readonly #artifacts = new Map<string, ArtifactPendingRecordV0 | ArtifactCommitEnvelopeV0>();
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
  compareAndSetPending(record: ArtifactPendingRecordV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const parsed = buildArtifactPendingRecordV0(record);
    const current = this.#artifacts.get(parsed.artifactId);
    if (current === undefined) { this.#artifacts.set(parsed.artifactId, parsed); return "APPLIED"; }
    if ("artifactCommitHash" in current) return current.artifactCommitHash === parsed.intendedArtifactCommitHash ? "IDEMPOTENT" : "CONFLICT";
    return same(current, parsed) ? "IDEMPOTENT" : "CONFLICT";
  }
  atomicCommit(request: ArtifactCommitAtomicRequestV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const envelope = verifyArtifactCommitEnvelopeV0(request.envelope);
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
    if (validationBlob === undefined || disclosureBlob === undefined) return "CONFLICT";
    verifyArtifactCommitAuthorityBlobsV0(envelope, validationBlob, disclosureBlob);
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
      if (state === undefined || !same(state.revision, transition.baseRevision) || !same(state.value, transition.baseState)) return "CONFLICT";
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
        if (validation === undefined || disclosure === undefined) fail("CONTEXT_HASH_MISMATCH", "COMMITTED artifact has missing attestation authority");
        verifyArtifactCommitAuthorityBlobsV0(current, validation, disclosure);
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
    const pending = [...this.#artifacts.values()].find((value): value is ArtifactPendingRecordV0 => !("artifactCommitHash" in value) && value.chapterNumber === chapterNumber);
    return pending === undefined ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PENDING", pending: cloneFreeze(pending) });
  }
  readChapterHead(chapterNumber: number): ReturnType<ArtifactCommitStoreV0["readChapterHead"]> {
    const head = this.#chapterHeads.get(chapterNumber);
    return head === undefined ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PRESENT", head: cloneFreeze(head) });
  }
}
