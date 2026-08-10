import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ArtifactCommitEnvelopeV0Schema, type Sha256, type ValidationContextPayload, type ValidatorCompletion } from "@muses/writing-contracts";

import {
  buildDisclosureCandidateFactSetEnvelopeV0,
  buildDisclosureDeltaAttestationV0,
  buildDisclosureDeltaSetEnvelopeV0,
  buildDisclosureEvidenceSetEnvelopeV0,
  buildValidationAttestationV0,
  buildValidationContextEnvelopeV0,
  buildValidationPlanEnvelopeV0,
  buildValidationSupportRegistryEnvelopeV0,
  buildValidatorResultEnvelopeV0,
  sha256CanonicalJson,
  sha256Utf8,
  WriterContextMaterializerV0,
} from "../index.js";
import { canonicalJsonStringify, type JsonValue } from "./canonical-json.js";
import { invocationAuthorityHashV0 } from "./invocation-authority-hash-v0.js";
import {
  ArtifactCommitV0Error,
  InMemoryArtifactCommitStoreV0,
  bindArtifactCommitPersistenceOwnerV0,
  bindArtifactCommitPublicationGuardV0,
  buildArtifactChapterHeadV0,
  buildArtifactPendingRecordV0,
  createArtifactCommitPersistenceCapabilityV0,
  buildArtifactCommitEnvelopeV0,
  commitArtifactForRuntimeV0,
  commitArtifactV0,
  loadReaderDisclosureStateV0,
  requirePriorCommittedArtifactForRuntimeV0,
  verifyArtifactCommitEnvelopeV0,
} from "./artifact-commit-v0.js";
import * as publicCore from "../index.js";
import { createFileSystemArtifactCommitPersistenceV0, FileSystemExecutionManifestStoreBackendV0 } from "./filesystem-content-cas-v0.js";

const HASH_A = `sha256:${"a".repeat(64)}` as Sha256;
const HASH_B = `sha256:${"b".repeat(64)}` as Sha256;
const HASH_C = `sha256:${"c".repeat(64)}` as Sha256;
const INVOCATION_AUTHORITY_HASH = invocationAuthorityHashV0(HASH_A, {
  bundleHash: HASH_C,
  agentContextId: HASH_A,
  executionContextId: HASH_A,
});
const DRAFT = "冻结正文。";
const ZERO_HASH = "0".repeat(64);

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function isolatedFormalStores() {
  const store = Object.freeze({
    read: () => Object.freeze({ state: "ABSENT" as const }),
    compareAndSetAbsent: () => Object.freeze({ status: "APPLIED" as const }),
    listKeys: () => Object.freeze([]),
  });
  return Object.freeze({
    formalChainRootStore: store,
    formalChainStageStore: store,
    formalChainAuthorityStore: store,
    formalAuditIssueStore: store,
    formalReviserTaskStore: store,
  });
}
function seedReady(root: string, authority: ReturnType<typeof fixture>["authority"]): void {
  const ready = authority.publicationAuthority;
  const store = new FileSystemExecutionManifestStoreBackendV0(root);
  store.compareAndSet({ executionContextId: ready.executionContextId, expected: "ABSENT", next: "PENDING" });
  store.compareAndSet({
    executionContextId: ready.executionContextId,
    expected: "PENDING",
    next: {
      writerAgentContextId: ready.writerAgentContextId,
      writerInvocationIssuanceHash: ready.invocationAuthorityHash,
      machineTokenAuthorityHash: ready.machineTokenAuthorityHash,
      bundleHash: ready.bundleHash,
      validationPlanHash: ready.validationPlanHash,
    },
  });
}
function digest(value: Buffer | string): string { return createHash("sha256").update(value).digest("hex"); }
async function authorityRecords(root: string): Promise<JsonValue[]> {
  const bytes = await readFile(join(root, "writer-context.authority.journal"));
  const records: JsonValue[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const length = Number.parseInt(bytes.subarray(offset, offset + 8).toString("ascii"), 16);
    const payloadStart = offset + 74;
    const frame = JSON.parse(bytes.subarray(payloadStart, payloadStart + length).toString("utf8")) as { record: JsonValue };
    records.push(frame.record);
    offset = payloadStart + length + 1;
  }
  return records;
}
async function rewriteAuthorityRecords(root: string, records: readonly JsonValue[]): Promise<void> {
  let previous = ZERO_HASH;
  const frames: Buffer[] = [];
  const hashes: string[] = [];
  records.forEach((record, index) => {
    const payload = Buffer.from(canonicalJsonStringify({ sequence: index + 1, prevFrameHash: previous, record } as JsonValue), "utf8");
    const hash = digest(payload);
    frames.push(Buffer.concat([Buffer.from(`${payload.length.toString(16).padStart(8, "0")} ${hash} `), payload, Buffer.from("\n")]));
    hashes.push(hash);
    previous = hash;
  });
  const journal = Buffer.concat(frames);
  await writeFile(join(root, "writer-context.authority.journal"), journal);
  const base = { sequence: records.length, committedOffset: journal.length, frameHash: hashes.at(-1) ?? ZERO_HASH, prevFrameHash: hashes.at(-2) ?? ZERO_HASH };
  const checkpoint = { ...base, checksum: digest(canonicalJsonStringify(base as unknown as JsonValue)) };
  const slot = Buffer.from(canonicalJsonStringify(checkpoint as unknown as JsonValue), "utf8");
  const padded = Buffer.concat([slot, Buffer.alloc(512 - slot.length, 0x20)]);
  await writeFile(join(root, "writer-context.authority.checkpoint"), Buffer.concat([padded, padded]));
}
function revision(artifactId: string, contentHash: Sha256 = HASH_A) {
  return { authority: "test", artifactId, revision: "r1", contentHash };
}
function expectCode(action: () => unknown, code: string): void {
  try { action(); throw new Error("expected failure"); }
  catch (error) {
    expect(error).toBeInstanceOf(ArtifactCommitV0Error);
    expect((error as ArtifactCommitV0Error).code).toBe(code);
  }
}

