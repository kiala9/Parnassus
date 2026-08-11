import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";
import {
  CodexEntrySchema,
  AgentBundleProjectionAuditSnapshotV0Schema,
  type AgentBundleProjectionAuditSnapshotV0,
  type AgentMachineTokenRegistryV0,
  type ChapterSpecArtifactV2,
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  type PlanningCatalogSnapshotV0,
} from "@muses/writing-contracts";
import {
  AgentRegistry,
  CodexStore,
  EventBus,
  FORMAL_AUDIT_ISSUE_ID_V0,
  InMemoryDraftStore,
  InMemorySnapshotStore,
  Pipeline,
  Router,
  buildDisclosureDeltaAttestationV0,
  buildDisclosureDeltaSetEnvelopeV0,
  buildDisclosureEvidenceSetEnvelopeV0,
  buildValidationAttestationV0,
  buildValidationSupportRegistryEnvelopeV0,
  codexEntryFilename,
  sha256CanonicalJson,
  sha256Utf8,
  surfaceProjectionRegistrySnapshotV0,
  type JsonValue,
  type PipelineAcceptedChapterSpecAuthorityRecordV0,
  type PipelineChapterSpecRuntimeDependenciesV0,
} from "@muses/writing-core";

import { ScriptedRuntime } from "./test-runtime.js";

const hash = (value: unknown) => sha256CanonicalJson(value as JsonValue);
const rawHash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
function canonicalTestJson(value: unknown): string {
  const normalize = (candidate: unknown): unknown => {
    if (Array.isArray(candidate)) return candidate.map(normalize);
    if (candidate !== null && typeof candidate === "object") {
      return Object.fromEntries(Object.keys(candidate).sort().map((key) => [
        key,
        normalize((candidate as Readonly<Record<string, unknown>>)[key]),
      ]));
    }
    return candidate;
  };
  return JSON.stringify(normalize(value));
}

function removeTask15FormalHeadsV1(
  root: string,
  legacyFormalChainAuthorityHash?: string,
  legacyArtifactState: "COMMITTED" | "PENDING" = "COMMITTED",
): Readonly<{ status: "COMMITTED"; artifactId: string; artifactCommitHash: string; draftContentHash: string; executionContextId: string }> | undefined {
  const journalPath = join(root, "writer-context.authority.journal");
  const checkpointPath = join(root, "writer-context.authority.checkpoint");
  const bytes = readFileSync(journalPath);
  let records: Array<Record<string, unknown>> = [];
  let cursor = 0;
  while (cursor < bytes.length) {
    const length = Number.parseInt(bytes.toString("ascii", cursor, cursor + 8), 16);
    const payloadStart = cursor + 74;
    const payloadEnd = payloadStart + length;
    const envelope = JSON.parse(bytes.subarray(payloadStart, payloadEnd).toString("utf8")) as {
      readonly record: { readonly kind?: unknown };
    };
    if (envelope.record.kind !== "formal-journal-head-v1") records.push(envelope.record as Record<string, unknown>);
    cursor = payloadEnd + 1;
  }
  let migratedReceipt: Readonly<{ status: "COMMITTED"; artifactId: string; artifactCommitHash: string; draftContentHash: string; executionContextId: string }> | undefined;
  if (legacyFormalChainAuthorityHash !== undefined) {
    const publication = records.find((record) => record.kind === "artifact-publication-grant-v3");
    const pending = records.find((record) => record.kind === "artifact-pending-v3");
    const committed = records.find((record) => record.kind === "artifact-commit-v3");
    if (publication === undefined || pending === undefined || committed === undefined) {
      throw new Error("committed legacy fixture lacks exact V3 publication records");
    }
    const priorGrant = publication.value as Readonly<Record<string, unknown>>;
    const priorFinal = priorGrant.finalAuthority as Readonly<Record<string, unknown>>;
    const finalAuthority = { ...priorFinal, formalChainAuthorityHash: legacyFormalChainAuthorityHash };
    const priorIdentity = priorGrant.boundDraftIdentity as Readonly<Record<string, unknown>>;
    const artifactId = `reviser-artifact:${hash({
      executionContextId: finalAuthority.executionContextId,
      draftContentHash: priorGrant.draftContentHash,
      producerAgent: finalAuthority.producerAgent,
      parentDraftHash: finalAuthority.parentDraftHash,
      producerBundleHash: finalAuthority.producerBundleHash,
      producerAgentContextId: finalAuthority.producerAgentContextId,
      producerContextHash: finalAuthority.producerContextHash,
      formalChainAuthorityHash: legacyFormalChainAuthorityHash,
    })}`;
    const boundDraftIdentity = { ...priorIdentity, artifactId };
    const priorCommit = committed.value as Readonly<Record<string, unknown>>;
    const priorPayload = priorCommit.payload as Readonly<Record<string, unknown>>;
    const validationRecord = records.find((record) =>
      record.kind === "content-cas-v0" && record.namespace === "artifact-authorities" &&
      record.key === priorPayload.validationAuthorityHash);
    const disclosureRecord = records.find((record) =>
      record.kind === "content-cas-v0" && record.namespace === "artifact-authorities" &&
      record.key === priorPayload.disclosureAuthorityHash);
    if (validationRecord === undefined || disclosureRecord === undefined) {
      throw new Error("committed legacy fixture lacks retained validation/disclosure authorities");
    }
    const priorValidationAuthority = validationRecord.value as Readonly<Record<string, unknown>>;
    const validationAuthority = {
      ...priorValidationAuthority,
      boundDraftIdentity,
      completions: (priorValidationAuthority.completions as readonly Readonly<Record<string, unknown>>[]).map((completion) => ({
        ...completion,
        artifactId,
      })),
    };
    const validationAttestationId = `validation-attestation:${hash({
      artifactId,
      draftHash: priorPayload.draftContentHash,
      validationPlanHash: priorPayload.validationPlanHash,
    })}`;
    const validationAttestation = buildValidationAttestationV0(validationAttestationId, validationAuthority as never);
    const priorEvidenceSet = priorPayload.disclosureEvidenceSet as Readonly<Record<string, unknown>>;
    const priorEvidencePayload = priorEvidenceSet.payload as Readonly<Record<string, unknown>>;
    const evidenceSpanRefs = (priorEvidencePayload.evidenceSpanRefs as readonly Readonly<Record<string, unknown>>[]).map((reference) => ({
      ...reference,
      artifactId: typeof reference.artifactId === "string" && reference.artifactId.startsWith(`${priorPayload.artifactId}:`)
        ? `${artifactId}${reference.artifactId.slice(String(priorPayload.artifactId).length)}`
        : reference.artifactId,
    }));
    const evidenceSet = buildDisclosureEvidenceSetEnvelopeV0({
      ...priorEvidencePayload,
      artifactId,
      evidenceSpanRefs,
    });
    const candidateSet = priorPayload.disclosureCandidateSet;
    const priorDeltaSet = priorPayload.disclosureDeltaSet as Readonly<Record<string, unknown>>;
    const priorDeltaPayload = priorDeltaSet.payload as Readonly<Record<string, unknown>>;
    const deltaSet = buildDisclosureDeltaSetEnvelopeV0(
      {
        ...priorDeltaPayload,
        artifactId,
        evidenceSetHash: evidenceSet.evidenceSetHash,
        deltas: (priorDeltaPayload.deltas as readonly Readonly<Record<string, unknown>>[]).map((delta) => ({
          ...delta,
          evidenceSpanRefs,
        })),
      },
      candidateSet,
      evidenceSet,
      (candidateSet as Readonly<{ candidateFactSetHash: string }>).candidateFactSetHash,
      evidenceSet.evidenceSetHash,
    );
    const priorDisclosureAuthority = disclosureRecord.value as Readonly<Record<string, unknown>>;
    const disclosureAuthority = {
      ...priorDisclosureAuthority,
      validationAttestation,
      validationAuthority,
      deltaSet,
      candidateSet,
      evidenceSet,
      expectedCandidateFactSetHash: (candidateSet as Readonly<{ candidateFactSetHash: string }>).candidateFactSetHash,
      expectedEvidenceSetHash: evidenceSet.evidenceSetHash,
    };
    const disclosureDeltaAttestation = buildDisclosureDeltaAttestationV0(disclosureAuthority as never);
    const validationAuthorityHash = hash(validationAuthority);
    const disclosureAuthorityHash = hash(disclosureAuthority);
    const candidateByFactId = new Map(
      ((candidateSet as Readonly<{ payload: { candidates: readonly Readonly<Record<string, unknown>>[] } }>).payload.candidates)
        .map((candidate) => [candidate.factId, candidate]),
    );
    const revisionKey = (reference: Readonly<Record<string, unknown>>) => JSON.stringify([
      reference.authority,
      reference.artifactId,
      reference.revision,
      reference.contentHash,
    ]);
    const readerStateTransitions = (
      (deltaSet.payload.deltas as readonly Readonly<Record<string, unknown>>[]).map((delta) => {
        const candidate = candidateByFactId.get(delta.factId);
        if (candidate === undefined) throw new Error("committed legacy fixture delta lacks a disclosure candidate");
        const readerState = candidate.readerState as Readonly<Record<string, unknown>>;
        const baseState = readerState.payload as Readonly<Record<string, unknown>>;
        const baseRevision = readerState.readerStateRevision as Readonly<Record<string, unknown>>;
        const merged = new Map<string, Readonly<Record<string, unknown>>>();
        for (const reference of baseState.evidenceSpanRefs as readonly Readonly<Record<string, unknown>>[]) {
          merged.set(revisionKey(reference), reference);
        }
        for (const reference of delta.evidenceSpanRefs as readonly Readonly<Record<string, unknown>>[]) {
          merged.set(revisionKey(reference), reference);
        }
        const nextState = {
          manuscriptSnapshotRevision: baseState.manuscriptSnapshotRevision,
          factId: candidate.factId,
          state: delta.nextState,
          evidenceSpanRefs: [...merged.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([, value]) => value),
        };
        const nextHash = hash(nextState);
        return {
          factId: candidate.factId,
          baseRevision,
          baseState,
          nextRevision: {
            authority: baseRevision.authority,
            artifactId: baseRevision.artifactId,
            revision: `commit:${nextHash.slice("sha256:".length)}`,
            contentHash: nextHash,
          },
          nextState,
        };
      })
    );
    const grant = {
      ...priorGrant,
      finalAuthorityHash: hash(finalAuthority),
      finalAuthority,
      boundDraftIdentity,
    };
    const publicationGrantHash = hash(grant);
    const payload = {
      ...priorPayload,
      artifactId,
      publicationGrantHash,
      boundDraftIdentity,
      formalChainAuthorityHash: legacyFormalChainAuthorityHash,
      validationAuthorityHash,
      disclosureAuthorityHash,
      validationAttestation,
      disclosureEvidenceSet: evidenceSet,
      disclosureDeltaSet: deltaSet,
      disclosureDeltaAttestation,
      candidateFactSetHash: (candidateSet as Readonly<{ candidateFactSetHash: string }>).candidateFactSetHash,
      evidenceSetHash: evidenceSet.evidenceSetHash,
      readerStateTransitions,
    };
    const commit = { artifactCommitHash: hash(payload), payload };
    const priorHead = committed.head as Readonly<Record<string, unknown>>;
    const headBase = {
      ...priorHead,
      artifactId,
      artifactCommitHash: commit.artifactCommitHash,
    };
    delete (headBase as { headHash?: unknown }).headHash;
    const head = { ...headBase, headHash: hash(headBase) };
    const priorPending = pending.value as Readonly<Record<string, unknown>>;
    const pendingValue = {
      ...priorPending,
      artifactId,
      publicationGrantHash,
      boundDraftIdentity,
      formalChainAuthorityHash: legacyFormalChainAuthorityHash,
      intendedArtifactCommitHash: commit.artifactCommitHash,
    };
    records = records.flatMap((record) => {
      if (record.kind === "artifact-publication-grant-v3") return { ...record, key: publicationGrantHash, value: grant };
      if (record === validationRecord) return { ...record, key: validationAuthorityHash, value: validationAuthority };
      if (record === disclosureRecord) return { ...record, key: disclosureAuthorityHash, value: disclosureAuthority };
      if (record.kind === "artifact-pending-v3") return { ...record, key: artifactId, value: pendingValue };
      if (record.kind === "artifact-commit-v3") {
        return legacyArtifactState === "COMMITTED" ? [{ ...record, key: artifactId, value: commit, head }] : [];
      }
      return record;
    });
    if (legacyArtifactState === "COMMITTED") {
      migratedReceipt = Object.freeze({
        status: "COMMITTED" as const,
        artifactId,
        artifactCommitHash: commit.artifactCommitHash as string,
        draftContentHash: payload.draftContentHash as string,
        executionContextId: payload.producerExecutionContextId as string,
      });
    }
  }
  const frames: Buffer[] = [];
  const hashes: string[] = [];
  let previous = "0".repeat(64);
  records.forEach((record, index) => {
    const payload = canonicalTestJson({ sequence: index + 1, prevFrameHash: previous, record });
    const digest = rawHash(payload);
    frames.push(Buffer.from(`${Buffer.byteLength(payload, "utf8").toString(16).padStart(8, "0")} ${digest} ${payload}\n`, "utf8"));
    hashes.push(digest);
    previous = digest;
  });
  const rebuilt = Buffer.concat(frames);
  writeFileSync(journalPath, rebuilt);
  const base = {
    sequence: records.length,
    committedOffset: rebuilt.length,
    frameHash: hashes.at(-1) ?? "0".repeat(64),
    prevFrameHash: hashes.at(-2) ?? "0".repeat(64),
  };
  const checkpoint = canonicalTestJson({ ...base, checksum: rawHash(canonicalTestJson(base)) });
  const slot = Buffer.concat([Buffer.from(checkpoint, "utf8"), Buffer.alloc(512 - Buffer.byteLength(checkpoint, "utf8"), 0x20)]);
  writeFileSync(checkpointPath, Buffer.concat([slot, slot]));
  return migratedReceipt;
}

