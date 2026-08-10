import {
  FormalAuditIssueSetEnvelopeV1Schema,
  FormalChainRootV0Schema,
  FormalChainRootPointerV0Schema,
  FormalChainStageRecordV0Schema,
  ReviserTaskResolutionAttestationV0Schema,
  ReviserTaskSetEnvelopeSchema,
  type AgentBundleProjectionAuditSnapshotV0,
  type BoundDraftInput,
  type FormalAuditIssueSetEnvelopeV1,
  type FormalChainRootV0,
  type FormalChainRootPointerV0,
  type FormalChainStageNameV0,
  type FormalChainStageRecordV0,
  type ReviserTaskSetEnvelope,
  type ReviserTaskResolutionAttestationV0,
  type Sha256,
  type WriterContextErrorCode,
} from "@muses/writing-contracts";

import {
  buildReviserTaskSetEnvelopeV0,
  verifyBoundDraftInputV0,
  verifyFormalAuditIssueSetEnvelopeV1,
  type DraftProducerBindingV0,
  type FormalAuditIssueSetAuthorityV1,
  type ReviserTaskSetAuthorityV0,
} from "./agent-bundle-v0.js";
import {
  canonicalJsonStringify,
  measureCanonicalJsonUtf8V0,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";
import type { ContentCasCodecV0 } from "./content-cas-v0.js";
import type { Immutable } from "./execution-context-v0.js";
import {
  FORMAL_REVISER_TASK_DERIVATION_ID_V0,
  FORMAL_REVISER_TASK_ID_V0,
  FORMAL_REVISER_TASK_SOURCE_SPAN_ID_V0,
} from "./minimal-writer-context-input-v0.js";

const MAX_CHAIN_BYTES = 32 * 1024 * 1024;
const MAX_CHAIN_NODES = 200_000;
const MAX_CHAIN_WIDTH = 10_000;
const MAX_CHAIN_STRING_BYTES = 4 * 1024 * 1024;

export class FormalDraftChainV0Error extends TypeError {
  readonly code: WriterContextErrorCode;

  constructor(code: WriterContextErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "FormalDraftChainV0Error";
    this.code = code;
  }
}

function fail(code: WriterContextErrorCode, message: string): never {
  throw new FormalDraftChainV0Error(code, message);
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
      maxBytes: MAX_CHAIN_BYTES,
      maxNodes: MAX_CHAIN_NODES,
      maxWidth: MAX_CHAIN_WIDTH,
      maxStringBytes: MAX_CHAIN_STRING_BYTES,
    });
    return deepFreeze(JSON.parse(canonicalJsonStringify(candidate as JsonValue)) as T);
  } catch {
    return fail("CONTEXT_HASH_MISMATCH", `${label} must be bounded canonical plain data`);
  }
}

function canonicalEqual(left: unknown, right: unknown): boolean {
  try {
    return canonicalJsonStringify(left as JsonValue) === canonicalJsonStringify(right as JsonValue);
  } catch {
    return false;
  }
}

export function formalChainStageSlotHashV0(
  rootCandidate: unknown,
  stage: FormalChainStageNameV0,
): Sha256 {
  const root = FormalChainRootV0Schema.parse(rootCandidate);
  return sha256CanonicalJson({
    schemaVersion: "formal-chain-stage-slot-v0",
    root,
    stage,
  } as unknown as JsonValue);
}

export function formalChainRootLookupHashV0(input: {
  readonly runId: string;
  readonly chapterSpecArtifactId: string;
}): Sha256 {
  const parsed = FormalChainRootV0Schema.pick({ runId: true, chapterSpecArtifactId: true }).parse({
    runId: input.runId,
    chapterSpecArtifactId: input.chapterSpecArtifactId,
  });
  return sha256CanonicalJson({
    schemaVersion: "formal-chain-root-lookup-v0",
    runId: parsed.runId,
    chapterSpecArtifactId: parsed.chapterSpecArtifactId,
  } as unknown as JsonValue);
}

export function buildFormalChainRootPointerV0(
  input: Omit<FormalChainRootPointerV0, "schemaVersion" | "chainSchemaVersion" | "lookupHash">,
): Immutable<FormalChainRootPointerV0> {
  return verifyFormalChainRootPointerV0({
    schemaVersion: "formal-chain-root-pointer-v0",
    chainSchemaVersion: "formal-chain-v0",
    lookupHash: formalChainRootLookupHashV0(input.root),
    ...input,
  });
}