function fixture(blocking = false, nonempty = false, options: {
  readonly preRevealModes?: readonly ("NONE" | "HINT")[];
  readonly earliestExplicitChapter?: number;
  readonly deltaMode?: "HINT" | "EXPLICIT";
  readonly draft?: string;
  readonly artifactId?: string;
  readonly chapterNumber?: number;
  readonly scalarGenesis?: boolean;
  readonly scalarSourceRevision?: `v${number}`;
  readonly scalarManuscriptChapter?: number;
  readonly chapterSpecArtifactId?: string;
} = {}) {
  const draft = options.draft ?? DRAFT;
  const registry = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: "validators-v0",
    claimSchemas: [], claimMatchers: [], expectedStateDeltaSchemas: [],
  });
  const orderedEvents: never[] = [];
  const events = { revision: revision("events", sha256CanonicalJson(orderedEvents)), orderedEvents };
  const manuscriptSnapshotRevision = options.scalarGenesis ? {
    authority: "book-manager:test-book:chapter-spec:planning-input",
    artifactId: "planning-input:test-book",
    revision: `chapter:${options.scalarManuscriptChapter ?? 0}:${HASH_A}`,
    contentHash: HASH_A,
  } : revision("manuscript");
  const scalarAtom = {
    factId: "fact-1", entityId: "entity-1", predicateSchemaId: "m1.scalar.number",
    predicateSchemaVersion: 0 as const, value: 10, editorialRevision: 1,
    enforcement: "CONSTRAINT" as const, sourceSpanId: "source-1",
  };
  const scalarSourceDependency = {
    authority: "codex-store-entry-v0", artifactId: scalarAtom.entityId,
    revision: options.scalarSourceRevision ?? "v1", contentHash: HASH_C,
  };
  const scalarSourceHandle = {
    stableId: scalarAtom.factId, authority: `codex-store:${scalarAtom.entityId}`,
    revision: scalarSourceDependency.revision, contentHash: sha256CanonicalJson(scalarAtom),
  };
  const scalarPolicyPayload = {
    factId: scalarAtom.factId,
    atomHash: sha256CanonicalJson(scalarAtom),
    sourceHandle: scalarSourceHandle,
    eventOrderRevision: events.revision,
    manuscriptSnapshotRevision,
  };
  const scalarPolicyHash = sha256CanonicalJson(scalarPolicyPayload);
  const readerState = {
    manuscriptSnapshotRevision,
    factId: "fact-1",
    state: "UNREVEALED" as const,
    evidenceSpanRefs: [],
  };
  const readerStateRevision = options.scalarGenesis ? {
    authority: "writer-context-scalar-genesis-v0",
    artifactId: "reader-disclosure:fact-1",
    revision: `source:${scalarSourceDependency.revision}:${HASH_C}`,
    contentHash: sha256CanonicalJson(readerState),
  } : revision("reader-state-fact-1", sha256CanonicalJson(readerState));
  const contextPayload: ValidationContextPayload = {
    schemaVersion: "m1-v0", executionContextId: HASH_A, beats: [], canonicalAtoms: [],
    ruleEvaluationBindings: [], effectiveProseConstraints: [], safeHints: [],
    claimValidationObligations: [], beatProofValidationObligations: [], claimMatcherRegistry: [],
    surfaceEvidence: [], expectedStateDeltas: [],
    lengthContract: { target: 5, minAcceptable: 5, metric: "CJK_CONTENT_CHARS", includePunctuation: true, countingPolicyVersion: "count-v0" },
    characterKnowledgeInputs: [],
    disclosurePolicies: nonempty ? [{
      factId: "fact-1",
      ...(options.earliestExplicitChapter === undefined ? {} : { earliestExplicitAt: { kind: "CHAPTER" as const, chapterNumber: options.earliestExplicitChapter } }),
      preRevealModes: [...(options.preRevealModes ?? (options.scalarGenesis ? ["NONE"] : ["HINT"]))], allowedHintRefs: [], forbiddenAliases: [], authorityRevision: options.scalarGenesis ? {
        authority: "writer-context-public-disclosure-v0",
        artifactId: "disclosure-policy:fact-1",
        revision: scalarPolicyHash,
        contentHash: scalarPolicyHash,
      } : revision("policy-1"),
    }] : [],
    readerDisclosureStates: nonempty ? [readerState] : [],
    eventOrderSnapshotRevision: events.revision,
  };
  if (nonempty) contextPayload.canonicalAtoms = [options.scalarGenesis ? scalarAtom : {
    factId: "fact-1", entityId: "entity-1", predicateSchemaId: "predicate.scalar",
    predicateSchemaVersion: 0, value: true, editorialRevision: 0,
    enforcement: "CONSTRAINT", sourceSpanId: "source-1",
  }];
  const context = buildValidationContextEnvelopeV0(contextPayload, registry, registry.registryHash, events, events.revision);
  const plan = buildValidationPlanEnvelopeV0({
    validatorSetVersion: "validators-v0", validationSubjectHash: context.validationSubjectHash,
    beatProofValidationObligations: [],
    requiredValidators: [{ validatorId: "length", validatorVersion: "v0", policyVersion: "validators-v0", immutableInputHash: context.validationSubjectHash }],
  }, context);
  const identity = {
    artifactId: options.artifactId ?? "writer-artifact-1", draftContentHash: sha256Utf8(draft), executionContextId: HASH_A,
    sourceBundleHash: HASH_C, sourceAgentContextId: HASH_A, producerContextHash: INVOCATION_AUTHORITY_HASH,
  };
  const result = buildValidatorResultEnvelopeV0({
    validatorId: "length", validatorVersion: "v0", policyVersion: "validators-v0",
    immutableInputHash: context.validationSubjectHash, valid: !blocking,
    blockingViolations: blocking ? [{ code: "LENGTH_FAIL", evidenceSpans: [], overridePolicy: "NEVER" }] : [],
  });
  const completions: ValidatorCompletion[] = [{
    ...plan.payload.requiredValidators[0]!, validationPlanHash: plan.validationPlanHash,
    artifactId: identity.artifactId, draftContentHash: identity.draftContentHash,
    bundleHash: identity.sourceBundleHash, agentContextId: identity.sourceAgentContextId,
    producerContextHash: identity.producerContextHash, resultPayloadHash: result.resultPayloadHash,
  }];
  const validationAuthority = {
    validationContext: context, supportRegistry: registry, expectedSupportRegistryHash: registry.registryHash,
    eventOrderAuthority: events, expectedEventOrderRevision: events.revision, validationPlan: plan,
    boundDraftIdentity: identity, completions, results: [result], expectedValidationPolicyVersion: "validators-v0",
  };
  const validationAttestation = buildValidationAttestationV0("validation-attestation-1", validationAuthority);
  const evidenceRef = revision("evidence-1");
  const candidateSet = buildDisclosureCandidateFactSetEnvelopeV0({ manuscriptSnapshotRevision, candidates: nonempty ? [{ factId: "fact-1", readerState: { readerStateRevision, payload: readerState } }] : [] });
  const evidenceSet = buildDisclosureEvidenceSetEnvelopeV0({ artifactId: identity.artifactId, draftContentHash: identity.draftContentHash, evidenceSpanRefs: nonempty ? [evidenceRef] : [] });
  const deltaSet = buildDisclosureDeltaSetEnvelopeV0({
    artifactId: identity.artifactId, draftContentHash: identity.draftContentHash,
    manuscriptSnapshotRevision: candidateSet.payload.manuscriptSnapshotRevision,
    deltas: nonempty ? [{ factId: "fact-1", mode: options.deltaMode ?? "HINT", evidenceSpanRefs: [evidenceRef], baseReaderStateRevision: readerStateRevision, nextState: options.deltaMode === "EXPLICIT" ? "EXPLICIT" : "HINTED" }] : [],
    candidateFactSetHash: candidateSet.candidateFactSetHash, evidenceSetHash: evidenceSet.evidenceSetHash,
    extractionPolicyVersion: "empty-extractor-v0",
  }, candidateSet, evidenceSet, candidateSet.candidateFactSetHash, evidenceSet.evidenceSetHash);
  const disclosureAuthority = {
    validationAttestation, validationAuthority, deltaSet, candidateSet, evidenceSet,
    expectedCandidateFactSetHash: candidateSet.candidateFactSetHash,
    expectedEvidenceSetHash: evidenceSet.evidenceSetHash, executionContextId: HASH_A,
    expectedExtractorVersion: "empty-extractor-v0", expectedDisclosureReducerVersion: "disclosure-reducer-v0",
  };
  const disclosureDeltaAttestation = buildDisclosureDeltaAttestationV0(disclosureAuthority);
  const chapterSpecArtifactId = options.chapterSpecArtifactId ?? (options.scalarGenesis ? "chapter-spec:test-book:chapter-1" : "chapter-spec-1");
  const chapterSpecRevision = {
    authority: "book-manager:test-book:chapter-spec",
    artifactId: chapterSpecArtifactId,
    revision: `accepted:${HASH_B}`,
    contentHash: HASH_B,
  };
  const compilationKey = {
    chapterSpecRevision,
    entityCatalogDependencySetHash: HASH_A, aliasCatalogDependencySetHash: HASH_A, outlineDependencySetHash: HASH_A,
    codexFactDependencySetHash: HASH_A, storyEventDependencySetHash: HASH_A, storyEventOrderDependencySetHash: HASH_A,
    disclosurePolicyDependencySetHash: HASH_A, safeHintDependencySetHash: HASH_A, readerDisclosureDependencySetHash: HASH_A,
    characterKnowledgeDependencySetHash: HASH_A, authorAccessDependencySetHash: HASH_A, manuscriptAnchorDependencySetHash: HASH_A,
    referenceTextDependencySetHash: HASH_A, openingContractDependencySetHash: HASH_A, ruleStackDependencySetHash: HASH_A,
    styleDependencySetHash: HASH_A, predicateRuleRegistryDependencySetHash: HASH_A, projectionRegistryDependencySetHash: HASH_A,
    claimMatcherRegistryDependencySetHash: HASH_A, beatVerifierRegistryDependencySetHash: HASH_A,
    beatDependencyGraphDependencySetHash: HASH_A, validationCoverageDependencySetHash: HASH_A,
    validatorSetVersion: "validators-v0", canonicalSerializationVersion: "canonical-json-v1", compilerVersion: "compiler-v0",
    projectionPolicyVersion: "projection-v0", packerVersion: "packer-v0", rendererVersion: "renderer-v0",
    tokenizerId: "tokenizer-v0", countingPolicyVersion: "counting-v0", frozenCandidateSetHash: HASH_A,
  };
  const publicationAuthority = {
    schemaVersion: "artifact-publication-authority-v2" as const,
    executionContextId: HASH_A,
    compilationKey,
    compilationKeyHash: sha256CanonicalJson(compilationKey),
    manuscriptSnapshotRevision,
    sourceDependency: options.scalarGenesis ? scalarSourceDependency : null,
    invocationAuthorityHash: INVOCATION_AUTHORITY_HASH,
    validationContextHash: context.validationSubjectHash,
    validationPlanHash: plan.validationPlanHash,
    writerAgentContextId: HASH_A,
    machineTokenAuthorityHash: HASH_C,
    bundleHash: HASH_C,
  };
  const authority = {
    artifactId: identity.artifactId, chapterSpecArtifactId, chapterSpecRevision, manuscriptSnapshotRevision, chapterNumber: options.chapterNumber ?? 1,
    ...(options.scalarGenesis ? { sourceDependency: scalarSourceDependency } : {}),
    expectedChapterHead: null,
    draft, boundDraftIdentity: identity,
    writerInvocation: { invocationHash: HASH_A, authorityHash: INVOCATION_AUTHORITY_HASH, bundleHash: HASH_C, agentContextId: HASH_A, executionContextId: HASH_A, targetAgent: "WRITER" as const, frozenToolCount: 0 as const },
    validationContextHash: context.validationSubjectHash, validationPlanHash: plan.validationPlanHash,
    validationAttestation, validationAuthority, disclosureDeltaAttestation, disclosureAuthority,
    expectedCommitPolicyVersion: "artifact-commit-policy-v0",
    publicationAuthority,
  };
  return { authority, validationAuthority, disclosureAuthority, readerState, readerStateRevision };
}