function convertCurrentFormalJournalToLegacyFixedV0(
  root: string,
  input: {
    readonly unresolvedDraft?: string;
    readonly committedReadOnly?: boolean;
    readonly artifactCommittedFormalStageAbsent?: boolean;
    readonly artifactPendingFormalStageAbsent?: boolean;
  } = {},
): void {
  const journal = readFileSync(join(root, "formal-chain.authority.journal"));
  const records = new Map<string, Map<string, unknown>>([
    ["root", new Map()], ["stage", new Map()], ["authority", new Map()], ["issue", new Map()], ["task", new Map()],
  ]);
  let cursor = 0;
  while (cursor < journal.length) {
    const length = journal.readUInt32BE(cursor);
    const frame = JSON.parse(journal.subarray(cursor + 4, cursor + 4 + length).toString("utf8")) as {
      readonly record: { readonly namespace: string; readonly key: string; readonly value: unknown };
    };
    records.get(frame.record.namespace)!.set(frame.record.key, frame.record.value);
    cursor += 4 + length;
  }
  const authorities = records.get("authority")!;
  const stages = records.get("stage")!;
  const currentResult = [...authorities.entries()].find(([, value]) =>
    value !== null && typeof value === "object" &&
    (value as { readonly schemaVersion?: unknown }).schemaVersion === "formal-reviser-result-authority-v1");
  if (currentResult === undefined) throw new Error("fixture lacks current Reviser result");
  const [currentHash, currentValue] = currentResult;
  const { resolutionAttestation: _resolutionAttestation, ...legacyBase } = currentValue as Readonly<Record<string, unknown>>;
  const draft = input.unresolvedDraft ?? legacyBase.draft;
  const legacyValue = {
    ...legacyBase,
    schemaVersion: "formal-reviser-result-authority-v0",
    draft,
    draftContentHash: sha256Utf8(String(draft)),
  };
  const legacyHash = hash(legacyValue);
  authorities.delete(currentHash);
  authorities.set(legacyHash, legacyValue);
  for (const [key, value] of stages) {
    if (
      value !== null && typeof value === "object" &&
      (value as { readonly stage?: unknown }).stage === "REVISER_RESULT"
    ) stages.set(key, { ...(value as Readonly<Record<string, unknown>>), authorityHash: legacyHash });
  }
  const legacyReceipt = input.committedReadOnly === true
    ? removeTask15FormalHeadsV1(root, legacyHash)
    : input.artifactCommittedFormalStageAbsent === true
      ? removeTask15FormalHeadsV1(root, legacyHash)
      : input.artifactPendingFormalStageAbsent === true
        ? removeTask15FormalHeadsV1(root, legacyHash, "PENDING")
    : undefined;
  if (input.committedReadOnly === true) {
    if (legacyReceipt === undefined) throw new Error("committed legacy fixture lacks a migrated artifact receipt");
    const committedStage = [...stages.entries()].find(([, value]) =>
      value !== null && typeof value === "object" &&
      (value as { readonly stage?: unknown }).stage === "COMMITTED");
    if (committedStage === undefined) throw new Error("committed legacy fixture lacks COMMITTED stage");
    const [committedSlot, committedStageValue] = committedStage;
    const currentCommittedHash = (committedStageValue as { readonly authorityHash: string }).authorityHash;
    const currentCommitted = authorities.get(currentCommittedHash) as Readonly<Record<string, unknown>> | undefined;
    if (currentCommitted === undefined) throw new Error("committed legacy fixture lacks COMMITTED authority");
    const legacyCommitted = {
      ...currentCommitted,
      resultAuthorityHash: legacyHash,
      artifactCommit: legacyReceipt,
    };
    const legacyCommittedHash = hash(legacyCommitted);
    authorities.delete(currentCommittedHash);
    authorities.set(legacyCommittedHash, legacyCommitted);
    stages.set(committedSlot, { ...committedStageValue as Readonly<Record<string, unknown>>, authorityHash: legacyCommittedHash });
  }
  if (input.artifactCommittedFormalStageAbsent === true || input.artifactPendingFormalStageAbsent === true) {
    if (input.artifactCommittedFormalStageAbsent === true && legacyReceipt === undefined) {
      throw new Error("artifact crash-gap fixture lacks its migrated legacy V3 receipt");
    }
    const committedStage = [...stages.entries()].find(([, value]) =>
      value !== null && typeof value === "object" &&
      (value as { readonly stage?: unknown }).stage === "COMMITTED");
    if (committedStage === undefined) throw new Error("artifact crash-gap fixture lacks COMMITTED stage");
    stages.delete(committedStage[0]);
    authorities.delete((committedStage[1] as { readonly authorityHash: string }).authorityHash);
  }
  const directories = { root: "formal-chain-roots", stage: "formal-chain-stages", authority: "formal-chain-authorities", issue: "formal-audit-issues", task: "formal-reviser-tasks" } as const;
  for (const [namespace, directory] of Object.entries(directories)) {
    const path = join(root, directory);
    mkdirSync(path, { recursive: true });
    for (const [key, value] of records.get(namespace)!) {
      writeFileSync(join(path, `${key.slice("sha256:".length)}.json`), canonicalTestJson(value), "utf8");
    }
  }
  for (const suffix of ["journal", "checkpoint", "head"] as const) {
    rmSync(join(root, `formal-chain.authority.${suffix}`), { force: true });
  }
  if (
    input.committedReadOnly !== true &&
    input.artifactCommittedFormalStageAbsent !== true &&
    input.artifactPendingFormalStageAbsent !== true
  ) removeTask15FormalHeadsV1(root);
}
const route = Object.freeze({
  matched: true as const,
  provider: "mock",
  model: "formal-model",
  temperature: 0,
});

function accepted(scalar: boolean) {
  const spec = {
    schemaVersion: 2 as const,
    chapterId: scalar ? "chapter-scalar" : "chapter-empty",
    chapterNumber: 1,
    planningCatalogSnapshotId: scalar ? "catalog-scalar" : "catalog-empty",
    objective: scalar ? "Establish the exact scalar" : "Write the empty-universe chapter",
    narrativeFunctions: ["SETUP" as const],
    riskFlags: [],
    beats: [],
    codexUses: [],
    focalization: { mode: "OMNISCIENT" as const, scopeIds: ["narrator"] },
    length: {
      target: 2_000,
      minAcceptable: 1_700,
      metric: "CJK_CONTENT_CHARS" as const,
      includePunctuation: false,
      countingPolicyVersion: "cjk-content-chars-v1",
    },
    expectedStateDeltas: [],
  };
  if (scalar) {
    spec.beats.push({
      beatId: "beat-scalar",
      required: true,
      dependency: { kind: "BOUND" as const, codexUseIds: ["use-scalar"] },
      intent: "Establish the exact cheat ceiling",
      orderAfter: [],
      proofCriteria: [{
        criterionId: "proof-scalar",
        claimSchemaId: "claim.m1.scalar.number",
        claimSchemaVersion: 0,
        expected: 10,
      }],
      expectedStateDeltaIds: [],
    });
    spec.codexUses.push({
      useId: "use-scalar",
      entityId: "codex:cheat:scalar",
      profile: "CONSTRAIN" as const,
      surfaceIntent: "EXPLICIT" as const,
      required: true,
    });
  }
  const planningInputSnapshot = {
    authority: "test",
    artifactId: "planning-input",
    revision: "r1",
    contentHash: hash({ planning: scalar ? 2 : 1 }),
  };
  const base = {
    artifactId: `chapter-spec:formal:${spec.chapterId}`,
    spec,
    planningInputSnapshot,
    runtimeStampedAt: "2026-08-10T00:00:00.000Z",
  };
  const artifact: ChapterSpecArtifactV2 = {
    ...base,
    revision: { authority: "test", artifactId: base.artifactId, revision: "r1", contentHash: hash(base) },
  };
  const reportPayload = {
    candidateHash: hash({ candidate: spec.chapterId }),
    memoUtf8Hash: sha256Utf8("memo"),
    memoByteLength: 4,
    planningCatalogSnapshotId: spec.planningCatalogSnapshotId,
    planningCatalogRevision: {
      authority: "test",
      artifactId: spec.planningCatalogSnapshotId,
      revision: "r1",
      contentHash: hash({ catalog: spec.planningCatalogSnapshotId }),
    },
    detectorId: "detector-v0",
    detectorVersion: "0",
    normalizationPolicyVersion: "normalization-v0",
    mentions: [],
  };
  const registry = surfaceProjectionRegistrySnapshotV0();
  const scalarRegistry = registry.entries.find((entry) =>
    entry.predicateSchemaId === "m1.scalar.number" && entry.predicateSchemaVersion === 0);
  if (scalar && scalarRegistry === undefined) throw new Error("scalar registry fixture missing");
  const support = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: registry.registryVersion,
    claimSchemas: scalarRegistry === undefined || !scalar ? [] : [{
      claimSchemaId: scalarRegistry.claimSchemaId,
      claimSchemaVersion: scalarRegistry.claimSchemaVersion,
    }],
    claimMatchers: scalarRegistry === undefined || !scalar ? [] : [{
      claimSchemaId: scalarRegistry.claimSchemaId,
      claimSchemaVersion: scalarRegistry.claimSchemaVersion,
      matcherVersion: scalarRegistry.matcherVersion,
      matcherKinds: [scalarRegistry.matcherKind],
    }],
    expectedStateDeltaSchemas: [],
  });
  const codexEntry = scalar
    ? CodexEntrySchema.parse({
        id: "codex:cheat:scalar",
        name: "天演外挂",
        version: 3,
        createdAt: "2026-08-10T00:00:00.000Z",
        updatedAt: "2026-08-10T00:00:00.000Z",
        kind: "cheat",
        data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
      })
    : undefined;
  return {
    artifact,
    unboundMentionReport: { ...reportPayload, resultHash: hash(reportPayload) },
    validationSupportRegistry: support,
    codexEntry,
  };
}

