import { describe, expect, it } from "vitest";
import type {
  BoundDraftInput,
  FormalAuditIssueSetEnvelopeV1,
  ReviserTaskSetEnvelope,
  Sha256,
} from "@muses/writing-contracts";

import { sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import {
  buildReviserTaskResolutionAttestationV0,
  verifyReviserTaskResolutionAttestationV0,
} from "./formal-draft-chain-v0.js";

const SOURCE_TEXT = "prefixBADsuffix";
const REVISED_TEXT = "prefixGOODsuffix";
const START = Buffer.byteLength("prefix", "utf8");
const END = Buffer.byteLength("prefixBAD", "utf8");
const INVOCATION = sha256Utf8("reviser-invocation");
const POLICY = sha256Utf8("projection-policy");

function fixture(provenance = "a"): {
  readonly sourceDraft: BoundDraftInput<"PROSE_GENERATOR">;
  readonly issueSet: FormalAuditIssueSetEnvelopeV1;
  readonly taskSet: ReviserTaskSetEnvelope;
} {
  const identity = {
    artifactId: `draft-${provenance}`,
    draftContentHash: sha256Utf8(SOURCE_TEXT),
    executionContextId: sha256Utf8(`execution-${provenance}`),
    sourceBundleHash: sha256Utf8(`bundle-${provenance}`),
    sourceAgentContextId: sha256Utf8(`agent-${provenance}`),
    producerContextHash: sha256Utf8(`producer-${provenance}`),
  };
  const sourceDraft: BoundDraftInput<"PROSE_GENERATOR"> = {
    identityHash: sha256CanonicalJson(identity as unknown as JsonValue),
    identity,
    content: {
      text: SOURCE_TEXT,
      sourceSpanIds: ["draft-source-v0"],
      projectionPolicyHash: POLICY,
      targetAudience: "PROSE_GENERATOR",
      derivationId: "formal-draft-source-v0",
    },
  };
  const issuePayload = {
    schemaVersion: "formal-audit-issue-set-v1" as const,
    auditedDraftIdentityHash: sourceDraft.identityHash as Sha256,
    auditedDraftContentHash: identity.draftContentHash,
    executionContextId: identity.executionContextId,
    writerProducerContextHash: identity.producerContextHash,
    auditorAgentContextId: sha256Utf8(`auditor-${provenance}`),
    auditorInvocationHash: sha256Utf8(`auditor-invocation-${provenance}`),
    auditorBundleHash: sha256Utf8(`auditor-bundle-${provenance}`),
    issues: [{
      id: "formal-safe-revision-v0",
      kind: "SAFE_REVISION_REQUIRED_V0" as const,
      auditDetail: {
        text: "代码所有的审计详情模板。",
        sourceSpanIds: ["formal-audit-evidence-v0"],
        projectionPolicyHash: POLICY,
        targetAudience: "AUDITOR" as const,
        derivationId: "formal-audit-detail-v0",
      },
      evidence: [{
        evidenceSpanId: "formal-audit-evidence-v0",
        startUtf8Byte: START,
        endUtf8Byte: END,
        contentHash: sha256Utf8("BAD"),
      }],
    }],
  };
  const issueSet: FormalAuditIssueSetEnvelopeV1 = {
    schemaVersion: "formal-audit-issue-set-envelope-v1",
    issueSetHash: sha256CanonicalJson(issuePayload as unknown as JsonValue),
    payload: issuePayload,
  };
  const taskPayload = {
    sourceIssueSetHash: issueSet.issueSetHash,
    targetDraftIdentityHash: sourceDraft.identityHash,
    taskProjectorVersion: "formal-reviser-task-projector-v0",
    tasks: [{
      taskId: "formal-reviser-task-v0",
      sourceIssueId: issuePayload.issues[0].id,
      instruction: {
        text: "只替换已登记证据片段。",
        sourceSpanIds: ["formal-reviser-task-source-v0"],
        projectionPolicyHash: POLICY,
        targetAudience: "PROSE_GENERATOR" as const,
        derivationId: "formal-reviser-task-projector-v0",
      },
      allowedEvidenceSpanIds: [issuePayload.issues[0].evidence[0].evidenceSpanId],
    }],
  };
  const taskSet: ReviserTaskSetEnvelope = {
    taskSetHash: sha256CanonicalJson(taskPayload as unknown as JsonValue),
    payload: taskPayload,
  };
  return { sourceDraft, issueSet, taskSet };
}

describe("formal Reviser task resolution attestation V0", () => {
  it("attests only an exact replacement of the A-bound evidence span", () => {
    const input = { ...fixture(), revisedDraft: REVISED_TEXT, reviserInvocationHash: INVOCATION };
    const proof = buildReviserTaskResolutionAttestationV0(input);

    expect(proof.payload.sourceDraftContentHash).toBe(sha256Utf8(SOURCE_TEXT));
    expect(proof.payload.revisedDraftContentHash).toBe(sha256Utf8(REVISED_TEXT));
    expect(proof.payload.reviserInvocationHash).toBe(INVOCATION);
    expect(proof.payload.resolutions).toEqual([expect.objectContaining({
      sourceStartUtf8Byte: START,
      sourceEndUtf8Byte: END,
      sourceEvidenceContentHash: sha256Utf8("BAD"),
      replacementContentHash: sha256Utf8("GOOD"),
    })]);
    expect(verifyReviserTaskResolutionAttestationV0(proof, input)).toEqual(proof);
  });

  it("rejects an echo of A and an edit outside the allowed evidence span", () => {
    const base = fixture();
    expect(() => buildReviserTaskResolutionAttestationV0({
      ...base,
      revisedDraft: SOURCE_TEXT,
      reviserInvocationHash: INVOCATION,
    })).toThrow(/INCOMPLETE_CONTEXT_CONTRACT/);
    expect(() => buildReviserTaskResolutionAttestationV0({
      ...base,
      revisedDraft: "PrefixGOODsuffix",
      reviserInvocationHash: INVOCATION,
    })).toThrow(/PROJECTION_PERIMETER_VIOLATION/);
  });

  it("rejects cross-task, reused, and tampered resolution proof authority", () => {
    const base = fixture("a");
    const input = { ...base, revisedDraft: REVISED_TEXT, reviserInvocationHash: INVOCATION };
    const proof = buildReviserTaskResolutionAttestationV0(input);
    const foreign = fixture("b");

    expect(() => verifyReviserTaskResolutionAttestationV0(proof, {
      ...foreign,
      revisedDraft: REVISED_TEXT,
      reviserInvocationHash: INVOCATION,
    })).toThrow(/CONTEXT_HASH_MISMATCH/);
    expect(() => verifyReviserTaskResolutionAttestationV0(proof, {
      ...input,
      reviserInvocationHash: sha256Utf8("different-invocation"),
    })).toThrow(/CONTEXT_HASH_MISMATCH/);

    const tampered = structuredClone(proof);
    tampered.payload.resolutions[0]!.replacementContentHash = sha256Utf8("FORGED");
    expect(() => verifyReviserTaskResolutionAttestationV0(tampered, input)).toThrow(/CONTEXT_HASH_MISMATCH/);

    const crossedTask = structuredClone(base.taskSet);
    crossedTask.payload.tasks[0]!.sourceIssueId = "different-issue-v0";
    crossedTask.taskSetHash = sha256CanonicalJson(crossedTask.payload as unknown as JsonValue);
    expect(() => buildReviserTaskResolutionAttestationV0({
      ...base,
      taskSet: crossedTask,
      revisedDraft: REVISED_TEXT,
      reviserInvocationHash: INVOCATION,
    })).toThrow(/CONTRACT_EDGE_MISMATCH/);
  });

  it("distinguishes identical draft bytes with different provenance", () => {
    const left = fixture("a");
    const right = fixture("b");
    const leftProof = buildReviserTaskResolutionAttestationV0({
      ...left,
      revisedDraft: REVISED_TEXT,
      reviserInvocationHash: INVOCATION,
    });
    const rightProof = buildReviserTaskResolutionAttestationV0({
      ...right,
      revisedDraft: REVISED_TEXT,
      reviserInvocationHash: INVOCATION,
    });

    expect(left.sourceDraft.identity.draftContentHash).toBe(right.sourceDraft.identity.draftContentHash);
    expect(left.sourceDraft.identityHash).not.toBe(right.sourceDraft.identityHash);
    expect(leftProof.resolutionAttestationHash).not.toBe(rightProof.resolutionAttestationHash);
  });
});