describe("M1 artifact commit", () => {
  it("gives public, legacy, Reviser, and Auditor callers no durable publication authority", async () => {
    const root = await mkdtemp(join(tmpdir(), "muses-public-artifact-forgery-"));
    try {
      expect(Object.prototype.hasOwnProperty.call(publicCore, "commitArtifactV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "FileSystemArtifactCommitStoreV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "InMemoryArtifactCommitStoreV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "createFileSystemArtifactCommitPersistenceV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "bindArtifactCommitPublicationGuardV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "commitArtifactForRuntimeV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "verifyPipelineCommittedArtifactV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "requirePriorCommittedArtifactForRuntimeV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "isPipelineWriterCommitAuthorizedV0")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(publicCore, "invocationAuthorityHashV0")).toBe(false);
      createFileSystemArtifactCommitPersistenceV0(root);
      expect(await readdir(root)).toEqual([]);
      const capability = createFileSystemArtifactCommitPersistenceV0(root);
      const callerMaterializer = new WriterContextMaterializerV0(isolatedFormalStores() as never, capability);
      expect(Object.prototype.hasOwnProperty.call(callerMaterializer, "dependencies")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(callerMaterializer, "artifactCommitPersistence")).toBe(false);
      const { expectedChapterHead: _expectedChapterHead, ...callerAuthority } = fixture().authority;
      expectCode(() => commitArtifactForRuntimeV0(capability, callerMaterializer, {
        executionContextId: callerAuthority.writerInvocation.executionContextId,
        invocationAuthorityHash: callerAuthority.writerInvocation.authorityHash,
        writerInvocationHash: callerAuthority.writerInvocation.invocationHash,
        draftContentHash: callerAuthority.boundDraftIdentity.draftContentHash,
        chapterSpecRevision: callerAuthority.chapterSpecRevision,
        manuscriptSnapshotRevision: callerAuthority.manuscriptSnapshotRevision,
        retainedReadyAuthority: callerAuthority.publicationAuthority,
      }, callerAuthority), "CONTEXT_HASH_MISMATCH");
      for (const caller of ["legacy-writer", "reviser", "auditor", "public-caller"]) {
        const forged = Object.freeze({ kind: "runtime-owned-artifact-commit-persistence-v0", caller });
        expectCode(() => commitArtifactForRuntimeV0(forged as never, {}, {
          executionContextId: HASH_A,
          invocationAuthorityHash: INVOCATION_AUTHORITY_HASH,
          writerInvocationHash: HASH_A,
          draftContentHash: sha256Utf8(DRAFT),
          chapterSpecRevision: callerAuthority.chapterSpecRevision,
          manuscriptSnapshotRevision: callerAuthority.manuscriptSnapshotRevision,
          retainedReadyAuthority: callerAuthority.publicationAuthority,
        }, callerAuthority), "CONTEXT_HASH_MISMATCH");
      }
      expect(await readdir(root)).toEqual([]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("commits an explicit empty candidate/evidence/delta proof atomically and idempotently", () => {
    const { authority } = fixture();
    const store = new InMemoryArtifactCommitStoreV0();
    const first = commitArtifactV0(authority, store);
    const second = commitArtifactV0(authority, store);
    expect(first).toEqual(second);
    expect(store.readArtifact(first.artifactId)).toMatchObject({ state: "COMMITTED" });
  });

  it("recognizes the exact old commit shape but never reinterprets it as current publication authority", () => {
    const envelope = buildArtifactCommitEnvelopeV0(fixture().authority);
    const {
      chapterSpecRevision: _chapterSpecRevision,
      manuscriptSnapshotRevision: _manuscriptSnapshotRevision,
      publicationGrantHash: _publicationGrantHash,
      schemaVersion: _schemaVersion,
      ...legacyFields
    } = envelope.payload;
    const payload = { schemaVersion: "artifact-commit-v0" as const, ...legacyFields };
    const legacy = { artifactCommitHash: sha256CanonicalJson(payload), payload };
    expect(ArtifactCommitEnvelopeV0Schema.safeParse(legacy).success).toBe(true);
    expectCode(() => verifyArtifactCommitEnvelopeV0(legacy), "CONTEXT_HASH_MISMATCH");
  });

  it("atomically applies exactly one nonempty disclosure delta with COMMITTED", () => {
    const { authority, readerState, readerStateRevision } = fixture(false, true);
    const store = new InMemoryArtifactCommitStoreV0([{ revision: readerStateRevision, value: readerState }]);
    const receipt = commitArtifactV0(authority, store);
    expect(store.readArtifact(receipt.artifactId)).toMatchObject({ state: "COMMITTED" });
    expect(store.readReaderState("fact-1")).toMatchObject({ state: "PRESENT", value: { state: "HINTED" } });
  });

  it("atomically materializes exact scalar genesis and makes the same artifact retry byte-idempotent", () => {
    const { authority } = fixture(false, true, {
      deltaMode: "EXPLICIT",
      earliestExplicitChapter: 1,
      scalarGenesis: true,
    });
    const store = new InMemoryArtifactCommitStoreV0();
    const first = commitArtifactV0(authority, store);
    const committed = clone(store.readArtifact(authority.artifactId));
    const reader = clone(store.readReaderState("fact-1"));
    const second = commitArtifactV0(authority, store);
    expect(second).toEqual(first);
    expect(store.readArtifact(authority.artifactId)).toEqual(committed);
    expect(store.readReaderState("fact-1")).toEqual(reader);
    expect(reader).toMatchObject({ state: "PRESENT", value: { state: "EXPLICIT" } });
  });

  it("accepts exact later-chapter scalar genesis in memory and after filesystem reopen", async () => {
    for (const [chapterNumber, scalarManuscriptChapter] of [[6, 5], [10, 9]] as const) {
      const artifactId = `writer-artifact:${sha256CanonicalJson({
        executionContextId: HASH_A,
        draftContentHash: sha256Utf8(DRAFT),
        producerContextHash: INVOCATION_AUTHORITY_HASH,
      })}`;
      const later = fixture(false, true, {
        deltaMode: "EXPLICIT", earliestExplicitChapter: chapterNumber, scalarGenesis: true,
        chapterNumber, scalarManuscriptChapter,
        chapterSpecArtifactId: `chapter-spec:test-book:chapter-${chapterNumber}`,
        artifactId,
      });
      expect(commitArtifactV0(later.authority, new InMemoryArtifactCommitStoreV0()).status).toBe("COMMITTED");
      const root = await mkdtemp(join(tmpdir(), "muses-scalar-later-genesis-"));
      try {
        seedReady(root, later.authority);
        const capability = createFileSystemArtifactCommitPersistenceV0(root);
        const owner = {};
        const publication = {
          executionContextId: HASH_A, invocationAuthorityHash: INVOCATION_AUTHORITY_HASH, writerInvocationHash: HASH_A, draftContentHash: sha256Utf8(DRAFT),
          sourceDependency: later.authority.sourceDependency!, chapterSpecRevision: later.authority.chapterSpecRevision,
          manuscriptSnapshotRevision: later.authority.manuscriptSnapshotRevision, retainedReadyAuthority: later.authority.publicationAuthority,
        };
        bindArtifactCommitPersistenceOwnerV0(capability, owner);
        bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) => JSON.stringify(candidate) === JSON.stringify(publication));
        const { expectedChapterHead: _head, ...runtimeAuthority } = later.authority;
        expect(commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority).status).toBe("COMMITTED");
        expect(loadReaderDisclosureStateV0(capability, "fact-1")).toMatchObject({ value: { state: "EXPLICIT" } });
        const reopened = createFileSystemArtifactCommitPersistenceV0(root);
        expect(loadReaderDisclosureStateV0(reopened, "fact-1")).toMatchObject({ value: { state: "EXPLICIT" } });
      } finally { await rm(root, { recursive: true, force: true }); }
    }
  }, 15_000);

  it("publishes READY then one draft grant and completes with one base journal traversal", async () => {
    const artifactId = `writer-artifact:${sha256CanonicalJson({ executionContextId: HASH_A, draftContentHash: sha256Utf8(DRAFT), producerContextHash: INVOCATION_AUTHORITY_HASH })}`;
    const exact = fixture(false, false, { artifactId });
    const root = await mkdtemp(join(tmpdir(), "muses-draft-grant-work-"));
    try {
      seedReady(root, exact.authority);
      let parsedFrames = 0;
      let bytesRead = 0;
      const capability = createFileSystemArtifactCommitPersistenceV0(root, [], {
        onJournalFrameParsed: () => { parsedFrames += 1; },
        onJournalBytesRead: (count) => { bytesRead += count; },
      });
      const owner = {};
      const publication = {
        executionContextId: HASH_A, invocationAuthorityHash: INVOCATION_AUTHORITY_HASH, writerInvocationHash: HASH_A,
        draftContentHash: sha256Utf8(DRAFT), chapterSpecRevision: exact.authority.chapterSpecRevision,
        manuscriptSnapshotRevision: exact.authority.manuscriptSnapshotRevision,
        retainedReadyAuthority: exact.authority.publicationAuthority,
      };
      bindArtifactCommitPersistenceOwnerV0(capability, owner);
      bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) => JSON.stringify(candidate) === JSON.stringify(publication));
      const { expectedChapterHead: _head, ...runtimeAuthority } = exact.authority;
      expect(commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority).status).toBe("COMMITTED");
      expect(parsedFrames).toBe(2);
      expect(bytesRead).toBeGreaterThan(0);
      const kinds = (await authorityRecords(root)).map((record) => (record as unknown as { kind: string }).kind);
      expect(kinds).toEqual([
        "manifest-transition-v0", "manifest-transition-v0", "artifact-publication-grant-v2",
        "content-cas-v0", "content-cas-v0", "artifact-pending-v2", "artifact-commit-v2",
      ]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("rejects a Writer invocation-hash splice before any draft publication frame", async () => {
    const artifactId = `writer-artifact:${sha256CanonicalJson({
      executionContextId: HASH_A,
      draftContentHash: sha256Utf8(DRAFT),
      producerContextHash: INVOCATION_AUTHORITY_HASH,
    })}`;
    const exact = fixture(false, false, { artifactId }).authority;
    for (const mutate of [
      (candidate: typeof exact) => { candidate.writerInvocation = { ...candidate.writerInvocation, invocationHash: HASH_B }; },
      (candidate: typeof exact) => { candidate.writerInvocation = { ...candidate.writerInvocation, bundleHash: HASH_B }; },
      (candidate: typeof exact) => { candidate.writerInvocation = { ...candidate.writerInvocation, agentContextId: HASH_C }; },
      (candidate: typeof exact) => { candidate.writerInvocation = { ...candidate.writerInvocation, executionContextId: HASH_B }; },
    ]) {
      const forged = clone(exact);
      mutate(forged);
      const memory = new InMemoryArtifactCommitStoreV0();
      expectCode(() => commitArtifactV0(forged, memory), "CONTEXT_HASH_MISMATCH");
      expect(memory.readArtifact(artifactId)).toEqual({ state: "ABSENT" });
    }

    const forged = clone(exact);
    forged.writerInvocation = { ...forged.writerInvocation, invocationHash: HASH_B };
    const root = await mkdtemp(join(tmpdir(), "muses-invocation-splice-"));
    try {
      seedReady(root, exact);
      const before = await authorityRecords(root);
      expect(before.map((record) => (record as { kind: string }).kind)).toEqual([
        "manifest-transition-v0", "manifest-transition-v0",
      ]);
      const capability = createFileSystemArtifactCommitPersistenceV0(root);
      const owner = {};
      const publication = {
        executionContextId: HASH_A,
        invocationAuthorityHash: INVOCATION_AUTHORITY_HASH,
        writerInvocationHash: HASH_B,
        draftContentHash: sha256Utf8(DRAFT),
        chapterSpecRevision: exact.chapterSpecRevision,
        manuscriptSnapshotRevision: exact.manuscriptSnapshotRevision,
        retainedReadyAuthority: exact.publicationAuthority,
      };
      bindArtifactCommitPersistenceOwnerV0(capability, owner);
      bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) => JSON.stringify(candidate) === JSON.stringify(publication));
      const { expectedChapterHead: _head, ...runtimeAuthority } = forged;
      expectCode(() => commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority), "CONTEXT_HASH_MISMATCH");
      expect(await authorityRecords(root)).toEqual(before);

      const reopened = createFileSystemArtifactCommitPersistenceV0(root);
      expect(loadReaderDisclosureStateV0(reopened, "fact-missing")).toEqual({ state: "ABSENT" });
      expect(await authorityRecords(root)).toEqual(before);
    } finally { await rm(root, { recursive: true, force: true }); }

    const replayRoot = await mkdtemp(join(tmpdir(), "muses-invocation-splice-replay-"));
    try {
      seedReady(replayRoot, exact);
      const capability = createFileSystemArtifactCommitPersistenceV0(replayRoot);
      const owner = {};
      const publication = {
        executionContextId: HASH_A,
        invocationAuthorityHash: INVOCATION_AUTHORITY_HASH,
        writerInvocationHash: HASH_A,
        draftContentHash: sha256Utf8(DRAFT),
        chapterSpecRevision: exact.chapterSpecRevision,
        manuscriptSnapshotRevision: exact.manuscriptSnapshotRevision,
        retainedReadyAuthority: exact.publicationAuthority,
      };
      bindArtifactCommitPersistenceOwnerV0(capability, owner);
      bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) => JSON.stringify(candidate) === JSON.stringify(publication));
      const { expectedChapterHead: _head, ...runtimeAuthority } = exact;
      expect(commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority).status).toBe("COMMITTED");
      const records = await authorityRecords(replayRoot);
      const grant = records[2] as unknown as { kind: "artifact-publication-grant-v2"; key: Sha256; value: Record<string, JsonValue> };
      expect(grant.kind).toBe("artifact-publication-grant-v2");
      const splicedValue = { ...grant.value, writerInvocationHash: HASH_B } as JsonValue;
      const splicedGrant = { ...grant, key: sha256CanonicalJson(splicedValue), value: splicedValue } as unknown as JsonValue;
      await rewriteAuthorityRecords(replayRoot, [...records.slice(0, 2), splicedGrant]);
      const reopened = createFileSystemArtifactCommitPersistenceV0(replayRoot);
      expect(() => loadReaderDisclosureStateV0(reopened, "fact-missing"))
        .toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
    } finally { await rm(replayRoot, { recursive: true, force: true }); }
  });

  it("rejects cross-draft grant substitution and a grant reordered before its READY predecessor", async () => {
    const firstArtifactId = `writer-artifact:${sha256CanonicalJson({ executionContextId: HASH_A, draftContentHash: sha256Utf8(DRAFT), producerContextHash: INVOCATION_AUTHORITY_HASH })}`;
    const first = fixture(false, false, { artifactId: firstArtifactId }).authority;
    const second = fixture(false, false, { draft: "另一份正文。", artifactId: "writer-artifact-other" }).authority;
    const store = new InMemoryArtifactCommitStoreV0();
    commitArtifactV0(first, store);
    const firstEnvelope = buildArtifactCommitEnvelopeV0(first);
    const secondEnvelope = buildArtifactCommitEnvelopeV0(second);
    const forgedPayload = { ...secondEnvelope.payload, publicationGrantHash: firstEnvelope.payload.publicationGrantHash };
    const forgedEnvelope = { artifactCommitHash: sha256CanonicalJson(forgedPayload), payload: forgedPayload };
    const pending = buildArtifactPendingRecordV0({
      artifactId: forgedPayload.artifactId, chapterSpecArtifactId: forgedPayload.chapterSpecArtifactId,
      chapterSpecRevision: forgedPayload.chapterSpecRevision, manuscriptSnapshotRevision: forgedPayload.manuscriptSnapshotRevision,
      publicationGrantHash: forgedPayload.publicationGrantHash, chapterNumber: forgedPayload.chapterNumber,
      draftContentHash: forgedPayload.draftContentHash, boundDraftIdentity: forgedPayload.boundDraftIdentity,
      intendedArtifactCommitHash: forgedEnvelope.artifactCommitHash, expectedChapterHead: forgedPayload.expectedChapterHead,
    });
    expect(store.compareAndSetPending(pending)).toBe("APPLIED");
    expect(store.atomicCommit({
      pending, envelope: forgedEnvelope, transitions: forgedPayload.readerStateTransitions,
      expectedChapterHeadHash: forgedPayload.expectedChapterHead?.headHash ?? null,
      chapterHead: buildArtifactChapterHeadV0({ chapterNumber: forgedPayload.chapterNumber, revision: 2, artifactId: forgedPayload.artifactId, artifactCommitHash: forgedEnvelope.artifactCommitHash, predecessorHeadHash: forgedPayload.expectedChapterHead?.headHash ?? null }),
    })).toBe("CONFLICT");

    const root = await mkdtemp(join(tmpdir(), "muses-grant-before-ready-"));
    try {
      seedReady(root, first);
      const capability = createFileSystemArtifactCommitPersistenceV0(root);
      const owner = {};
      const publication = { executionContextId: HASH_A, invocationAuthorityHash: INVOCATION_AUTHORITY_HASH, writerInvocationHash: HASH_A, draftContentHash: sha256Utf8(DRAFT), chapterSpecRevision: first.chapterSpecRevision, manuscriptSnapshotRevision: first.manuscriptSnapshotRevision, retainedReadyAuthority: first.publicationAuthority };
      bindArtifactCommitPersistenceOwnerV0(capability, owner);
      bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) => JSON.stringify(candidate) === JSON.stringify(publication));
      const { expectedChapterHead: _head, ...runtimeAuthority } = first;
      commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority);
      const records = await authorityRecords(root);
      const grant = records.find((record) => (record as unknown as { kind: string }).kind === "artifact-publication-grant-v2")!;
      await rewriteAuthorityRecords(root, [grant, ...records.filter((record) => record !== grant)]);
      const reopened = createFileSystemArtifactCommitPersistenceV0(root);
      expect(() => loadReaderDisclosureStateV0(reopened, "fact-1")).toThrow(/prior READY/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("never lets future authority blobs retroactively authorize an earlier filesystem commit", async () => {
    const artifactId = `writer-artifact:${sha256CanonicalJson({
      executionContextId: HASH_A, draftContentHash: sha256Utf8(DRAFT), producerContextHash: INVOCATION_AUTHORITY_HASH,
    })}`;
    const exact = fixture(false, true, {
      deltaMode: "EXPLICIT", earliestExplicitChapter: 6, scalarGenesis: true,
      chapterNumber: 6, scalarManuscriptChapter: 5, artifactId,
      chapterSpecArtifactId: "chapter-spec:test-book:chapter-6",
    });
    const root = await mkdtemp(join(tmpdir(), "muses-scalar-future-authority-"));
    try {
      seedReady(root, exact.authority);
      const capability = createFileSystemArtifactCommitPersistenceV0(root);
      const owner = {};
      const publication = {
        executionContextId: HASH_A, invocationAuthorityHash: INVOCATION_AUTHORITY_HASH, writerInvocationHash: HASH_A, draftContentHash: sha256Utf8(DRAFT),
        sourceDependency: exact.authority.sourceDependency!, chapterSpecRevision: exact.authority.chapterSpecRevision,
        manuscriptSnapshotRevision: exact.authority.manuscriptSnapshotRevision, retainedReadyAuthority: exact.authority.publicationAuthority,
      };
      bindArtifactCommitPersistenceOwnerV0(capability, owner);
      bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) => JSON.stringify(candidate) === JSON.stringify(publication));
      const { expectedChapterHead: _head, ...runtimeAuthority } = exact.authority;
      commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority);
      const records = await authorityRecords(root);
      const kind = (record: JsonValue): string | undefined =>
        record !== null && typeof record === "object" && !Array.isArray(record)
          ? (record as Record<string, JsonValue>).kind as string | undefined
          : undefined;
      const namespace = (record: JsonValue): string | undefined =>
        record !== null && typeof record === "object" && !Array.isArray(record)
          ? (record as Record<string, JsonValue>).namespace as string | undefined
          : undefined;
      const blobs = records.filter((record) => kind(record) === "content-cas-v0" && namespace(record) === "artifact-authorities");
      const grants = records.filter((record) => kind(record) === "artifact-publication-grant-v2");
      const commits = records.filter((record) => kind(record) === "artifact-commit-v2");
      const other = records.filter((record) => !blobs.includes(record) && !commits.includes(record));
      expect(blobs).toHaveLength(2);
      expect(grants).toHaveLength(1);
      expect(commits).toHaveLength(1);
      await rewriteAuthorityRecords(root, [...other, ...commits, ...blobs]);
      const reopened = createFileSystemArtifactCommitPersistenceV0(root);
      expect(() => loadReaderDisclosureStateV0(reopened, "fact-1")).toThrow(/prior exact retained authority/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("reopens exact old pending/commit records only as affected legacy-incompatible authority", async () => {
    const artifactId = `writer-artifact:${sha256CanonicalJson({ executionContextId: HASH_A, draftContentHash: sha256Utf8(DRAFT), producerContextHash: INVOCATION_AUTHORITY_HASH })}`;
    const exact = fixture(false, true, { deltaMode: "EXPLICIT", earliestExplicitChapter: 1, scalarGenesis: true, artifactId });
    const root = await mkdtemp(join(tmpdir(), "muses-legacy-artifact-v0-"));
    try {
      seedReady(root, exact.authority);
      const capability = createFileSystemArtifactCommitPersistenceV0(root);
      const owner = {};
      const publication = {
        executionContextId: HASH_A, invocationAuthorityHash: INVOCATION_AUTHORITY_HASH, writerInvocationHash: HASH_A, draftContentHash: sha256Utf8(DRAFT),
        sourceDependency: exact.authority.sourceDependency!, chapterSpecRevision: exact.authority.chapterSpecRevision,
        manuscriptSnapshotRevision: exact.authority.manuscriptSnapshotRevision, retainedReadyAuthority: exact.authority.publicationAuthority,
      };
      bindArtifactCommitPersistenceOwnerV0(capability, owner);
      bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) => JSON.stringify(candidate) === JSON.stringify(publication));
      const { expectedChapterHead: _head, ...runtimeAuthority } = exact.authority;
      commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority);
      const legacy = (await authorityRecords(root)).map((record) => {
        const object = record as unknown as Record<string, JsonValue>;
        if (object.kind === "artifact-pending-v2") {
          const value = object.value as unknown as Record<string, JsonValue>;
          const { chapterSpecRevision: _spec, manuscriptSnapshotRevision: _manuscript, publicationGrantHash: _publication, schemaVersion: _version, ...fields } = value;
          return { ...object, kind: "artifact-pending-v0", value: { schemaVersion: "artifact-pending-v0", ...fields } } as unknown as JsonValue;
        }
        if (object.kind === "artifact-commit-v2") {
          const envelope = object.value as unknown as { artifactCommitHash: string; payload: Record<string, JsonValue> };
          const { chapterSpecRevision: _spec, manuscriptSnapshotRevision: _manuscript, publicationGrantHash: _publication, schemaVersion: _version, ...fields } = envelope.payload;
          const payload = { schemaVersion: "artifact-commit-v0", ...fields };
          const artifactCommitHash = sha256CanonicalJson(payload);
          const oldHead = object.head as unknown as { chapterNumber: number; revision: number; artifactId: string; predecessorHeadHash: Sha256 | null };
          const head = buildArtifactChapterHeadV0({
            chapterNumber: oldHead.chapterNumber,
            revision: oldHead.revision,
            artifactId: oldHead.artifactId,
            predecessorHeadHash: oldHead.predecessorHeadHash,
            artifactCommitHash,
          });
          return { ...object, kind: "artifact-commit-v0", value: { artifactCommitHash, payload }, head } as unknown as JsonValue;
        }
        return record;
      });
      await rewriteAuthorityRecords(root, legacy);
      const reopened = createFileSystemArtifactCommitPersistenceV0(root);
      expect(() => loadReaderDisclosureStateV0(reopened, "fact-1")).toThrow(/legacy reader-state authority is incompatible/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("rejects forged scalar source and substituted exact ChapterSpec/manuscript authority in memory and on disk", async () => {
    const cases = [
      fixture(false, true, { deltaMode: "EXPLICIT", earliestExplicitChapter: 1, scalarGenesis: true, scalarSourceRevision: "v999" }),
      (() => {
        const value = fixture(false, true, { deltaMode: "EXPLICIT", earliestExplicitChapter: 1, scalarGenesis: true });
        return { ...value, authority: { ...value.authority, chapterSpecArtifactId: "chapter-spec:test-book:substituted" } };
      })(),
      (() => {
        const value = fixture(false, true, { deltaMode: "EXPLICIT", earliestExplicitChapter: 1, scalarGenesis: true });
        return { ...value, authority: { ...value.authority, manuscriptSnapshotRevision: { ...value.authority.manuscriptSnapshotRevision, revision: `chapter:9:${HASH_A}` } } };
      })(),
    ];
    for (const forged of cases) {
      const store = new InMemoryArtifactCommitStoreV0();
      expect(() => commitArtifactV0(forged.authority, store)).toThrow();
      expect(store.readReaderState("fact-1")).toEqual({ state: "ABSENT" });

      const artifactId = `writer-artifact:${sha256CanonicalJson({
        executionContextId: HASH_A,
        draftContentHash: sha256Utf8(DRAFT),
        producerContextHash: INVOCATION_AUTHORITY_HASH,
      })}`;
      const diskForged = { ...forged, authority: { ...forged.authority, artifactId, boundDraftIdentity: { ...forged.authority.boundDraftIdentity, artifactId } } };
      const root = await mkdtemp(join(tmpdir(), "muses-scalar-genesis-forge-"));
      try {
        seedReady(root, diskForged.authority);
        const capability = createFileSystemArtifactCommitPersistenceV0(root);
        const owner = {};
        const publication = {
          executionContextId: HASH_A,
          invocationAuthorityHash: INVOCATION_AUTHORITY_HASH,
          writerInvocationHash: HASH_A,
          draftContentHash: sha256Utf8(DRAFT),
          sourceDependency: diskForged.authority.sourceDependency!,
          chapterSpecRevision: diskForged.authority.chapterSpecRevision,
          manuscriptSnapshotRevision: diskForged.authority.manuscriptSnapshotRevision,
          retainedReadyAuthority: diskForged.authority.publicationAuthority,
        };
        bindArtifactCommitPersistenceOwnerV0(capability, owner);
        bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) =>
          JSON.stringify(candidate) === JSON.stringify(publication));
        const { expectedChapterHead: _head, ...runtimeAuthority } = diskForged.authority;
        expect(() => commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority)).toThrow();
        expect(loadReaderDisclosureStateV0(capability, "fact-1")).toEqual({ state: "ABSENT" });
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  it("rejects a coherent ChapterSpec substitution against the independently retained runtime READY root", () => {
    const { authority } = fixture();
    const store = new InMemoryArtifactCommitStoreV0();
    const capability = createArtifactCommitPersistenceCapabilityV0(store);
    const owner = {};
    const publication = {
      executionContextId: HASH_A, invocationAuthorityHash: INVOCATION_AUTHORITY_HASH, writerInvocationHash: HASH_A, draftContentHash: sha256Utf8(DRAFT),
      chapterSpecRevision: authority.chapterSpecRevision, manuscriptSnapshotRevision: authority.manuscriptSnapshotRevision,
      retainedReadyAuthority: authority.publicationAuthority,
    };
    bindArtifactCommitPersistenceOwnerV0(capability, owner);
    bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) => JSON.stringify(candidate) === JSON.stringify(publication));
    const forgedRevision = { ...authority.chapterSpecRevision, artifactId: "chapter-spec-substituted", revision: "accepted:forged" };
    const forgedCompilationKey = { ...authority.publicationAuthority.compilationKey, chapterSpecRevision: forgedRevision };
    const forgedPublication = {
      ...authority.publicationAuthority,
      compilationKey: forgedCompilationKey,
      compilationKeyHash: sha256CanonicalJson(forgedCompilationKey),
    };
    const { expectedChapterHead: _head, ...runtimeAuthority } = {
      ...authority,
      chapterSpecArtifactId: forgedRevision.artifactId,
      chapterSpecRevision: forgedRevision,
      publicationAuthority: forgedPublication,
    };
    expectCode(() => commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority), "CONTEXT_HASH_MISMATCH");
    expect(store.readArtifact(authority.artifactId)).toEqual({ state: "ABSENT" });
  });

  it("enforces frozen disclosure mode and earliest chapter authority with zero writes", () => {
    const none = fixture(false, true, { preRevealModes: ["NONE"] });
    const noneStore = new InMemoryArtifactCommitStoreV0([{ revision: none.readerStateRevision, value: none.readerState }]);
    expectCode(() => commitArtifactV0(none.authority, noneStore), "DELTA_ATTESTATION_STALE");
    expect(noneStore.readArtifact(none.authority.artifactId)).toEqual({ state: "ABSENT" });
    const early = fixture(false, true, { deltaMode: "EXPLICIT", earliestExplicitChapter: 2 });
    const earlyStore = new InMemoryArtifactCommitStoreV0([{ revision: early.readerStateRevision, value: early.readerState }]);
    expectCode(() => commitArtifactV0(early.authority, earlyStore), "DELTA_ATTESTATION_STALE");
    expect(earlyStore.readArtifact(early.authority.artifactId)).toEqual({ state: "ABSENT" });
    const permitted = fixture(false, true, { deltaMode: "EXPLICIT", earliestExplicitChapter: 1 });
    const permittedStore = new InMemoryArtifactCommitStoreV0([{ revision: permitted.readerStateRevision, value: permitted.readerState }]);
    expect(commitArtifactV0(permitted.authority, permittedStore).status).toBe("COMMITTED");
    expect(permittedStore.readReaderState("fact-1")).toMatchObject({ value: { state: "EXPLICIT" } });
  });

  it("pins exact publication and attestation authority before PENDING so A-crash-B fails and exact A retry converges", () => {
    const { authority } = fixture();
    const backing = new InMemoryArtifactCommitStoreV0();
    let crashed = false;
    const crashAfterPending = {
      compareAndSetPublicationGrant: backing.compareAndSetPublicationGrant.bind(backing),
      compareAndSetPending: (pending: Parameters<typeof backing.compareAndSetPending>[0]) => {
        const result = backing.compareAndSetPending(pending);
        if (!crashed) { crashed = true; throw new Error("crash:after-pending"); }
        return result;
      },
      compareAndSetAuthorityBlob: backing.compareAndSetAuthorityBlob.bind(backing),
      readAuthorityBlob: backing.readAuthorityBlob.bind(backing),
      atomicCommit: backing.atomicCommit.bind(backing),
      readArtifact: backing.readArtifact.bind(backing),
      readReaderState: backing.readReaderState.bind(backing),
      readChapterArtifact: backing.readChapterArtifact.bind(backing),
      readChapterHead: backing.readChapterHead.bind(backing),
    };
    expect(() => commitArtifactV0(authority, crashAfterPending)).toThrow(/crash:after-pending/);
    const aEnvelope = buildArtifactCommitEnvelopeV0(authority);
    expect(backing.readArtifact(authority.artifactId)).toMatchObject({ state: "PENDING", pending: { intendedArtifactCommitHash: aEnvelope.artifactCommitHash } });
    expect(backing.readAuthorityBlob(aEnvelope.payload.validationAuthorityHash)).toMatchObject({ state: "PRESENT" });
    const divergent = clone(authority);
    divergent.expectedCommitPolicyVersion = "other-commit-policy-v0";
    expectCode(() => commitArtifactV0(divergent, backing), "CONTEXT_HASH_MISMATCH");
    expect(backing.readAuthorityBlob(aEnvelope.payload.validationAuthorityHash)).toMatchObject({ state: "PRESENT" });
    expect(commitArtifactV0(authority, backing).status).toBe("COMMITTED");
  });

  it("rejects stale bases and wrong evidence without partial reader-state writes", () => {
    const fixtureValue = fixture(false, true);
    const staleStore = new InMemoryArtifactCommitStoreV0([{
      revision: { ...fixtureValue.readerStateRevision, revision: "r2" },
      value: fixtureValue.readerState,
    }]);
    expect(() => commitArtifactV0(fixtureValue.authority, staleStore)).toThrow();
    expect(staleStore.readReaderState("fact-1")).toMatchObject({ value: { state: "UNREVEALED" } });
    expect(staleStore.readArtifact(fixtureValue.authority.artifactId)).toMatchObject({ state: "PENDING" });

    const wrong = clone(fixtureValue.authority);
    wrong.disclosureAuthority.deltaSet.payload.deltas[0]!.evidenceSpanRefs[0] = revision("wrong-evidence");
    const cleanStore = new InMemoryArtifactCommitStoreV0([{ revision: fixtureValue.readerStateRevision, value: fixtureValue.readerState }]);
    expect(() => commitArtifactV0(wrong, cleanStore)).toThrow();
    expect(cleanStore.readArtifact(wrong.artifactId)).toEqual({ state: "ABSENT" });
  });

  it("rejects changed draft, invocation, validation, or delta authority without COMMITTED", () => {
    for (const mutate of [
      (value: ReturnType<typeof fixture>["authority"]) => { value.draft += "变"; },
      (value: ReturnType<typeof fixture>["authority"]) => { value.writerInvocation = { ...value.writerInvocation, bundleHash: HASH_B }; },
      (value: ReturnType<typeof fixture>["authority"]) => { value.validationAttestation = { ...value.validationAttestation, draftContentHash: HASH_C }; },
      (value: ReturnType<typeof fixture>["authority"]) => { value.disclosureDeltaAttestation = { ...value.disclosureDeltaAttestation, extractorVersion: "wrong" }; },
    ]) {
      const { authority } = fixture();
      const candidate = clone(authority);
      mutate(candidate);
      const store = new InMemoryArtifactCommitStoreV0();
      expect(() => commitArtifactV0(candidate, store)).toThrow();
      expect(store.readArtifact(authority.artifactId)).toEqual({ state: "ABSENT" });
    }
  });

  it("rejects blocking validation before PENDING is written", () => {
    const { authority } = fixture();
    const candidate = clone(authority);
    candidate.validationAttestation = { ...candidate.validationAttestation, blockingViolationCount: 1 };
    const store = new InMemoryArtifactCommitStoreV0();
    expect(() => commitArtifactV0(candidate, store)).toThrow();
    expect(store.readArtifact(candidate.artifactId)).toEqual({ state: "ABSENT" });
  });

  it("strictly rejects unknown fields, getters, cycles, and divergent same-key retries", () => {
    const { authority } = fixture();
    const envelope = buildArtifactCommitEnvelopeV0(authority);
    expectCode(() => verifyArtifactCommitEnvelopeV0({ ...envelope, unknown: true }), "CONTEXT_HASH_MISMATCH");
    let getterCalls = 0;
    const getter = Object.defineProperty({}, "payload", { enumerable: true, get() { getterCalls += 1; return envelope.payload; } });
    expectCode(() => verifyArtifactCommitEnvelopeV0(getter), "CONTEXT_WORK_LIMIT");
    expect(getterCalls).toBe(0);
    const cycle: { self?: unknown } = {}; cycle.self = cycle;
    expectCode(() => verifyArtifactCommitEnvelopeV0(cycle), "CONTEXT_WORK_LIMIT");
    const changedBytes = Buffer.from("篡改正文", "utf8");
    const changedPayload = {
      ...envelope.payload,
      draftUtf8Base64: changedBytes.toString("base64url"),
      draftUtf8ByteLength: changedBytes.byteLength,
    };
    expectCode(() => verifyArtifactCommitEnvelopeV0({
      artifactCommitHash: sha256CanonicalJson(changedPayload),
      payload: changedPayload,
    }), "CONTEXT_HASH_MISMATCH");
    const store = new InMemoryArtifactCommitStoreV0();
    commitArtifactV0(authority, store);
    const divergent = clone(authority);
    divergent.boundDraftIdentity = { ...divergent.boundDraftIdentity, draftContentHash: HASH_C };
    expect(() => commitArtifactV0(divergent, store)).toThrow();
    const pending = buildArtifactPendingRecordV0({
      artifactId: envelope.payload.artifactId, chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
      chapterSpecRevision: envelope.payload.chapterSpecRevision,
      manuscriptSnapshotRevision: envelope.payload.manuscriptSnapshotRevision,
      publicationGrantHash: envelope.payload.publicationGrantHash,
      chapterNumber: envelope.payload.chapterNumber, draftContentHash: envelope.payload.draftContentHash,
      boundDraftIdentity: envelope.payload.boundDraftIdentity, intendedArtifactCommitHash: envelope.artifactCommitHash,
      expectedChapterHead: null,
    });
    let pendingGetterCalls = 0;
    const getterPending = Object.defineProperty({}, "artifactId", { enumerable: true, get() { pendingGetterCalls += 1; return pending.artifactId; } });
    expectCode(() => buildArtifactPendingRecordV0(getterPending as never), "CONTEXT_WORK_LIMIT");
    expect(pendingGetterCalls).toBe(0);
    const sparse = clone(pending) as unknown as { boundDraftIdentity: unknown[] };
    sparse.boundDraftIdentity = new Array(2);
    expectCode(() => buildArtifactPendingRecordV0(sparse as never), "CONTEXT_WORK_LIMIT");
    expectCode(() => buildArtifactPendingRecordV0({ ...pending, artifactId: "x".repeat(20_000) }), "CONTEXT_WORK_LIMIT");
  });

  it("rejects a structurally valid envelope whose inner validation authority blob is forged", () => {
    const { authority } = fixture();
    const envelope = buildArtifactCommitEnvelopeV0(authority);
    const forgedValidation = clone(authority.validationAuthority);
    forgedValidation.results[0]!.payload.valid = false;
    const forgedValidationHash = sha256CanonicalJson(forgedValidation);
    const forgedPayload = { ...envelope.payload, validationAuthorityHash: forgedValidationHash };
    const forgedEnvelope = {
      artifactCommitHash: sha256CanonicalJson(forgedPayload),
      payload: forgedPayload,
    };
    expect(() => verifyArtifactCommitEnvelopeV0(forgedEnvelope)).not.toThrow();
    const store = new InMemoryArtifactCommitStoreV0();
    expect(() => commitArtifactV0(authority, {
      compareAndSetPublicationGrant: store.compareAndSetPublicationGrant.bind(store),
      compareAndSetAuthorityBlob: () => { throw new Error("stop-after-grant"); },
      readAuthorityBlob: store.readAuthorityBlob.bind(store),
      compareAndSetPending: store.compareAndSetPending.bind(store),
      atomicCommit: store.atomicCommit.bind(store),
      readArtifact: store.readArtifact.bind(store),
      readReaderState: store.readReaderState.bind(store),
      readChapterArtifact: store.readChapterArtifact.bind(store),
      readChapterHead: store.readChapterHead.bind(store),
    })).toThrow("stop-after-grant");
    expect(store.compareAndSetAuthorityBlob(forgedValidationHash, forgedValidation as never)).toBe("APPLIED");
    expect(store.compareAndSetAuthorityBlob(envelope.payload.disclosureAuthorityHash, authority.disclosureAuthority as never)).toBe("APPLIED");
    const pending = buildArtifactPendingRecordV0({
      artifactId: envelope.payload.artifactId, chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
      chapterSpecRevision: envelope.payload.chapterSpecRevision,
      manuscriptSnapshotRevision: envelope.payload.manuscriptSnapshotRevision,
      publicationGrantHash: envelope.payload.publicationGrantHash,
      chapterNumber: envelope.payload.chapterNumber, draftContentHash: envelope.payload.draftContentHash,
      boundDraftIdentity: envelope.payload.boundDraftIdentity,
      intendedArtifactCommitHash: forgedEnvelope.artifactCommitHash,
      expectedChapterHead: null,
    });
    store.compareAndSetPending(pending);
    expect(() => store.atomicCommit({
      pending,
      envelope: forgedEnvelope,
      transitions: forgedPayload.readerStateTransitions,
      expectedChapterHeadHash: null,
      chapterHead: buildArtifactChapterHeadV0({
        chapterNumber: forgedPayload.chapterNumber,
        revision: 1,
        artifactId: forgedPayload.artifactId,
        artifactCommitHash: forgedEnvelope.artifactCommitHash,
        predecessorHeadHash: null,
      }),
    })).toThrow();
    expect(store.readArtifact(envelope.payload.artifactId)).toMatchObject({ state: "PENDING" });
  });

  it("gates later work on an exact non-replaceable COMMITTED reread, rejecting ABSENT and PENDING", () => {
    const { authority } = fixture();
    const store = new InMemoryArtifactCommitStoreV0();
    const capability = createArtifactCommitPersistenceCapabilityV0(store);
    const materializer = new WriterContextMaterializerV0(isolatedFormalStores() as never, capability);
    expectCode(() => requirePriorCommittedArtifactForRuntimeV0(capability, materializer, 1), "CONTEXT_HASH_MISMATCH");
    const envelope = buildArtifactCommitEnvelopeV0(authority);
    store.compareAndSetPending(buildArtifactPendingRecordV0({
      artifactId: envelope.payload.artifactId, chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
      chapterSpecRevision: envelope.payload.chapterSpecRevision,
      manuscriptSnapshotRevision: envelope.payload.manuscriptSnapshotRevision,
      publicationGrantHash: envelope.payload.publicationGrantHash,
      chapterNumber: envelope.payload.chapterNumber, draftContentHash: envelope.payload.draftContentHash,
      boundDraftIdentity: envelope.payload.boundDraftIdentity,
      intendedArtifactCommitHash: envelope.artifactCommitHash,
      expectedChapterHead: null,
    }));
    expectCode(() => requirePriorCommittedArtifactForRuntimeV0(capability, materializer, 1), "CONTEXT_HASH_MISMATCH");
    const receipt = commitArtifactV0(authority, store);
    expect(requirePriorCommittedArtifactForRuntimeV0(capability, materializer, 1)).toEqual(receipt);
    expect(Object.prototype.hasOwnProperty.call(WriterContextMaterializerV0.prototype, "verifyCommittedArtifact")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(WriterContextMaterializerV0.prototype, "requirePriorCommittedArtifact")).toBe(false);
  });

  it("retries crashes before and after each attestation-authority blob without minting duplicate deltas", () => {
    for (const crashAt of [1, 2, 3, 4]) {
      const { authority } = fixture();
      const backing = new InMemoryArtifactCommitStoreV0();
      let boundary = 0;
      const crashing = {
        compareAndSetPublicationGrant: backing.compareAndSetPublicationGrant.bind(backing),
        compareAndSetAuthorityBlob: (key: Sha256, value: never) => {
          boundary += 1;
          if (boundary === crashAt) throw new Error(`crash:before-or-after-blob:${crashAt}`);
          const status = backing.compareAndSetAuthorityBlob(key, value);
          boundary += 1;
          if (boundary === crashAt) throw new Error(`crash:before-or-after-blob:${crashAt}`);
          return status;
        },
        readAuthorityBlob: (key: Sha256) => backing.readAuthorityBlob(key),
        compareAndSetPending: backing.compareAndSetPending.bind(backing),
        atomicCommit: backing.atomicCommit.bind(backing),
        readArtifact: backing.readArtifact.bind(backing),
        readReaderState: backing.readReaderState.bind(backing),
        readChapterArtifact: backing.readChapterArtifact.bind(backing),
        readChapterHead: backing.readChapterHead.bind(backing),
      };
      expect(() => commitArtifactV0(authority, crashing)).toThrow(/crash:/);
      expect(backing.readArtifact(authority.artifactId)).not.toMatchObject({ state: "COMMITTED" });
      expect(commitArtifactV0(authority, backing).status).toBe("COMMITTED");
      expect(commitArtifactV0(authority, backing).status).toBe("COMMITTED");
    }
  });

  it("advances one authenticated chapter head for rerolls and keeps exact retries idempotent", () => {
    const store = new InMemoryArtifactCommitStoreV0();
    const a = fixture().authority;
    const b = fixture(false, false, { draft: "重写正文。", artifactId: "writer-artifact-2" }).authority;
    const aReceipt = commitArtifactV0(a, store);
    expect(commitArtifactV0(a, store)).toEqual(aReceipt);
    const aHead = store.readChapterHead(1);
    expect(aHead).toMatchObject({ state: "PRESENT", head: { revision: 1, artifactId: a.artifactId, predecessorHeadHash: null } });
    if (aHead.state !== "PRESENT") throw new Error("missing chapter head");
    const bReceipt = commitArtifactV0({
      ...b,
      expectedChapterHead: {
        chapterNumber: aHead.head.chapterNumber,
        revision: aHead.head.revision,
        artifactId: aHead.head.artifactId,
        artifactCommitHash: aHead.head.artifactCommitHash,
        headHash: aHead.head.headHash,
      },
    }, store);
    expect(store.readChapterArtifact(1)).toMatchObject({ state: "COMMITTED", commit: { artifactCommitHash: bReceipt.artifactCommitHash } });
    expect(store.readChapterHead(1)).toMatchObject({ state: "PRESENT", head: { revision: 2, artifactId: b.artifactId, predecessorHeadHash: (aHead as { head: { headHash: Sha256 } }).head.headHash } });
  });

  it("deterministically conflicts divergent heads prepared from the same predecessor", () => {
    const store = new InMemoryArtifactCommitStoreV0();
    const left = fixture(false, false, { draft: "左正文。", artifactId: "writer-artifact-left" }).authority;
    const right = fixture(false, false, { draft: "右正文。", artifactId: "writer-artifact-right" }).authority;
    const originalRead = store.readChapterHead.bind(store);
    const absent = originalRead(1);
    let freeze = true;
    store.readChapterHead = () => freeze ? absent : originalRead(1);
    commitArtifactV0(left, store);
    expectCode(() => commitArtifactV0(right, store), "DELTA_ATTESTATION_STALE");
    freeze = false;
    expect(store.readChapterArtifact(1)).toMatchObject({ state: "COMMITTED", commit: { payload: { artifactId: left.artifactId } } });
    expectCode(() => commitArtifactV0(right, store), "DELTA_ATTESTATION_STALE");
  });

  it("never rebases a retained PENDING retry after an intervening chapter-head winner", () => {
    const store = new InMemoryArtifactCommitStoreV0();
    const a = fixture().authority;
    commitArtifactV0(a, store);
    const aHead = store.readChapterHead(1);
    if (aHead.state !== "PRESENT") throw new Error("missing A head");
    const predecessor = {
      chapterNumber: aHead.head.chapterNumber,
      revision: aHead.head.revision,
      artifactId: aHead.head.artifactId,
      artifactCommitHash: aHead.head.artifactCommitHash,
      headHash: aHead.head.headHash,
    };
    const stale = { ...fixture(false, false, { draft: "待恢复正文。", artifactId: "writer-artifact-stale" }).authority, expectedChapterHead: predecessor };
    const winner = { ...fixture(false, false, { draft: "赢家正文。", artifactId: "writer-artifact-winner" }).authority, expectedChapterHead: predecessor };
    const crashing = {
      compareAndSetPublicationGrant: store.compareAndSetPublicationGrant.bind(store),
      compareAndSetAuthorityBlob: store.compareAndSetAuthorityBlob.bind(store),
      readAuthorityBlob: store.readAuthorityBlob.bind(store),
      compareAndSetPending: store.compareAndSetPending.bind(store),
      atomicCommit: () => { throw new Error("crash:after-pending"); },
      readArtifact: store.readArtifact.bind(store),
      readReaderState: store.readReaderState.bind(store),
      readChapterArtifact: store.readChapterArtifact.bind(store),
      readChapterHead: store.readChapterHead.bind(store),
    };
    expect(() => commitArtifactV0(stale, crashing)).toThrow("crash:after-pending");
    expect(store.readArtifact(stale.artifactId)).toMatchObject({ state: "PENDING", pending: { expectedChapterHead: predecessor } });
    commitArtifactV0(winner, store);
    expectCode(() => commitArtifactV0(stale, store), "DELTA_ATTESTATION_STALE");
    expect(store.readChapterArtifact(1)).toMatchObject({ state: "COMMITTED", commit: { payload: { artifactId: winner.artifactId } } });
  });
});