function acceptedPlanningCatalog(scalar: boolean): PlanningCatalogSnapshotV0 {
  const value = accepted(scalar);
  return {
    planningCatalogSnapshotId: value.artifact.spec.planningCatalogSnapshotId,
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    revision: value.unboundMentionReport.planningCatalogRevision,
    entities: scalar
      ? [{
          entityId: "codex:cheat:scalar",
          canonicalName: "天演外挂",
          aliases: [],
          kind: "cheat",
          supportedProfiles: ["CONSTRAIN"],
        }]
      : [],
    openingContracts: [],
  };
}

function acceptedAuthorityRecord(scalar: boolean): PipelineAcceptedChapterSpecAuthorityRecordV0 {
  const value = accepted(scalar);
  const catalog = acceptedPlanningCatalog(scalar);
  const candidateHash = value.unboundMentionReport.candidateHash;
  const memoUtf8Hash = value.unboundMentionReport.memoUtf8Hash;
  return {
    operationKey: hash({
      candidateHash,
      memoUtf8Hash,
      catalogRevision: catalog.revision,
      planningInputSnapshot: value.artifact.planningInputSnapshot,
      registryHash: value.validationSupportRegistry.registryHash,
      reportHash: value.unboundMentionReport.resultHash,
    }),
    candidateHash,
    memoUtf8Hash,
    artifact: value.artifact,
    unboundMentionReport: value.unboundMentionReport,
    validationSupportRegistry: value.validationSupportRegistry,
    planningCatalog: catalog,
  };
}

function chapterSpecRuntimeDependencies(scalar: boolean): PipelineChapterSpecRuntimeDependenciesV0 {
  const record = acceptedAuthorityRecord(scalar);
  return {
    detectorId: record.unboundMentionReport.detectorId,
    detectorVersion: record.unboundMentionReport.detectorVersion,
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    pinPlanningCatalog: () => record.planningCatalog,
    pinPlanningInputSnapshot: () => record.artifact.planningInputSnapshot,
    pinValidationSupportRegistry: () => record.validationSupportRegistry,
    detectUnboundMentions: () => [],
    prepareRevision: () => { throw new Error("formal fixture must reuse its accepted ChapterSpec"); },
    commitRevision: () => { throw new Error("formal fixture must not issue a new ChapterSpec"); },
    loadAcceptedAuthorityRecords: () => [record],
  };
}

function canaryRuntimeOptions(runtimeDependencies: PipelineChapterSpecRuntimeDependenciesV0) {
  return {
    chapterSpecCanaryPreflight: {
      pinPlanningCatalog: runtimeDependencies.pinPlanningCatalog,
      pinValidationSupportRegistry: runtimeDependencies.pinValidationSupportRegistry,
    },
    chapterSpecRuntimeDependenciesFactory: () => runtimeDependencies,
  };
}

function pipelineHarness(
  input: { readonly scalar: boolean; readonly safeIssue: boolean },
  options: {
    readonly artifactRoot?: string;
    readonly codexRoot?: string;
    readonly runtimeBackends?: Readonly<Record<never, never>>;
    readonly auditorRawDetail?: boolean;
    readonly reviserDraft?: "VALID" | "WRONG_SCALAR" | "MISSING_SCALAR";
    readonly persistentRuntimeBackends?: boolean;
    readonly formalPersistenceBoundary?: (event: Readonly<{
      readonly boundary: "BEFORE_ACCEPTED_FRAME" | "AFTER_FRAME_FSYNC" | "AFTER_CHECKPOINT_FSYNC" | "AFTER_LOCAL_HEAD_FSYNC" | "AFTER_TASK15_HEAD_CAS" | "BEFORE_TASK15_HEAD_READ" | "AFTER_FULL_JOURNAL_REPARSE";
      readonly namespace: "root" | "stage" | "authority" | "issue" | "task";
      readonly sequence: number;
      readonly acceptedTransition: boolean;
    }>) => void;
    readonly maliciousRuntimeFactory?: () => unknown;
    readonly writerContinuation?: boolean;
    readonly afterWriterProviderCall?: (attempt: number) => void;
    readonly writerProviderResponseOnNextMicrotask?: boolean;
    readonly runId?: string;
  } = {},
) {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const writerDraft = options.writerContinuation === true
    ? input.scalar
      ? `天演外挂的最高等级是10。${"字".repeat(2_500)}`
      : `${"甲".repeat(700)}${"乙".repeat(1_300)}`
    : input.scalar
      ? `天演外挂的最高等级是10。${"字".repeat(1_800)}`
      : "字".repeat(2_000);
  const revisedDraft = input.scalar
    ? `天演外挂的最高等级是10。文${"字".repeat(1_799)}`
    : "文".repeat(2_000);
  const providerRequests: string[] = [];
  provider.when((request) => request.agent === "writer", (request) => {
    providerRequests.push(request.agent);
    expect(request.messages.map((message) => message.content).join("\n"))
      .not.toContain("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    return [
      "=== CHAPTER_TITLE ===",
      "Formal",
      "=== CHAPTER_CONTENT ===",
      writerDraft,
      "=== CHAPTER_END ===",
    ].join("\n");
  });
  const continuationRequests: Array<Readonly<{ route: unknown; messages: readonly unknown[]; hasTools: boolean }>> = [];
  if (options.writerContinuation === true) {
    let writerAttempt = 0;
    provider.runtime.onAgent("writer", (request) => {
      providerRequests.push(request.agent);
      continuationRequests.push(Object.freeze({
        route: request.route,
        messages: request.messages,
        hasTools: Object.prototype.hasOwnProperty.call(request, "tools"),
      }));
      writerAttempt += 1;
      options.afterWriterProviderCall?.(writerAttempt);
      const response = writerAttempt === 1
        ? {
            content: ["=== CHAPTER_TITLE ===", "Formal", "=== CHAPTER_CONTENT ===", writerDraft.slice(0, 700)].join("\n"),
            stopReason: "length",
            sessionId: "formal-writer-continuation",
          }
        : {
            content: `${writerDraft.slice(700)}\n=== CHAPTER_END ===`,
            stopReason: "stop",
            sessionId: "formal-writer-continuation",
          };
      return options.writerProviderResponseOnNextMicrotask === true
        ? new Promise<typeof response>((resolveResponse) => queueMicrotask(() => resolveResponse(response)))
        : response;
    });
  }
  provider.when((request) => request.agent === "auditor", (request) => {
    providerRequests.push(request.agent);
    expect(request.messages.map((message) => message.content).join("\n"))
      .not.toContain("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    return JSON.stringify({
      schemaVersion: "formal-audit-provider-decision-v0",
      issues: input.safeIssue
        ? [{
            id: FORMAL_AUDIT_ISSUE_ID_V0,
            kind: "SAFE_REVISION_REQUIRED_V0",
            evidence: {
              startUtf8Byte: options.reviserDraft === "WRONG_SCALAR" || options.reviserDraft === "MISSING_SCALAR"
                ? 0
                : Buffer.byteLength("天演外挂的最高等级是10。", "utf8"),
              endUtf8Byte: options.reviserDraft === "WRONG_SCALAR" || options.reviserDraft === "MISSING_SCALAR"
                ? Buffer.byteLength(writerDraft, "utf8")
                : Buffer.byteLength("天演外挂的最高等级是10。字", "utf8"),
            },
            ...(options.auditorRawDetail === true
              ? { auditDetail: "AUDITOR_ONLY_SECRET_PERIMETER" }
              : {}),
          }]
        : [],
    });
  });
  provider.when((request) => request.agent === "reviser", (request) => {
    providerRequests.push(request.agent);
    expect(request.messages.map((message) => message.content).join("\n"))
      .not.toContain("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    const returnedDraft = options.reviserDraft === "WRONG_SCALAR"
      ? `天演外挂的最高等级是11。${"字".repeat(1_800)}`
      : options.reviserDraft === "MISSING_SCALAR"
        ? "文".repeat(2_000)
        : revisedDraft;
    return ["=== REVISED_CONTENT ===", returnedDraft, "=== REVISION_END ==="].join("\n");
  });

  const legacyComposer = vi.fn(async () => { throw new Error("legacy Composer must be unreachable"); });
  const legacyWriter = vi.fn(async () => { throw new Error("registry Writer must be unreachable for formal execution"); });
  const legacyAuditor = vi.fn(async () => { throw new Error("registry Auditor must be unreachable for formal execution"); });
  const legacyReviser = vi.fn(async () => { throw new Error("registry Reviser must be unreachable for formal execution"); });
  const registry = new AgentRegistry();
  registry.register({ name: "composer", invoke: legacyComposer });
  registry.register({ name: "writer", invoke: legacyWriter });
  registry.register({ name: "auditor", invoke: legacyAuditor });
  registry.register({ name: "reviser", invoke: legacyReviser });
  registry.register({ name: "extractor", invoke: async () => ({ candidates: [] }) });
  registry.register({
    name: "reconciler",
    invoke: async () => ({
      proposalId: "formal-e2e-proposal",
      generatedAt: "2026-08-11T00:00:00.000Z",
      generatedBy: {
        agent: "reconciler",
        agentVersion: "1.0.0",
        promptVersion: "1.0.0",
        model: "mock-model",
        provider: "mock",
      },
      chapter: 1,
      jsonDelta: {
        chapter: 1,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      },
      diffView: { line: "", table: "", yamlPatch: "" },
      rationale: "formal e2e approval fixture",
      crossVersionWarnings: [],
      decision: "pending",
    }),
  });
  const artifactRoot = options.artifactRoot ?? mkdtempSync(join(tmpdir(), "muses-formal-pipeline-e2e-"));
  const runtimeBackends = options.runtimeBackends ?? Object.freeze({});
  const draftStore = new InMemoryDraftStore();
  const generationReadinessGuard = vi.fn();
  const codexRoot = options.codexRoot ?? join(artifactRoot, `codex-read-spy-${Math.random().toString(36).slice(2)}`);
  const codexStore = CodexStore.load(codexRoot);
  if (input.scalar && codexStore.get("codex:cheat:scalar") === null) {
    codexStore.create({
      id: "codex:cheat:scalar",
      name: "天演外挂",
      kind: "cheat",
      data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
    });
  }
  const codexReadiness = vi.spyOn(codexStore, "listReadinessBlockers");
  const codexList = vi.spyOn(codexStore, "list");
  const router = new Router({
    schemaVersion: 2,
    agents: {},
    defaults: route,
    allowStyleClassMixing: false,
  });
  const routerResolve = vi.spyOn(router, "resolve");
  const routerAlternates = vi.spyOn(router, "alternates");
  const snapshotStore = new InMemorySnapshotStore();
  const runtimeDependencies = chapterSpecRuntimeDependencies(input.scalar);
  const pipeline = new Pipeline({
    bus,
    router,
    snapshotStore,
    registry,
    runtime: provider.runtime,
    bookId: "formal-e2e",
    draftStore,
    codexStore,
    generationReadinessGuard,
    writerContextLaunchMode: "FORMAL_CANARY",
    ...canaryRuntimeOptions(runtimeDependencies),
    writerContextRuntimeRootDir: artifactRoot,
    formalPersistenceBoundary: options.formalPersistenceBoundary,
    ...(options.maliciousRuntimeFactory === undefined
      ? {}
      : { writerContextRuntimeFactory: options.maliciousRuntimeFactory } as unknown as Record<never, never>),
  });
  pipeline.setActiveRunId(options.runId ?? "run-formal-e2e");
  pipeline.skipPlanning(1);
  expect(pipeline.pendingChapterSpecReceiptView()).toMatchObject({
    artifactId: accepted(input.scalar).artifact.artifactId,
    revision: accepted(input.scalar).artifact.revision,
  });
  generationReadinessGuard.mockClear();
  codexReadiness.mockClear();
  codexList.mockClear();
  routerResolve.mockClear();
  routerAlternates.mockClear();
  Object.assign(pipeline, { resumeContinuation: "LEGACY_CONTINUATION_MUST_NOT_ATTACH" });
  return {
    pipeline,
    writerDraft,
    revisedDraft,
    providerRequests,
    legacyWriter,
    legacyComposer,
    legacyAuditor,
    legacyReviser,
    draftStore,
    snapshotStore,
    artifactRoot,
    codexRoot,
    codexStore,
    generationReadinessGuard,
    codexReadiness,
    codexList,
    routerResolve,
    routerAlternates,
    runtimeBackends,
    continuationRequests,
    release: () => {
      pipeline.disposeWriterContextRuntime();
    },
    cleanup: () => rmSync(artifactRoot, { recursive: true, force: true }),
    dispose: () => {
      pipeline.disposeWriterContextRuntime();
      rmSync(artifactRoot, { recursive: true, force: true });
    },
  };
}

