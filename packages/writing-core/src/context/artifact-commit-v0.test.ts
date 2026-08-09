import { describe, expect, it } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Sha256, ValidationContextPayload, ValidatorCompletion } from "@muses/writing-contracts";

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
import { createFileSystemArtifactCommitPersistenceV0 } from "./filesystem-content-cas-v0.js";

const HASH_A = `sha256:${"a".repeat(64)}` as Sha256;
const HASH_B = `sha256:${"b".repeat(64)}` as Sha256;
const HASH_C = `sha256:${"c".repeat(64)}` as Sha256;
const DRAFT = "冻结正文。";

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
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
    sourceBundleHash: HASH_C, sourceAgentContextId: HASH_A, producerContextHash: HASH_B,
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
  const authority = {
    artifactId: identity.artifactId, chapterSpecArtifactId: options.scalarGenesis ? "chapter-spec:test-book:chapter-1" : "chapter-spec-1", chapterNumber: options.chapterNumber ?? 1,
    ...(options.scalarGenesis ? { sourceDependency: scalarSourceDependency } : {}),
    expectedChapterHead: null,
    draft, boundDraftIdentity: identity,
    writerInvocation: { invocationHash: HASH_A, authorityHash: HASH_B, bundleHash: HASH_C, agentContextId: HASH_A, executionContextId: HASH_A, targetAgent: "WRITER" as const, frozenToolCount: 0 as const },
    validationContextHash: context.validationSubjectHash, validationPlanHash: plan.validationPlanHash,
    validationAttestation, validationAuthority, disclosureDeltaAttestation, disclosureAuthority,
    expectedCommitPolicyVersion: "artifact-commit-policy-v0",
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
      createFileSystemArtifactCommitPersistenceV0(root);
      expect(await readdir(root)).toEqual([]);
      const capability = createFileSystemArtifactCommitPersistenceV0(root);
      const callerMaterializer = new WriterContextMaterializerV0({} as never, capability);
      expect(Object.prototype.hasOwnProperty.call(callerMaterializer, "dependencies")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(callerMaterializer, "artifactCommitPersistence")).toBe(false);
      const { expectedChapterHead: _expectedChapterHead, ...callerAuthority } = fixture().authority;
      expectCode(() => commitArtifactForRuntimeV0(capability, callerMaterializer, {
        executionContextId: callerAuthority.writerInvocation.executionContextId,
        invocationAuthorityHash: callerAuthority.writerInvocation.authorityHash,
        draftContentHash: callerAuthority.boundDraftIdentity.draftContentHash,
      }, callerAuthority), "CONTEXT_HASH_MISMATCH");
      for (const caller of ["legacy-writer", "reviser", "auditor", "public-caller"]) {
        const forged = Object.freeze({ kind: "runtime-owned-artifact-commit-persistence-v0", caller });
        expectCode(() => commitArtifactForRuntimeV0(forged as never, {}, {
          executionContextId: HASH_A,
          invocationAuthorityHash: HASH_B,
          draftContentHash: sha256Utf8(DRAFT),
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

  it("rejects internally self-consistent scalar genesis with a forged source version or manuscript base in memory and on disk", async () => {
    const cases = [
      { scalarSourceRevision: "v999" as const },
      { scalarManuscriptChapter: 9 },
    ];
    for (const option of cases) {
      const forged = fixture(false, true, {
        deltaMode: "EXPLICIT", earliestExplicitChapter: 1, scalarGenesis: true, ...option,
      });
      const store = new InMemoryArtifactCommitStoreV0();
      expectCode(() => commitArtifactV0(forged.authority, store), "DELTA_ATTESTATION_STALE");
      expect(store.readArtifact(forged.authority.artifactId)).toMatchObject({ state: "PENDING" });
      expect(store.readReaderState("fact-1")).toEqual({ state: "ABSENT" });

      const artifactId = `writer-artifact:${sha256CanonicalJson({
        executionContextId: HASH_A,
        draftContentHash: sha256Utf8(DRAFT),
        producerContextHash: HASH_B,
      })}`;
      const diskForged = fixture(false, true, {
        deltaMode: "EXPLICIT", earliestExplicitChapter: 1, scalarGenesis: true,
        artifactId,
        ...option,
      });
      const root = await mkdtemp(join(tmpdir(), "muses-scalar-genesis-forge-"));
      try {
        const capability = createFileSystemArtifactCommitPersistenceV0(root);
        const owner = {};
        const publication = {
          executionContextId: HASH_A,
          invocationAuthorityHash: HASH_B,
          draftContentHash: sha256Utf8(DRAFT),
          sourceDependency: diskForged.authority.sourceDependency!,
        };
        bindArtifactCommitPersistenceOwnerV0(capability, owner);
        bindArtifactCommitPublicationGuardV0(capability, owner, (candidate) =>
          JSON.stringify(candidate) === JSON.stringify(publication));
        const { expectedChapterHead: _head, ...runtimeAuthority } = diskForged.authority;
        expectCode(() => commitArtifactForRuntimeV0(capability, owner, publication, runtimeAuthority), "DELTA_ATTESTATION_STALE");
        expect(loadReaderDisclosureStateV0(capability, "fact-1")).toEqual({ state: "ABSENT" });
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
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

  it("pins exact intended authority before blobs so A-crash-B fails and exact A retry converges", () => {
    const { authority } = fixture();
    const backing = new InMemoryArtifactCommitStoreV0();
    let crashed = false;
    const crashAfterPending = {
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
    expect(backing.readAuthorityBlob(aEnvelope.payload.validationAuthorityHash)).toEqual({ state: "ABSENT" });
    const divergent = clone(authority);
    divergent.expectedCommitPolicyVersion = "other-commit-policy-v0";
    expectCode(() => commitArtifactV0(divergent, backing), "CONTEXT_HASH_MISMATCH");
    expect(backing.readAuthorityBlob(aEnvelope.payload.validationAuthorityHash)).toEqual({ state: "ABSENT" });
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
    expect(store.compareAndSetAuthorityBlob(forgedValidationHash, forgedValidation as never)).toBe("APPLIED");
    expect(store.compareAndSetAuthorityBlob(envelope.payload.disclosureAuthorityHash, authority.disclosureAuthority as never)).toBe("APPLIED");
    const pending = buildArtifactPendingRecordV0({
      artifactId: envelope.payload.artifactId, chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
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
    const materializer = new WriterContextMaterializerV0({} as never, capability);
    expectCode(() => requirePriorCommittedArtifactForRuntimeV0(capability, materializer, 1), "CONTEXT_HASH_MISMATCH");
    const envelope = buildArtifactCommitEnvelopeV0(authority);
    store.compareAndSetPending(buildArtifactPendingRecordV0({
      artifactId: envelope.payload.artifactId, chapterSpecArtifactId: envelope.payload.chapterSpecArtifactId,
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