export function verifyFormalChainRootPointerV0(candidate: unknown): Immutable<FormalChainRootPointerV0> {
  const cloned = canonicalClone<unknown>(candidate, "formal chain root pointer");
  const parsed = FormalChainRootPointerV0Schema.safeParse(cloned);
  if (
    !parsed.success || !canonicalEqual(parsed.data, cloned) ||
    parsed.data.lookupHash !== formalChainRootLookupHashV0(parsed.data.root) ||
    parsed.data.chapterSpecRevision.artifactId !== parsed.data.root.chapterSpecArtifactId
  ) fail("CONTEXT_HASH_MISMATCH", "Formal chain root pointer requires exact bound no-repair data");
  return deepFreeze(parsed.data);
}

export function formalChainRootStoreCodecV0(): ContentCasCodecV0<FormalChainRootPointerV0> {
  return {
    label: "formal chain root pointer",
    key: (value) => value.lookupHash,
    verify: verifyFormalChainRootPointerV0,
  };
}

export function buildFormalChainStageRecordV0(input: {
  readonly root: FormalChainRootV0;
  readonly stage: FormalChainStageNameV0;
  readonly authority: JsonValue;
}): Immutable<FormalChainStageRecordV0> {
  const root = FormalChainRootV0Schema.parse(input.root);
  const authority = canonicalClone<JsonValue>(input.authority, "formal chain stage authority");
  return verifyFormalChainStageRecordV0({
    schemaVersion: "formal-chain-stage-v0",
    slotHash: formalChainStageSlotHashV0(root, input.stage),
    root,
    stage: input.stage,
    authorityHash: sha256CanonicalJson(authority),
  });
}

export function verifyFormalChainStageRecordV0(candidate: unknown): Immutable<FormalChainStageRecordV0> {
  const cloned = canonicalClone<unknown>(candidate, "formal chain stage record");
  const parsed = FormalChainStageRecordV0Schema.safeParse(cloned);
  if (!parsed.success || !canonicalEqual(parsed.data, cloned)) {
    return fail("CONTEXT_HASH_MISMATCH", "Formal chain stage record requires exact no-repair parsing");
  }
  const expected = formalChainStageSlotHashV0(parsed.data.root, parsed.data.stage);
  if (parsed.data.slotHash !== expected) {
    return fail("CONTEXT_HASH_MISMATCH", "Formal chain stage slot hash is stale");
  }
  return deepFreeze(parsed.data);
}

export function formalChainStageStoreCodecV0(): ContentCasCodecV0<FormalChainStageRecordV0> {
  return {
    label: "formal chain stage",
    key: (value) => value.slotHash,
    verify: verifyFormalChainStageRecordV0,
  };
}

export function formalChainAuthorityStoreCodecV0(): ContentCasCodecV0<JsonValue> {
  return {
    label: "formal chain authority",
    key: (value) => sha256CanonicalJson(value),
    verify: (candidate) => canonicalClone<JsonValue>(candidate, "formal chain authority"),
  };
}

export function formalAuditIssueStoreCodecV1(): ContentCasCodecV0<FormalAuditIssueSetEnvelopeV1> {
  return {
    label: "formal audit issue set",
    key: (value) => value.issueSetHash,
    verify: (candidate) => {
      const cloned = canonicalClone<unknown>(candidate, "formal audit issue-set blob");
      const parsed = FormalAuditIssueSetEnvelopeV1Schema.safeParse(cloned);
      if (
        !parsed.success ||
        !canonicalEqual(parsed.data, cloned) ||
        parsed.data.issueSetHash !== sha256CanonicalJson(parsed.data.payload as unknown as JsonValue)
      ) {
        return fail("CONTEXT_HASH_MISMATCH", "Formal audit issue-set blob is not self-verifying exact data");
      }
      return deepFreeze(parsed.data);
    },
  };
}

export function formalReviserTaskStoreCodecV0(): ContentCasCodecV0<ReviserTaskSetEnvelope> {
  return {
    label: "formal Reviser task set",
    key: (value) => value.taskSetHash,
    verify: (candidate) => {
      const cloned = canonicalClone<unknown>(candidate, "formal Reviser task-set blob");
      const parsed = ReviserTaskSetEnvelopeSchema.safeParse(cloned);
      if (
        !parsed.success ||
        !canonicalEqual(parsed.data, cloned) ||
        parsed.data.taskSetHash !== sha256CanonicalJson(parsed.data.payload as unknown as JsonValue)
      ) {
        return fail("CONTEXT_HASH_MISMATCH", "Formal Reviser task-set blob is not self-verifying exact data");
      }
      return deepFreeze(parsed.data);
    },
  };
}

export interface ReviserTaskProjectorAuthorityV0 {
  readonly issueSetAuthority: FormalAuditIssueSetAuthorityV1;
  readonly targetDraftProducer: DraftProducerBindingV0;
}

/**
 * The only Milestone-1 issue-to-task projector. It branches solely on a closed
 * verified kind and evidence identity. `auditDetail` is deliberately never
 * read while constructing the PROSE_GENERATOR instruction.
 */