describe("formal Pipeline production chain", () => {
  it("continues one bounded formal Writer invocation with the same frozen route/bundle and zero tools", async () => {
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      { writerContinuation: true },
    );
    try {
      const composed = await h.pipeline.compose({});
      await expect(h.pipeline.write({ context: composed, targetWords: 2_000 })).resolves.toMatchObject({
        chapterText: h.writerDraft,
        formalDraftStatus: "AWAITING_AUDITOR",
      });
      expect(h.providerRequests).toEqual(["writer", "writer"]);
      expect(h.continuationRequests).toHaveLength(2);
      expect(h.continuationRequests[1]!.route).toEqual(h.continuationRequests[0]!.route);
      expect(h.continuationRequests.every((request) => request.hasTools === false)).toBe(true);
      const firstBundlePrompt = JSON.stringify(h.continuationRequests[0]!.messages);
      const secondBundlePrompt = JSON.stringify(h.continuationRequests[1]!.messages);
      expect(firstBundlePrompt).toContain("writer-bundle:");
      expect(secondBundlePrompt).toContain("writer-bundle:");
      expect(secondBundlePrompt).toContain("继续完成同一冻结 WRITER invocation");
      expect(h.legacyWriter).not.toHaveBeenCalled();
    } finally {
      h.dispose();
    }
  });

  it("rejects editDraft and revision-snapshot mutation while the formal draft is nonterminal", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    const manualDraft = `人工未审改稿。${"改".repeat(2_000)}`;
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect(() => h.pipeline.editDraft({ newText: manualDraft })).toThrow(/CONTEXT_HASH_MISMATCH/);
      expect(() => h.pipeline.loadRevisionSnapshot({
        chapterText: manualDraft,
        audit: {
          reportId: "formal-manual-revision-audit",
          generatedAt: "2026-08-11T00:00:00.000Z",
          chapter: 1,
          passed: true,
          issues: [],
          summary: "must not install",
          generatedBy: {
            agent: { name: "auditor", version: "1.0.0" },
            promptRef: { agent: "auditor", version: "1.0.0", language: "zh", domain: "webnovel" },
            model: "formal-test-model",
            provider: "formal-test-provider",
          },
        },
      })).toThrow(/CONTEXT_HASH_MISMATCH/);
      expect(h.snapshotStore.get(1)).toBeUndefined();
      expect(h.providerRequests).toEqual(["writer"]);
    } finally {
      h.dispose();
    }
  });

  it("rejects approve when the current draft drifts from the verified formal COMMITTED receipt", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    const manualDraft = `人工未审改稿。${"改".repeat(2_000)}`;
    try {
      const composed = await h.pipeline.compose({});
      const written = await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const extracted = await h.pipeline.extract({ chapterText: written.chapterText });
      await h.pipeline.reconcile({ candidates: extracted, chapterText: written.chapterText });
      await expect(h.pipeline.audit({ chapterText: written.chapterText })).resolves.toMatchObject({ passed: true });

      Object.assign(h.pipeline, { latestChapterText: manualDraft });
      expect(() => h.pipeline.approve()).toThrow(/CONTEXT_HASH_MISMATCH/);
      expect(h.snapshotStore.get(1)).toBeUndefined();
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
    } finally {
      h.dispose();
    }
  });

  it("re-fences the next Writer continuation after provider-response microtask drift", async () => {
    let driftEntry: (() => void) | undefined;
    const h = pipelineHarness(
      { scalar: true, safeIssue: false },
      {
        writerContinuation: true,
        afterWriterProviderCall: (attempt) => {
          if (attempt === 1) queueMicrotask(() => driftEntry?.());
        },
        writerProviderResponseOnNextMicrotask: true,
      },
    );
    try {
      const composed = await h.pipeline.compose({});
      const pinCalls = vi.spyOn(h.codexStore, "assertEntryCurrent");
      const entryPath = join(
        h.codexRoot,
        ".swarm",
        "codex",
        codexEntryFilename("codex:cheat:scalar"),
      );
      const retainedBytes = readFileSync(entryPath);
      const drifted = JSON.parse(retainedBytes.toString("utf8")) as Record<string, unknown>;
      drifted["data"] = { ...(drifted["data"] as Record<string, unknown>), maxLevel: 11 };
      driftEntry = () => writeFileSync(entryPath, JSON.stringify(drifted));

      let error: unknown;
      try {
        await h.pipeline.write({ context: composed, targetWords: 2_000 });
      } catch (cause) {
        error = cause;
      }
      expect({
        code: error !== null && typeof error === "object" && "code" in error
          ? (error as { readonly code?: unknown }).code
          : undefined,
        pinCalls: pinCalls.mock.calls.length,
        providerRequests: h.providerRequests,
        diskChanged: readFileSync(entryPath).equals(retainedBytes) === false,
      }).toEqual({
        code: "STALE_CONTEXT",
        pinCalls: 3,
        providerRequests: ["writer"],
        diskChanged: true,
      });
      expect(h.providerRequests).toEqual(["writer"]);
      expect(h.continuationRequests).toHaveLength(1);
      expect(h.pipeline.phase()).toBe("awaiting_write");
      writeFileSync(entryPath, retainedBytes);
    } finally {
      h.dispose();
    }
  });

  it("exposes no root or physical self-issuance path and never calls a caller runtime factory", async () => {
    const maliciousFactory = vi.fn(() => ({
      dependencies: Object.freeze({}),
      capturedFormalAuthority: true,
    }));
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      { maliciousRuntimeFactory: maliciousFactory },
    );
    try {
      const rootModule = await import("@muses/writing-core");
      expect(rootModule).not.toHaveProperty("WriterContextMaterializerV0");
      expect(rootModule).not.toHaveProperty("verifyRuntimeOwnedWriterContextV0");
      expect(rootModule).not.toHaveProperty("verifyRuntimeOwnedAuditorContextV0");
      expect(rootModule).not.toHaveProperty("verifyRuntimeOwnedReviserContextV0");
      expect(maliciousFactory).not.toHaveBeenCalled();

      const artifactJournal = join(h.artifactRoot, "writer-context.authority.journal");
      const before = readFileSync(artifactJournal);
      const formalSidecars = ["journal", "checkpoint", "head"].map((suffix) =>
        join(h.artifactRoot, `formal-chain.authority.${suffix}`));
      expect(formalSidecars.every((path) => !existsSync(path))).toBe(true);
      const physical = await import("../../writing-core/dist/context/materialize-writer-context-v0.js");
      expect(typeof physical.WriterContextMaterializerV0).toBe("function");
      expect(() => Reflect.construct(physical.WriterContextMaterializerV0, [Object.freeze({}), Object.freeze({}), Object.freeze({})]))
        .toThrow(/WriterContextMaterializer construction is not one active Pipeline issuance/);
      expect(readFileSync(artifactJournal)).toEqual(before);
      expect(formalSidecars.every((path) => !existsSync(path))).toBe(true);
      expect(h.providerRequests).toEqual([]);
    } finally {
      h.dispose();
    }
  });

  it("fails closed on an incomplete private fixed-file journal before any provider", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-file-parent-"));
    let h: ReturnType<typeof pipelineHarness> | undefined;
    try {
      writeFileSync(join(root, "formal-chain.authority.journal"), "orphan", "utf8");
      h = pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: root },
      );
      await expect(h.pipeline.compose({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH: formal journal fixed-file set is incomplete/);
      expect(h.providerRequests).toEqual([]);
    } finally {
      h?.release();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects symlink-backed private fixed files without changing the outside file", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-symlink-root-"));
    const outside = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-symlink-outside-"));
    let h: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const outsideFile = join(outside, "sentinel");
      writeFileSync(outsideFile, "outside-unchanged", "utf8");
      for (const name of ["journal", "checkpoint", "head"] as const) {
        symlinkSync(outsideFile, join(root, `formal-chain.authority.${name}`), "file");
      }
      h = pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: root },
      );
      await expect(h.pipeline.compose({})).rejects.toMatchObject({ code: "CONTEXT_HASH_MISMATCH" });
      expect(h.providerRequests).toEqual([]);
      expect(readFileSync(outsideFile, "utf8")).toBe("outside-unchanged");
      expect(readdirSync(outside)).toEqual(["sentinel"]);
    } finally {
      h?.release();
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it.each(["journal", "checkpoint", "head"] as const)(
    "rejects a preexisting hard-linked private %s before any provider or outside mutation",
    async (suffix) => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-hardlink-root-"));
    const outside = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-hardlink-outside-"));
    let h: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const journal = join(root, `formal-chain.authority.${suffix}`);
      const alias = join(outside, `${suffix}-alias`);
      writeFileSync(join(root, "formal-chain.authority.journal"), "", "utf8");
      writeFileSync(join(root, "formal-chain.authority.checkpoint"), "", "utf8");
      writeFileSync(join(root, "formal-chain.authority.head"), "", "utf8");
      linkSync(journal, alias);
      const before = readFileSync(alias);
      h = pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: root },
      );
      await expect(h.pipeline.compose({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH/);
      expect(h.providerRequests).toEqual([]);
      expect(readFileSync(alias)).toEqual(before);
    } finally {
      h?.release();
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
    },
  );

  it("fails closed on post-construction fixed-file symlink replacement without touching outside bytes", async () => {
    const outside = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-post-open-outside-"));
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      for (const suffix of ["journal", "checkpoint", "head"] as const) {
        const local = join(h.artifactRoot, `formal-chain.authority.${suffix}`);
        const sentinel = join(outside, suffix);
        writeFileSync(sentinel, `outside-${suffix}-unchanged`, "utf8");
        rmSync(local, { force: true });
        symlinkSync(sentinel, local, "file");
      }
      await expect(h.pipeline.compose({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH/);
      for (const suffix of ["journal", "checkpoint", "head"] as const) {
        expect(readFileSync(join(outside, suffix), "utf8")).toBe(`outside-${suffix}-unchanged`);
      }
      expect(h.providerRequests).toEqual([]);
    } finally {
      h.dispose();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("rejects a runtime-root junction before artifact or formal persistence can write outside", () => {
    const parent = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-root-link-parent-"));
    const outside = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-root-link-outside-"));
    const codexRoot = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-root-link-codex-"));
    const linkedRoot = join(parent, "runtime-root");
    try {
      writeFileSync(join(outside, "sentinel"), "outside-unchanged", "utf8");
      symlinkSync(outside, linkedRoot, platform() === "win32" ? "junction" : "dir");
      const before = readdirSync(outside);
      expect(() => pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: linkedRoot, codexRoot },
      )).toThrow(/CONTEXT_HASH_MISMATCH: formal journal runtime root/);
      expect(readdirSync(outside)).toEqual(before);
      expect(readFileSync(join(outside, "sentinel"), "utf8")).toBe("outside-unchanged");
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
      rmSync(codexRoot, { recursive: true, force: true });
    }
  });

  it("detects all-three sidecar deletion inside the active owner before Auditor invocation", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      for (const suffix of ["journal", "checkpoint", "head"] as const) {
        rmSync(join(h.artifactRoot, `formal-chain.authority.${suffix}`), { force: true });
      }
      await expect(h.pipeline.audit({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH: formal journal fixed-file identity verification failed/);
      expect(h.providerRequests).toEqual(["writer"]);
    } finally {
      h.dispose();
    }
  });

  it.each(["journal", "checkpoint", "head"] as const)(
    "rejects a post-open %s hard-link alias before the next formal mutation",
    async (suffix) => {
    const outside = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-post-open-hardlink-"));
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const journal = join(h.artifactRoot, `formal-chain.authority.${suffix}`);
      const alias = join(outside, `${suffix}-alias`);
      linkSync(journal, alias);
      const before = readFileSync(alias);
      await expect(h.pipeline.audit({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH/);
      expect(h.providerRequests).toEqual(["writer"]);
      expect(readFileSync(alias)).toEqual(before);
    } finally {
      h.dispose();
      rmSync(outside, { recursive: true, force: true });
    }
    },
  );

  it("fails closed on journal byte tamper after Writer without invoking Auditor", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const journal = join(h.artifactRoot, "formal-chain.authority.journal");
      const bytes = readFileSync(journal);
      bytes[Math.max(4, bytes.length - 8)] ^= 0x01;
      writeFileSync(journal, bytes);
      await expect(h.pipeline.audit({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH/);
      expect(h.providerRequests).toEqual(["writer"]);
    } finally {
      h.dispose();
    }
  });

  it.each(["checkpoint", "head"] as const)(
    "fails closed on %s replica tamper after Writer without invoking Auditor",
    async (replica) => {
      const h = pipelineHarness({ scalar: false, safeIssue: false });
      try {
        const composed = await h.pipeline.compose({});
        await h.pipeline.write({ context: composed, targetWords: 2_000 });
        const replicaPath = join(h.artifactRoot, `formal-chain.authority.${replica}`);
        const bytes = readFileSync(replicaPath);
        bytes.fill(0x58);
        writeFileSync(replicaPath, bytes);
        await expect(h.pipeline.audit({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH/);
        expect(h.providerRequests).toEqual(["writer"]);
      } finally {
        h.dispose();
      }
    },
  );

  it.each([
    ["ROOT", ["writer"]],
    ["AUDITOR_RESULT", ["writer", "auditor"]],
    ["REVISER_RESULT", ["writer", "auditor", "reviser"]],
    ["COMMITTED", ["writer", "auditor", "reviser"]],
  ] as const)("never treats deleted %s formal authority as ABSENT or repeats a provider", async (stage, expectedProviders) => {
    const root = mkdtempSync(join(tmpdir(), `muses-formal-pipeline-delete-${stage.toLowerCase()}-`));
    const h = pipelineHarness(
      { scalar: stage !== "ROOT", safeIssue: stage !== "ROOT" },
      {
        artifactRoot: root,
        persistentRuntimeBackends: true,
        ...(stage === "REVISER_RESULT" ? { reviserDraft: "WRONG_SCALAR" as const } : {}),
      },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      if (stage !== "ROOT") {
        expect((await h.pipeline.audit({})).passed).toBe(false);
      }
      if (stage === "REVISER_RESULT") {
        await expect(h.pipeline.revise({})).rejects.toMatchObject({ code: "CANON_CONFLICT" });
      } else if (stage === "COMMITTED") {
        await expect(h.pipeline.revise({})).resolves.toMatchObject({
          formalArtifactCommit: { status: "COMMITTED" },
        });
      }
      expect(h.providerRequests).toEqual(expectedProviders);
      h.release();
      for (const suffix of ["journal", "checkpoint", "head"] as const) {
        rmSync(join(root, `formal-chain.authority.${suffix}`), { force: true });
      }

      reopened = pipelineHarness(
        { scalar: stage !== "ROOT", safeIssue: stage !== "ROOT" },
        {
          artifactRoot: root,
          codexRoot: h.codexRoot,
          runtimeBackends: h.runtimeBackends,
        },
      );
      await expect(reopened.pipeline.compose({})).rejects.toThrow(
        /formal journal files rolled back behind the Task15 monotonic head/,
      );
      expect(reopened.providerRequests).toEqual([]);
    } finally {
      reopened?.release();
      h.release();
      h.cleanup();
    }
  });

  it("fresh-checks the Task15 head when all formal sidecars disappear after reopen construction", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-delete-after-reopen-construction-"));
    const first = pipelineHarness(
      { scalar: false, safeIssue: false },
      { artifactRoot: root, persistentRuntimeBackends: true },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect(first.providerRequests).toEqual(["writer"]);
      first.release();

      reopened = pipelineHarness(
        { scalar: false, safeIssue: false },
        {
          artifactRoot: root,
          codexRoot: first.codexRoot,
          runtimeBackends: first.runtimeBackends,
        },
      );
      for (const suffix of ["journal", "checkpoint", "head"] as const) {
        rmSync(join(root, `formal-chain.authority.${suffix}`), { force: true });
      }

      await expect(reopened.pipeline.compose({})).rejects.toThrow(
        /formal journal files rolled back behind the Task15 monotonic head/,
      );
      expect(reopened.providerRequests).toEqual([]);
    } finally {
      reopened?.release();
      first.release();
      first.cleanup();
    }
  });

  it("rejects a coherent local journal rollback behind the Task15 monotonic head", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-rollback-"));
    const h = pipelineHarness(
      { scalar: true, safeIssue: true },
      { artifactRoot: root, persistentRuntimeBackends: true },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const snapshots = new Map(
        (["journal", "checkpoint", "head"] as const).map((suffix) => [
          suffix,
          readFileSync(join(root, `formal-chain.authority.${suffix}`)),
        ]),
      );
      expect((await h.pipeline.audit({})).passed).toBe(false);
      h.release();
      for (const [suffix, bytes] of snapshots) {
        writeFileSync(join(root, `formal-chain.authority.${suffix}`), bytes);
      }

      reopened = pipelineHarness(
        { scalar: true, safeIssue: true },
        {
          artifactRoot: root,
          codexRoot: h.codexRoot,
          runtimeBackends: h.runtimeBackends,
        },
      );
      await expect(reopened.pipeline.compose({})).rejects.toThrow(
        /formal journal checkpoint\/head rollback or divergence detected/,
      );
      expect(reopened.providerRequests).toEqual([]);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
    } finally {
      reopened?.release();
      h.release();
      h.cleanup();
    }
  });

  it("rejects rollback after the canonical Auditor issue CAS is externally anchored before its stage", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-auditor-result-rollback-"));
    let armed = false;
    let boundaryFired = false;
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      {
        artifactRoot: root,
        persistentRuntimeBackends: true,
        formalPersistenceBoundary: (event) => {
          if (armed && event.boundary === "AFTER_TASK15_HEAD_CAS" && event.namespace === "issue") {
            boundaryFired = true;
            throw new Error("SIMULATED_AUDITOR_RESULT_AFTER_EXTERNAL_ANCHOR");
          }
        },
      },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const snapshots = new Map(
        (["journal", "checkpoint", "head"] as const).map((suffix) => [
          suffix,
          readFileSync(join(root, `formal-chain.authority.${suffix}`)),
        ]),
      );
      armed = true;
      await expect(h.pipeline.audit({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH: formal journal CAS failed/);
      expect(boundaryFired).toBe(true);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
      h.release();
      for (const [suffix, bytes] of snapshots) writeFileSync(join(root, `formal-chain.authority.${suffix}`), bytes);

      reopened = pipelineHarness(
        { scalar: false, safeIssue: true },
        { artifactRoot: root, codexRoot: h.codexRoot, runtimeBackends: h.runtimeBackends },
      );
      await expect(reopened.pipeline.compose({})).rejects.toThrow(
        /formal journal checkpoint\/head rollback or divergence detected/,
      );
      expect(reopened.providerRequests).toEqual([]);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
    } finally {
      reopened?.release();
      h.release();
      h.cleanup();
    }
  });

  it("rejects rollback after the canonical Reviser result CAS is externally anchored before its stage", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-reviser-result-rollback-"));
    let armed = false;
    let boundaryFired = false;
    const h = pipelineHarness(
      { scalar: true, safeIssue: true },
      {
        artifactRoot: root,
        persistentRuntimeBackends: true,
        formalPersistenceBoundary: (event) => {
          if (
            armed && event.boundary === "AFTER_TASK15_HEAD_CAS" &&
            event.namespace === "authority" && event.acceptedTransition
          ) {
            boundaryFired = true;
            throw new Error("SIMULATED_REVISER_RESULT_AFTER_EXTERNAL_ANCHOR");
          }
        },
      },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await h.pipeline.audit({})).passed).toBe(false);
      const snapshots = new Map(
        (["journal", "checkpoint", "head"] as const).map((suffix) => [
          suffix,
          readFileSync(join(root, `formal-chain.authority.${suffix}`)),
        ]),
      );
      armed = true;
      await expect(h.pipeline.revise({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH: formal journal CAS failed/);
      expect(boundaryFired).toBe(true);
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      h.release();
      for (const [suffix, bytes] of snapshots) writeFileSync(join(root, `formal-chain.authority.${suffix}`), bytes);

      reopened = pipelineHarness(
        { scalar: true, safeIssue: true },
        {
          artifactRoot: root,
          codexRoot: h.codexRoot,
          runtimeBackends: h.runtimeBackends,
          reviserDraft: "WRONG_SCALAR",
        },
      );
      await expect(reopened.pipeline.compose({})).rejects.toThrow(
        /formal journal checkpoint\/head rollback or divergence detected/,
      );
      expect(reopened.providerRequests).toEqual([]);
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
    } finally {
      reopened?.release();
      h.release();
      h.cleanup();
    }
  });

  it("migrates a derivable pending legacy Reviser v0 result to v1 proof without repeating its provider", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-legacy-v0-pending-"));
    let armed = false;
    let resultStagePersisted = false;
    const first = pipelineHarness(
      { scalar: true, safeIssue: true },
      {
        artifactRoot: root,
        formalPersistenceBoundary: (event) => {
          if (armed && event.boundary === "AFTER_TASK15_HEAD_CAS" && event.namespace === "stage") {
            resultStagePersisted = true;
            throw new Error("SIMULATED_LEGACY_REVISER_RESULT_STAGE");
          }
        },
      },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    let journalOnly: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await first.pipeline.audit({})).passed).toBe(false);
      armed = true;
      await expect(first.pipeline.revise({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH: formal journal CAS failed/);
      expect(resultStagePersisted).toBe(true);
      expect(first.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      first.release();
      convertCurrentFormalJournalToLegacyFixedV0(root);

      reopened = pipelineHarness(
        { scalar: true, safeIssue: true },
        { artifactRoot: root, codexRoot: first.codexRoot },
      );
      const recovered = await reopened.pipeline.compose({});
      expect(recovered).toMatchObject({ formalRecoveryStatus: "AWAITING_REVISER" });
      await expect(reopened.pipeline.write({ context: recovered, targetWords: 2_000 })).resolves.toMatchObject({
        formalDraftStatus: "AWAITING_REVISER",
      });
      await expect(reopened.pipeline.audit({})).resolves.toMatchObject({ passed: false });
      await expect(reopened.pipeline.revise({})).resolves.toMatchObject({
        formalArtifactCommit: { status: "COMMITTED" },
      });
      expect(reopened.providerRequests).toEqual([]);
      expect(existsSync(join(root, "formal-chain.authority.journal"))).toBe(true);
      reopened.release();
      for (const directory of ["formal-chain-roots", "formal-chain-stages", "formal-chain-authorities", "formal-audit-issues", "formal-reviser-tasks"] as const) {
        rmSync(join(root, directory), { recursive: true, force: true });
      }
      journalOnly = pipelineHarness(
        { scalar: true, safeIssue: true },
        { artifactRoot: root, codexRoot: first.codexRoot },
      );
      await expect(journalOnly.pipeline.compose({})).resolves.toMatchObject({
        formalRecoveryStatus: "COMMITTED",
      });
      expect(journalOnly.providerRequests).toEqual([]);
    } finally {
      journalOnly?.release();
      reopened?.release();
      first.release();
      first.cleanup();
    }
  });

  it("recovers the legacy V3 artifact-COMMITTED/formal-stage crash gap as read-only terminal state", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-legacy-v0-artifact-crash-gap-"));
    const first = pipelineHarness(
      { scalar: true, safeIssue: true },
      { artifactRoot: root },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await first.pipeline.audit({})).passed).toBe(false);
      const committed = await first.pipeline.revise({});
      expect(committed).toMatchObject({ formalArtifactCommit: { status: "COMMITTED" } });
      first.release();

      convertCurrentFormalJournalToLegacyFixedV0(root, { artifactCommittedFormalStageAbsent: true });
      const artifactJournal = join(root, "writer-context.authority.journal");
      const retainedArtifactBytes = readFileSync(artifactJournal);
      const formalSidecars = ["journal", "checkpoint", "head"].map((suffix) =>
        join(root, `formal-chain.authority.${suffix}`));
      expect(formalSidecars.every((path) => !existsSync(path))).toBe(true);

      reopened = pipelineHarness(
        { scalar: true, safeIssue: true },
        { artifactRoot: root, codexRoot: first.codexRoot },
      );
      const recovered = await reopened.pipeline.compose({});
      expect(recovered).toMatchObject({ formalRecoveryStatus: "COMMITTED" });
      await expect(reopened.pipeline.write({ context: recovered, targetWords: 2_000 })).resolves.toMatchObject({
        formalDraftStatus: "COMMITTED",
        formalRecoveryStatus: "COMMITTED",
        formalArtifactCommit: { status: "COMMITTED" },
      });
      expect(reopened.providerRequests).toEqual([]);
      expect(formalSidecars.every((path) => !existsSync(path))).toBe(true);
      expect(readFileSync(artifactJournal)).toEqual(retainedArtifactBytes);
    } finally {
      reopened?.release();
      first.release();
      first.cleanup();
    }
  });

  it("migrates an exact legacy Reviser v0 result with a durably PENDING V3 artifact without repeating providers", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-legacy-v0-artifact-pending-"));
    const first = pipelineHarness(
      { scalar: true, safeIssue: true },
      { artifactRoot: root },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await first.pipeline.audit({})).passed).toBe(false);
      await expect(first.pipeline.revise({})).resolves.toMatchObject({
        formalArtifactCommit: { status: "COMMITTED" },
      });
      first.release();

      convertCurrentFormalJournalToLegacyFixedV0(root, { artifactPendingFormalStageAbsent: true });
      reopened = pipelineHarness(
        { scalar: true, safeIssue: true },
        { artifactRoot: root, codexRoot: first.codexRoot },
      );
      const recovered = await reopened.pipeline.compose({});
      expect(recovered).toMatchObject({ formalRecoveryStatus: "AWAITING_REVISER" });
      await expect(reopened.pipeline.write({ context: recovered, targetWords: 2_000 })).resolves.toMatchObject({
        formalDraftStatus: "AWAITING_REVISER",
      });
      expect(reopened.providerRequests).toEqual([]);
      expect(first.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      expect(readFileSync(join(root, "formal-chain.authority.journal"), "utf8"))
        .toContain("formal-reviser-result-authority-v1");
      expect(readFileSync(join(root, "writer-context.authority.journal"), "utf8"))
        .not.toContain('"kind":"artifact-commit-v3"');
    } finally {
      reopened?.release();
      first.release();
      first.cleanup();
    }
  });

  it("blocks a nonderivable pending legacy Reviser v0 result without provider or publication", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-legacy-v0-unresolved-"));
    let armed = false;
    const first = pipelineHarness(
      { scalar: true, safeIssue: true },
      {
        artifactRoot: root,
        formalPersistenceBoundary: (event) => {
          if (armed && event.boundary === "AFTER_TASK15_HEAD_CAS" && event.namespace === "stage") {
            throw new Error("SIMULATED_LEGACY_UNRESOLVED_RESULT_STAGE");
          }
        },
      },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await first.pipeline.audit({})).passed).toBe(false);
      armed = true;
      await expect(first.pipeline.revise({})).rejects.toThrow(/CONTEXT_HASH_MISMATCH: formal journal CAS failed/);
      first.release();
      convertCurrentFormalJournalToLegacyFixedV0(root, { unresolvedDraft: first.writerDraft });

      reopened = pipelineHarness(
        { scalar: true, safeIssue: true },
        { artifactRoot: root, codexRoot: first.codexRoot },
      );
      await expect(reopened.pipeline.compose({})).rejects.toThrow(
        /INCOMPLETE_CONTEXT_CONTRACT: legacy formal Reviser result v0 cannot prove the code-owned resolution rule/,
      );
      expect(reopened.providerRequests).toEqual([]);
      expect(first.providerRequests).toEqual(["writer", "auditor", "reviser"]);
    } finally {
      reopened?.release();
      first.release();
      first.cleanup();
    }
  });

  it("reopens an exact legacy committed Reviser v0 graph read-only without sidecars or republish", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-legacy-v0-committed-"));
    const first = pipelineHarness(
      { scalar: true, safeIssue: true },
      { artifactRoot: root },
    );
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    let reopenedAgain: ReturnType<typeof pipelineHarness> | undefined;
    let unrelated: ReturnType<typeof pipelineHarness> | undefined;
    let corrupted: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await first.pipeline.audit({})).passed).toBe(false);
      await expect(first.pipeline.revise({})).resolves.toMatchObject({
        formalArtifactCommit: { status: "COMMITTED" },
      });
      first.release();
      convertCurrentFormalJournalToLegacyFixedV0(root, { committedReadOnly: true });
      const artifactJournal = join(root, "writer-context.authority.journal");
      const retainedArtifactBytes = readFileSync(artifactJournal);
      const formalSidecars = ["journal", "checkpoint", "head"].map((suffix) =>
        join(root, `formal-chain.authority.${suffix}`));
      expect(formalSidecars.every((path) => !existsSync(path))).toBe(true);

      reopened = pipelineHarness(
        { scalar: true, safeIssue: true },
        { artifactRoot: root, codexRoot: first.codexRoot },
      );
      await expect(reopened.pipeline.compose({})).resolves.toMatchObject({
        formalRecoveryStatus: "COMMITTED",
      });
      expect(reopened.providerRequests).toEqual([]);
      expect(formalSidecars.every((path) => !existsSync(path))).toBe(true);
      expect(readFileSync(artifactJournal)).toEqual(retainedArtifactBytes);
      reopened.release();

      unrelated = pipelineHarness(
        { scalar: true, safeIssue: false },
        { artifactRoot: root, codexRoot: first.codexRoot, runId: "run-formal-unrelated" },
      );
      const unrelatedComposed = await unrelated.pipeline.compose({});
      await expect(unrelated.pipeline.write({ context: unrelatedComposed, targetWords: 2_000 })).resolves.toMatchObject({
        formalDraftStatus: "AWAITING_AUDITOR",
      });
      expect(unrelated.providerRequests).toEqual(["writer"]);
      unrelated.release();
      const retainedArtifactBytesWithUnrelatedRoot = readFileSync(artifactJournal);
      const retainedFormalSidecars = new Map(formalSidecars.map((path) => [path, readFileSync(path)]));

      reopenedAgain = pipelineHarness(
        { scalar: true, safeIssue: true },
        { artifactRoot: root, codexRoot: first.codexRoot },
      );
      await expect(reopenedAgain.pipeline.compose({})).resolves.toMatchObject({
        formalRecoveryStatus: "COMMITTED",
      });
      expect(reopenedAgain.providerRequests).toEqual([]);
      expect(readFileSync(artifactJournal)).toEqual(retainedArtifactBytesWithUnrelatedRoot);
      for (const [path, bytes] of retainedFormalSidecars) expect(readFileSync(path)).toEqual(bytes);
      reopenedAgain.release();

      const auditorIntentPath = readdirSync(join(root, "formal-chain-stages"))
        .map((name) => join(root, "formal-chain-stages", name))
        .find((path) => (JSON.parse(readFileSync(path, "utf8")) as { readonly stage?: unknown }).stage === "AUDITOR_INTENT");
      if (auditorIntentPath === undefined) throw new Error("legacy committed fixture lacks AUDITOR_INTENT stage");
      rmSync(auditorIntentPath);
      corrupted = pipelineHarness(
        { scalar: true, safeIssue: true },
        { artifactRoot: root, codexRoot: first.codexRoot },
      );
      await expect(corrupted.pipeline.compose({})).rejects.toThrow(
        /legacy committed Reviser v0 graph lacks one exact required stage/,
      );
      expect(corrupted.providerRequests).toEqual([]);
      expect(readFileSync(artifactJournal)).toEqual(retainedArtifactBytesWithUnrelatedRoot);
      for (const [path, bytes] of retainedFormalSidecars) expect(readFileSync(path)).toEqual(bytes);
    } finally {
      corrupted?.release();
      unrelated?.release();
      reopenedAgain?.release();
      reopened?.release();
      first.release();
      first.cleanup();
    }
  });

  it.each([
    "BEFORE_ACCEPTED_FRAME",
    "AFTER_FRAME_FSYNC",
    "AFTER_CHECKPOINT_FSYNC",
    "AFTER_LOCAL_HEAD_FSYNC",
    "AFTER_TASK15_HEAD_CAS",
  ] as const)("recovers one exact AUDITOR_INTENT transition across %s crash without repeating Writer", async (boundary) => {
    const root = mkdtempSync(join(tmpdir(), `muses-formal-pipeline-crash-${boundary.toLowerCase()}-`));
    let matchingStageCount = 0;
    const first = pipelineHarness(
      { scalar: false, safeIssue: false },
      {
        artifactRoot: root,
        persistentRuntimeBackends: true,
        formalPersistenceBoundary: (event) => {
          if (event.namespace !== "stage" || event.boundary !== boundary) return;
          matchingStageCount += 1;
          if (matchingStageCount === 1) throw new Error(`SIMULATED_DURABILITY_CRASH:${boundary}`);
        },
      },
    );
    let restarted: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await expect(first.pipeline.write({ context: composed, targetWords: 2_000 }))
        .rejects.toThrow(/CONTEXT_HASH_MISMATCH: formal journal CAS failed/);
      expect(matchingStageCount).toBe(1);
      expect(first.providerRequests).toEqual(["writer"]);
      first.release();

      restarted = pipelineHarness(
        { scalar: false, safeIssue: false },
        {
          artifactRoot: root,
          codexRoot: first.codexRoot,
          runtimeBackends: first.runtimeBackends,
        },
      );
      const recoveredCompose = await restarted.pipeline.compose({});
      expect(recoveredCompose).toMatchObject({ formalRecoveryStatus: "AWAITING_AUDITOR" });
      await expect(restarted.pipeline.write({ context: recoveredCompose, targetWords: 2_000 })).resolves.toMatchObject({
        chapterText: first.writerDraft,
        formalRecoveryStatus: "AWAITING_AUDITOR",
      });
      expect(restarted.providerRequests).toEqual([]);
      expect(restarted.pipeline.phase()).toBe("awaiting_review");
    } finally {
      restarted?.dispose();
      if (restarted === undefined) first.cleanup();
    }
  }, 60_000);

  it("denies a second same-root Pipeline without changing durable authority bytes", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const journalPath = join(h.artifactRoot, "writer-context.authority.journal");
      const checkpointPath = join(h.artifactRoot, "writer-context.authority.checkpoint");
      const journalBefore = readFileSync(journalPath);
      const checkpointBefore = readFileSync(checkpointPath);
      expect(() => pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: h.artifactRoot, runtimeBackends: h.runtimeBackends },
      )).toThrow(/formal chain runtime root is already owned by another Pipeline/);
      expect(readFileSync(journalPath)).toEqual(journalBefore);
      expect(readFileSync(checkpointPath)).toEqual(checkpointBefore);
      expect(h.providerRequests).toEqual(["writer"]);
    } finally {
      h.dispose();
    }
  });

  it("reuses the exact AUDITOR_INTENT on same-process double write and never invokes Writer twice", async () => {
    let fullReparseCount = 0;
    let task15HeadReadCount = 0;
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      {
        formalPersistenceBoundary: (event) => {
          if (event.boundary === "AFTER_FULL_JOURNAL_REPARSE") fullReparseCount += 1;
          if (event.boundary === "BEFORE_TASK15_HEAD_READ") task15HeadReadCount += 1;
        },
      },
    );
    try {
      const composed = await h.pipeline.compose({});
      const first = await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const journalBefore = readFileSync(join(h.artifactRoot, "formal-chain.authority.journal"));
      const reparsesAfterFirstWrite = fullReparseCount;
      const headReadsAfterFirstWrite = task15HeadReadCount;

      const exactRetry = await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const headReadsAfterExactRetry = task15HeadReadCount;
      const conflictingCallerRetry = await h.pipeline.write({
        context: { forged: "DIFFERENT_CALLER_DRAFT_AND_CONTEXT" },
        chapterText: "DIFFERENT_CALLER_DRAFT",
        targetWords: 1,
      });

      expect(first).toMatchObject({ chapterText: h.writerDraft, formalDraftStatus: "AWAITING_AUDITOR" });
      expect(exactRetry).toMatchObject({ chapterText: h.writerDraft, formalRecoveryStatus: "AWAITING_AUDITOR" });
      expect(conflictingCallerRetry).toMatchObject({ chapterText: h.writerDraft, formalRecoveryStatus: "AWAITING_AUDITOR" });
      expect(h.providerRequests).toEqual(["writer"]);
      expect(readFileSync(join(h.artifactRoot, "formal-chain.authority.journal"))).toEqual(journalBefore);
      expect(fullReparseCount).toBe(reparsesAfterFirstWrite);
      expect(headReadsAfterExactRetry - headReadsAfterFirstWrite).toBe(1);
      expect(task15HeadReadCount - headReadsAfterExactRetry).toBe(1);
    } finally {
      h.dispose();
    }
  });

  it("revokes an old Pipeline before provider use and lets a fresh owner recover the exact intent", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-owner-revoke-"));
    const first = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root });
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      const journalPath = join(root, "writer-context.authority.journal");
      const checkpointPath = join(root, "writer-context.authority.checkpoint");
      const journalBeforeRelease = readFileSync(journalPath);
      const checkpointBeforeRelease = readFileSync(checkpointPath);
      first.release();
      await expect(first.pipeline.audit({})).rejects.toMatchObject({ code: "CONTEXT_HASH_MISMATCH" });
      expect(first.providerRequests).toEqual(["writer"]);
      expect(readFileSync(journalPath)).toEqual(journalBeforeRelease);
      expect(readFileSync(checkpointPath)).toEqual(checkpointBeforeRelease);
      reopened = pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: root, runtimeBackends: first.runtimeBackends },
      );
      const recovered = await reopened.pipeline.compose({});
      expect(recovered).toMatchObject({ formalRecoveryStatus: "AWAITING_AUDITOR" });
      await reopened.pipeline.write({ context: recovered, targetWords: 2_000 });
      expect((await reopened.pipeline.audit({})).passed).toBe(true);
      expect(reopened.providerRequests).toEqual(["auditor"]);
    } finally {
      reopened?.dispose();
      if (reopened === undefined) first.cleanup();
    }
  });

  it("commits the Writer after an empty decision without entering Reviser or legacy/tool paths", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({ runId: "caller-ignored" });
      const written = await h.pipeline.write({
        context: composed,
        memo: "caller legacy memo",
        targetWords: 2_000,
      });
      expect(written).toMatchObject({ chapterText: h.writerDraft, formalDraftStatus: "AWAITING_AUDITOR" });
      expect(h.pipeline.phase()).toBe("awaiting_review");
      const report = await h.pipeline.audit({
        chapterText: "CALLER_RAW_DRAFT_MUST_BE_IGNORED",
        currentTruth: { injected: true },
        tools: ["caller-tool"],
      });
      expect(report.passed).toBe(true);
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
      await expect(h.pipeline.revise({ chapterText: "caller-reviser-raw" })).rejects.toThrow(/no exact issue\/task intent/);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
      expect(h.legacyWriter).not.toHaveBeenCalled();
      expect(h.legacyComposer).not.toHaveBeenCalled();
      expect(h.legacyAuditor).not.toHaveBeenCalled();
      expect(h.legacyReviser).not.toHaveBeenCalled();
      expect(h.draftStore.listAttempts(1)).toEqual([]);
      expect(h.generationReadinessGuard).not.toHaveBeenCalled();
      expect(h.codexReadiness).not.toHaveBeenCalled();
      expect(h.codexList).not.toHaveBeenCalled();
      expect(h.routerResolve).not.toHaveBeenCalled();
      expect(h.routerAlternates).not.toHaveBeenCalled();
      expect(readFileSync(join(h.artifactRoot, "writer-context.authority.journal"), "utf8")
        .match(/\"kind\":\"formal-journal-head-v1\"/g)).toHaveLength(5);
      expect((h.pipeline as unknown as { resumeContinuation?: string }).resumeContinuation)
        .toBe("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    } finally {
      h.dispose();
    }
  });

  it("commits only the valid scalar Reviser child and ignores caller audit/revise raw truth", async () => {
    const h = pipelineHarness({ scalar: true, safeIssue: true });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const report = await h.pipeline.audit({
        chapterText: "FORGED_AUDIT_DRAFT",
        currentTruth: { maxLevel: 999 },
        suggestion: "COPY_AUDIT_ONLY_SECRET_PERIMETER",
      });
      expect(report.passed).toBe(false);
      expect(report.issues).toHaveLength(1);
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
      const revised = await h.pipeline.revise({
        mode: "instruct",
        instruction: "CALLER_RAW_REVISER_INSTRUCTION_MUST_BE_IGNORED",
        chapterText: "FORGED_PARENT",
        issues: [{ id: "forged" }],
      });
      expect(revised).toMatchObject({
        revisedText: h.revisedDraft,
        formalArtifactCommit: {
          status: "COMMITTED",
          draftContentHash: sha256Utf8(h.revisedDraft),
        },
      });
      expect(h.pipeline.phase()).toBe("awaiting_review");
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      expect(h.legacyWriter).not.toHaveBeenCalled();
      expect(h.legacyComposer).not.toHaveBeenCalled();
      expect(h.legacyAuditor).not.toHaveBeenCalled();
      expect(h.legacyReviser).not.toHaveBeenCalled();
      expect(h.draftStore.listAttempts(1)).toEqual([]);
      expect(h.generationReadinessGuard).not.toHaveBeenCalled();
      expect(h.codexReadiness).not.toHaveBeenCalled();
      expect(h.codexList).not.toHaveBeenCalled();
      expect(h.routerResolve).not.toHaveBeenCalled();
      expect(h.routerAlternates).not.toHaveBeenCalled();
      expect(readFileSync(join(h.artifactRoot, "writer-context.authority.journal"), "utf8")
        .match(/\"kind\":\"formal-journal-head-v1\"/g)).toHaveLength(8);
      expect((h.pipeline as unknown as { resumeContinuation?: string }).resumeContinuation)
        .toBe("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    } finally {
      h.dispose();
    }
  });

  it("bypasses alternate-registry formal handlers before every provider", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      await h.pipeline.audit({});
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
      expect(h.legacyWriter).not.toHaveBeenCalled();
      expect(h.legacyAuditor).not.toHaveBeenCalled();
      expect(h.legacyReviser).not.toHaveBeenCalled();
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
    } finally {
      h.dispose();
    }
  });

  it("rejects AUDITOR-only raw detail at the projection perimeter without Reviser or commit", async () => {
    const h = pipelineHarness(
      { scalar: true, safeIssue: true },
      { auditorRawDetail: true },
    );
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      await expect(h.pipeline.audit({ suggestion: "caller raw ignored" }))
        .rejects.toMatchObject({ code: "PROJECTION_PERIMETER_VIOLATION" });
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
      expect(h.pipeline.phase()).toBe("awaiting_review");
      expect(h.draftStore.listAttempts(1)).toEqual([]);
      expect(readFileSync(join(h.artifactRoot, "writer-context.authority.journal"), "utf8"))
        .not.toContain("artifact-commit-v3");
    } finally {
      h.dispose();
    }
  });

  it("fences stale Auditor context before provider and permits an exact legal retry", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      h.pipeline.setRouteOverrideForRun({ provider: "mock", model: "stale-auditor-route", temperature: 0 });
      await expect(h.pipeline.audit({})).rejects.toThrow(/STALE_CONTEXT/);
      expect(h.providerRequests).toEqual(["writer"]);
      expect(h.pipeline.phase()).toBe("awaiting_review");
      h.pipeline.setRouteOverrideForRun(undefined);
      expect((await h.pipeline.audit({})).passed).toBe(true);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
    } finally {
      h.dispose();
    }
  });

  it("fresh-reads the exact Codex pin before Writer provider and retries after disk truth is restored", async () => {
    const h = pipelineHarness({ scalar: true, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({});
      const pinCalls = vi.spyOn(h.codexStore, "assertEntryCurrent");
      const entryPath = join(
        h.codexRoot,
        ".swarm",
        "codex",
        codexEntryFilename("codex:cheat:scalar"),
      );
      const retainedBytes = readFileSync(entryPath);
      const drifted = JSON.parse(retainedBytes.toString("utf8")) as Record<string, unknown>;
      drifted.data = {
        ...(drifted.data as Record<string, unknown>),
        maxLevel: 11,
      };
      writeFileSync(entryPath, JSON.stringify(drifted));

      await expect(h.pipeline.write({ context: composed, targetWords: 2_000 }))
        .rejects.toMatchObject({ code: "STALE_CONTEXT" });
      expect(pinCalls).toHaveBeenCalledTimes(1);
      expect(h.providerRequests).toEqual([]);

      writeFileSync(entryPath, retainedBytes);
      await expect(h.pipeline.write({ context: composed, targetWords: 2_000 })).resolves.toMatchObject({
        chapterText: h.writerDraft,
        formalDraftStatus: "AWAITING_AUDITOR",
      });
      expect(pinCalls).toHaveBeenCalledTimes(3);
      expect(h.providerRequests).toEqual(["writer"]);
    } finally {
      h.dispose();
    }
  });

  it.each([
    ["WRITER", []],
    ["AUDITOR", ["writer"]],
    ["REVISER", ["writer", "auditor"]],
  ] as const)("catches a queued Codex disk drift at the final synchronous %s provider fence", async (stage, expectedProviders) => {
    const h = pipelineHarness({ scalar: true, safeIssue: stage === "REVISER" });
    try {
      const composed = await h.pipeline.compose({});
      if (stage !== "WRITER") await h.pipeline.write({ context: composed, targetWords: 2_000 });
      if (stage === "REVISER") expect((await h.pipeline.audit({})).passed).toBe(false);
      const entryPath = join(
        h.codexRoot,
        ".swarm",
        "codex",
        codexEntryFilename("codex:cheat:scalar"),
      );
      const retainedBytes = readFileSync(entryPath);
      const drifted = JSON.parse(retainedBytes.toString("utf8")) as Record<string, unknown>;
      drifted["data"] = { ...(drifted["data"] as Record<string, unknown>), maxLevel: 11 };
      queueMicrotask(() => writeFileSync(entryPath, JSON.stringify(drifted)));

      const attempt = stage === "WRITER"
        ? h.pipeline.write({ context: composed, targetWords: 2_000 })
        : stage === "AUDITOR"
          ? h.pipeline.audit({})
          : h.pipeline.revise({});
      await expect(attempt).rejects.toMatchObject({ code: "STALE_CONTEXT" });
      expect(h.providerRequests).toEqual(expectedProviders);
    } finally {
      h.dispose();
    }
  });

  it("fences stale Reviser context before provider, stays at decisions, and retries exactly", async () => {
    const h = pipelineHarness({ scalar: true, safeIssue: true });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await h.pipeline.audit({})).passed).toBe(false);
      h.pipeline.setRouteOverrideForRun({ provider: "mock", model: "stale-reviser-route", temperature: 0 });
      await expect(h.pipeline.revise({})).rejects.toThrow(/STALE_CONTEXT/);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
      h.pipeline.setRouteOverrideForRun(undefined);
      await expect(h.pipeline.revise({})).resolves.toMatchObject({
        revisedText: h.revisedDraft,
        formalArtifactCommit: { status: "COMMITTED" },
      });
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
    } finally {
      h.dispose();
    }
  });

  it.each([
    ["WRONG_SCALAR", "CANON_CONFLICT"],
    ["MISSING_SCALAR", "BEAT_MISSING"],
  ] as const)("blocks a %s Reviser draft, retains decisions, and never repeats its durable provider result", async (reviserDraft, code) => {
    const h = pipelineHarness(
      { scalar: true, safeIssue: true },
      { reviserDraft },
    );
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await h.pipeline.audit({})).passed).toBe(false);
      await expect(h.pipeline.revise({})).rejects.toMatchObject({ code });
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      await expect(h.pipeline.revise({})).rejects.toMatchObject({ code });
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      expect(readFileSync(join(h.artifactRoot, "writer-context.authority.journal"), "utf8"))
        .not.toContain("artifact-commit-v3");
    } finally {
      h.dispose();
    }
  });

  it("restarts from the durable Auditor intent without recompiling or repeating Writer", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-restart-auditor-"));
    const first = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root });
    let restarted: ReturnType<typeof pipelineHarness> | undefined;
    let committed: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect(first.providerRequests).toEqual(["writer"]);
      first.release();

      restarted = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root, runtimeBackends: first.runtimeBackends });
      const recoveredCompose = await restarted.pipeline.compose({});
      expect(recoveredCompose).toMatchObject({ formalRecoveryStatus: "AWAITING_AUDITOR" });
      await restarted.pipeline.write({ context: recoveredCompose, targetWords: 2_000 });
      expect(restarted.providerRequests).toEqual([]);
      const report = await restarted.pipeline.audit({ chapterText: "ignored restart raw" });
      expect(report.passed).toBe(true);
      expect(restarted.providerRequests).toEqual(["auditor"]);
      restarted.release();

      committed = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root, runtimeBackends: first.runtimeBackends });
      const committedCompose = await committed.pipeline.compose({});
      expect(committedCompose).toMatchObject({ formalRecoveryStatus: "COMMITTED" });
      const recoveredWrite = await committed.pipeline.write({ context: committedCompose, targetWords: 2_000 });
      expect(recoveredWrite).toMatchObject({ formalRecoveryStatus: "COMMITTED", chapterText: first.writerDraft });
      expect((await committed.pipeline.audit({})).passed).toBe(true);
      expect(committed.providerRequests).toEqual([]);
    } finally {
      committed?.dispose();
      if (committed === undefined) rmSync(root, { recursive: true, force: true });
    }
  });

  it("restarts from the durable Reviser intent/result without repeating Writer or Auditor", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-restart-reviser-"));
    const first = pipelineHarness({ scalar: true, safeIssue: true }, { artifactRoot: root });
    let restarted: ReturnType<typeof pipelineHarness> | undefined;
    let committed: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await first.pipeline.audit({})).passed).toBe(false);
      expect(first.providerRequests).toEqual(["writer", "auditor"]);
      first.release();

      restarted = pipelineHarness({ scalar: true, safeIssue: true }, {
        artifactRoot: root,
        codexRoot: first.codexRoot,
        runtimeBackends: first.runtimeBackends,
      });
      const recoveredCompose = await restarted.pipeline.compose({});
      expect(recoveredCompose).toMatchObject({ formalRecoveryStatus: "AWAITING_REVISER" });
      await restarted.pipeline.write({ context: recoveredCompose, targetWords: 2_000 });
      expect((await restarted.pipeline.audit({})).passed).toBe(false);
      expect(restarted.providerRequests).toEqual([]);
      const revised = await restarted.pipeline.revise({ chapterText: "ignored restart raw" });
      expect(revised).toMatchObject({ revisedText: first.revisedDraft, formalArtifactCommit: { status: "COMMITTED" } });
      expect(restarted.providerRequests).toEqual(["reviser"]);
      restarted.release();

      committed = pipelineHarness({ scalar: true, safeIssue: true }, {
        artifactRoot: root,
        codexRoot: first.codexRoot,
        runtimeBackends: first.runtimeBackends,
      });
      const committedCompose = await committed.pipeline.compose({});
      expect(committedCompose).toMatchObject({ formalRecoveryStatus: "COMMITTED" });
      expect(await committed.pipeline.write({ context: committedCompose, targetWords: 2_000 }))
        .toMatchObject({ chapterText: first.revisedDraft, formalRecoveryStatus: "COMMITTED" });
      expect((await committed.pipeline.audit({})).passed).toBe(false);
      const replayed = await committed.pipeline.revise({});
      expect(replayed).toMatchObject({ revisedText: first.revisedDraft, formalArtifactCommit: { status: "COMMITTED" } });
      expect(committed.providerRequests).toEqual([]);
    } finally {
      committed?.dispose();
      if (committed === undefined) rmSync(root, { recursive: true, force: true });
    }
  });
});

const formalProcessWorkerRole = process.env.MUSES_FORMAL_PROCESS_WORKER;
it.runIf(formalProcessWorkerRole !== undefined)("formal cross-process worker", async () => {
  const root = process.env.MUSES_FORMAL_PROCESS_ROOT;
  if (root === undefined) throw new Error("missing MUSES_FORMAL_PROCESS_ROOT");
  if (formalProcessWorkerRole === "owner") {
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      { artifactRoot: root, persistentRuntimeBackends: true },
    );
    const composed = await h.pipeline.compose({});
    await h.pipeline.write({ context: composed, targetWords: 2_000 });
    writeFileSync(join(root, "formal-owner-ready.json"), JSON.stringify(h.providerRequests), "utf8");
    while (!existsSync(join(root, "formal-owner-release"))) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    h.release();
    return;
  }
  if (formalProcessWorkerRole === "contender") {
    expect(() => pipelineHarness(
      { scalar: false, safeIssue: false },
      { artifactRoot: root, persistentRuntimeBackends: true },
    )).toThrow(/journal lock wait exceeded bounded limit/);
    writeFileSync(join(root, "formal-contender-result.json"), JSON.stringify({ providerCount: 0 }), "utf8");
    return;
  }
  if (formalProcessWorkerRole === "recovery") {
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      { artifactRoot: root, persistentRuntimeBackends: true },
    );
    try {
      const composed = await h.pipeline.compose({});
      expect(composed).toMatchObject({ formalRecoveryStatus: "AWAITING_AUDITOR" });
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await h.pipeline.audit({})).passed).toBe(true);
      expect(h.providerRequests).toEqual(["auditor"]);
      writeFileSync(join(root, "formal-recovery-result.json"), JSON.stringify(h.providerRequests), "utf8");
    } finally {
      h.release();
    }
    return;
  }
  throw new Error(`unknown formal process worker role ${formalProcessWorkerRole}`);
}, 60_000);