export function projectFormalReviserTaskSetV0(input: {
  readonly issueSet: FormalAuditIssueSetEnvelopeV1;
  readonly targetDraft: BoundDraftInput<"PROSE_GENERATOR">;
  readonly authority: ReviserTaskProjectorAuthorityV0;
  readonly projectionAuditSnapshot: AgentBundleProjectionAuditSnapshotV0;
  readonly machineTokenAuthorityHash: Sha256;
}): Readonly<ReviserTaskSetEnvelope> {
  const issueSet = verifyFormalAuditIssueSetEnvelopeV1(
    input.issueSet,
    input.authority.issueSetAuthority,
    input.projectionAuditSnapshot,
    input.machineTokenAuthorityHash,
  );
  const targetDraft = verifyBoundDraftInputV0(
    "PROSE_GENERATOR",
    input.targetDraft,
    input.authority.targetDraftProducer,
    input.projectionAuditSnapshot,
    input.machineTokenAuthorityHash,
  );
  if (issueSet.payload.issues.length !== 1) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Reviser projection requires exactly one verified issue");
  }
  const issue = issueSet.payload.issues[0]!;
  if (issue.kind !== "SAFE_REVISION_REQUIRED_V0") {
    return fail("PROJECTION_PERIMETER_VIOLATION", "Formal audit issue kind has no code-owned safe Reviser projection");
  }
  const instruction = {
    text: "仅修订已标识的证据片段，使正文满足冻结的章节约束；不得引入证据范围外的新事实。",
    targetAudience: "PROSE_GENERATOR" as const,
    projectionPolicyHash: input.projectionAuditSnapshot.projectionPolicyHash,
    sourceSpanIds: [FORMAL_REVISER_TASK_SOURCE_SPAN_ID_V0],
    derivationId: FORMAL_REVISER_TASK_DERIVATION_ID_V0,
  };
  const authority: ReviserTaskSetAuthorityV0 = {
    targetDraft,
    targetDraftProducer: input.authority.targetDraftProducer,
    sourceIssueSet: issueSet,
    sourceIssueSetAuthority: input.authority.issueSetAuthority,
  };
  return buildReviserTaskSetEnvelopeV0({
    sourceIssueSetHash: issueSet.issueSetHash,
    targetDraftIdentityHash: targetDraft.identityHash,
    taskProjectorVersion: FORMAL_REVISER_TASK_DERIVATION_ID_V0,
    tasks: [{
      taskId: FORMAL_REVISER_TASK_ID_V0,
      sourceIssueId: issue.id,
      instruction,
      allowedEvidenceSpanIds: issue.evidence.map((span) => span.evidenceSpanId),
    }],
  }, authority, input.projectionAuditSnapshot, input.machineTokenAuthorityHash);
}

/**
 * Code-owned V0 completion rule for SAFE_REVISION_REQUIRED_V0. The Reviser may
 * replace only the exact A-bound evidence span: the complete prefix and suffix
 * must remain byte-identical, and the replacement must be nonempty and differ
 * from the audited evidence bytes. No provider-supplied claim participates in
 * this proof.
 */
export function buildReviserTaskResolutionAttestationV0(input: {
  readonly issueSet: FormalAuditIssueSetEnvelopeV1;
  readonly taskSet: ReviserTaskSetEnvelope;
  readonly sourceDraft: BoundDraftInput<"PROSE_GENERATOR">;
  readonly revisedDraft: string;
  readonly reviserInvocationHash: Sha256;
}): Immutable<ReviserTaskResolutionAttestationV0> {
  const issueSet = FormalAuditIssueSetEnvelopeV1Schema.parse(
    canonicalClone(input.issueSet, "resolution issue set"),
  );
  const taskSet = ReviserTaskSetEnvelopeSchema.parse(
    canonicalClone(input.taskSet, "resolution task set"),
  );
  const sourceDraft = canonicalClone<BoundDraftInput<"PROSE_GENERATOR">>(input.sourceDraft, "resolution source draft");
  if (issueSet.issueSetHash !== sha256CanonicalJson(issueSet.payload as unknown as JsonValue)) {
    return fail("CONTEXT_HASH_MISMATCH", "Resolution issue-set hash is stale");
  }
  if (taskSet.taskSetHash !== sha256CanonicalJson(taskSet.payload as unknown as JsonValue)) {
    return fail("CONTEXT_HASH_MISMATCH", "Resolution task-set hash is stale");
  }
  if (
    issueSet.payload.issues.length !== 1 || taskSet.payload.tasks.length !== 1 ||
    taskSet.payload.sourceIssueSetHash !== issueSet.issueSetHash ||
    taskSet.payload.targetDraftIdentityHash !== sourceDraft.identityHash ||
    sourceDraft.identity.draftContentHash !== sha256Utf8(sourceDraft.content.text) ||
    issueSet.payload.auditedDraftContentHash !== sourceDraft.identity.draftContentHash
  ) return fail("CONTRACT_EDGE_MISMATCH", "Resolution inputs do not bind one exact source draft/issue/task");
  const issue = issueSet.payload.issues[0]!;
  const task = taskSet.payload.tasks[0]!;
  const evidence = issue.evidence[0]!;
  if (
    issue.kind !== "SAFE_REVISION_REQUIRED_V0" ||
    task.sourceIssueId !== issue.id ||
    task.allowedEvidenceSpanIds.length !== 1 ||
    task.allowedEvidenceSpanIds[0] !== evidence.evidenceSpanId
  ) return fail("CONTRACT_EDGE_MISMATCH", "Resolution task is not the code-owned projection of its issue");
  const sourceBytes = Buffer.from(sourceDraft.content.text, "utf8");
  const revisedBytes = Buffer.from(input.revisedDraft, "utf8");
  if (evidence.endUtf8Byte > sourceBytes.length) {
    return fail("CONTEXT_HASH_MISMATCH", "Resolution evidence span exceeds source draft bytes");
  }
  const originalEvidence = sourceBytes.subarray(evidence.startUtf8Byte, evidence.endUtf8Byte);
  if (sha256Utf8(originalEvidence.toString("utf8")) !== evidence.contentHash) {
    return fail("CONTEXT_HASH_MISMATCH", "Resolution evidence bytes do not match the Auditor-bound hash");
  }
  const prefix = sourceBytes.subarray(0, evidence.startUtf8Byte);
  const suffix = sourceBytes.subarray(evidence.endUtf8Byte);
  if (
    revisedBytes.length <= prefix.length + suffix.length ||
    !revisedBytes.subarray(0, prefix.length).equals(prefix) ||
    !revisedBytes.subarray(revisedBytes.length - suffix.length).equals(suffix)
  ) return fail("PROJECTION_PERIMETER_VIOLATION", "Reviser changed bytes outside the allowed evidence span");
  const replacement = revisedBytes.subarray(prefix.length, revisedBytes.length - suffix.length);
  if (replacement.equals(originalEvidence)) {
    return fail("INCOMPLETE_CONTEXT_CONTRACT", "Reviser did not change the required evidence span");
  }
  const payload = {
    schemaVersion: "reviser-task-resolution-attestation-payload-v0" as const,
    resolutionRuleVersion: "safe-revision-evidence-replacement-v0" as const,
    issueSetHash: issueSet.issueSetHash,
    taskSetHash: taskSet.taskSetHash,
    sourceDraftIdentityHash: sourceDraft.identityHash as Sha256,
    sourceDraftContentHash: sourceDraft.identity.draftContentHash,
    revisedDraftContentHash: sha256Utf8(input.revisedDraft),
    reviserInvocationHash: input.reviserInvocationHash,
    resolutions: [{
      taskId: task.taskId,
      sourceIssueId: issue.id,
      evidenceSpanId: evidence.evidenceSpanId,
      sourceStartUtf8Byte: evidence.startUtf8Byte,
      sourceEndUtf8Byte: evidence.endUtf8Byte,
      sourceEvidenceContentHash: evidence.contentHash,
      replacementContentHash: sha256Utf8(replacement.toString("utf8")),
      replacementUtf8ByteLength: replacement.length,
    }],
  };
  return deepFreeze(ReviserTaskResolutionAttestationV0Schema.parse({
    schemaVersion: "reviser-task-resolution-attestation-v0",
    resolutionAttestationHash: sha256CanonicalJson(payload as unknown as JsonValue),
    payload,
  }));
}

export function verifyReviserTaskResolutionAttestationV0(
  candidate: unknown,
  input: Parameters<typeof buildReviserTaskResolutionAttestationV0>[0],
): Immutable<ReviserTaskResolutionAttestationV0> {
  const cloned = canonicalClone<unknown>(candidate, "Reviser task resolution attestation");
  const parsed = ReviserTaskResolutionAttestationV0Schema.safeParse(cloned);
  if (!parsed.success || !canonicalEqual(parsed.data, cloned)) {
    return fail("CONTEXT_HASH_MISMATCH", "Reviser task resolution attestation requires exact no-repair data");
  }
  const expected = buildReviserTaskResolutionAttestationV0(input);
  if (!canonicalEqual(parsed.data, expected)) {
    return fail("CONTEXT_HASH_MISMATCH", "Reviser task resolution attestation conflicts with code-owned evidence proof");
  }
  return deepFreeze(parsed.data);
}