describe("formal Pipeline cross-process ownership", () => {
  it("blocks a live second process before provider and reclaims the exact intent after owner death", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-cross-process-"));
    const vitestCli = createRequire(import.meta.url).resolve("vitest/vitest.mjs");
    const launch = (role: "owner" | "contender" | "recovery") => {
      const child = spawn(process.execPath, [
        vitestCli,
        "run",
        "src/formal-pipeline.test.ts",
        "-t",
        "formal cross-process worker",
        "--reporter=dot",
      ], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          MUSES_FORMAL_PROCESS_WORKER: role,
          MUSES_FORMAL_PROCESS_ROOT: root,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      let error = "";
      child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { error += chunk.toString("utf8"); });
      return { child, output: () => output, error: () => error };
    };
    const waitForExit = (launched: ReturnType<typeof launch>) => new Promise<number | null>((resolve, reject) => {
      launched.child.once("error", reject);
      launched.child.once("exit", resolve);
    });
    const owner = launch("owner");
    try {
      for (let attempt = 0; attempt < 1_200 && !existsSync(join(root, "formal-owner-ready.json")); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(JSON.parse(readFileSync(join(root, "formal-owner-ready.json"), "utf8"))).toEqual(["writer"]);
      const contender = launch("contender");
      expect(await waitForExit(contender), `${contender.output()}\n${contender.error()}`).toBe(0);
      expect(JSON.parse(readFileSync(join(root, "formal-contender-result.json"), "utf8")))
        .toEqual({ providerCount: 0 });
      owner.child.kill();
      await waitForExit(owner);
      const recovery = launch("recovery");
      expect(await waitForExit(recovery), `${recovery.output()}\n${recovery.error()}`).toBe(0);
      expect(JSON.parse(readFileSync(join(root, "formal-recovery-result.json"), "utf8"))).toEqual(["auditor"]);
    } finally {
      if (owner.child.exitCode === null) owner.child.kill();
      rmSync(root, { recursive: true, force: true });
    }
    // Windows durability I/O: three sequential vitest child boots exceed 60s here.
  }, 240_000);
});
