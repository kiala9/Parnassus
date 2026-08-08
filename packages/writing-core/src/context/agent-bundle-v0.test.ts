import { describe, expect, it } from "vitest";
import type {
  AgentBundleProjectionAuditSnapshotV0,
  AgentMachineTokenRegistryV0,
  AgentConstraintProjection,
  BoundDraftIdentity,
  ProjectedText,
  ProseGeneratorContextPayload,
  Sha256,
} from "@muses/writing-contracts";

import { sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import {
  AgentBundleV0Error,
  agentContextIdV0,
  boundDraftIdentityHashV0,
  buildAgentBundleEnvelopeV0,
  buildAgentInvocationV0,
  buildAuditIssueSetEnvelopeV0,
  buildBoundDraftInputV0,
  buildReviserTaskSetEnvelopeV0,
  verifyAgentBundleEnvelopeV0,
  verifyAgentInvocationV0,
  verifyAuditIssueSetEnvelopeV0,
  verifyBoundDraftInputV0,
  verifyReviserTaskSetEnvelopeV0,
  type AuditIssueSetAuthorityV0,
  type DraftProducerBindingV0,
  type ReviserBundleAuthorityV0,
} from "./agent-bundle-v0.js";

const EXECUTION = sha256Utf8("execution");
const OTHER_EXECUTION = sha256Utf8("other-execution");
const POLICY = sha256Utf8("projection-policy");
const HASH_A = sha256Utf8("a");
const WRITER_AUTHORITY = { targetAgent: "WRITER" as const };

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function text<A extends "PROSE_GENERATOR" | "AUDITOR">(value: string, audience: A): ProjectedText<A> {
  return {
    text: value,
    sourceSpanIds: ["span-1"],
    projectionPolicyHash: POLICY,
    targetAudience: audience,
    derivationId: "renderer-v1",
  };
}

function projection<A extends "PROSE_GENERATOR" | "AUDITOR">(
  audience: A,
): AgentConstraintProjection<A> {
  return {
    atomRef: { kind: "FACT", factId: `fact-${audience}`, revision: 0 },
    projectionAudience: audience,
    usage: "MUST_CONSTRAIN",
    writerView: "FULL_VALUE",
    surface: "EXPLICIT_ALLOWED",
    surfaceEvidence: { kind: "NONE" },
    knowledgeByScope: [],
    modelPayload: {
      entityLabel: text("林烬", audience),
      predicate: text("追责期限", audience),
      value: text("七日", audience),
      instruction: text("期限必须为七日", audience),
    },
  };
}

function proseContext(): ProseGeneratorContextPayload {
  return {
    schemaVersion: "m1-v0",
    projectionPolicyHash: POLICY,
    chapter: {
      writerObjective: text("完成场景", "PROSE_GENERATOR"),
      writerBeats: [{ beatId: "beat-1", instruction: text("推开门", "PROSE_GENERATOR"), required: true }],
      narrativeFunctions: ["ESCALATION"],
      focalization: {
        mode: "SINGLE",
        scopeIds: ["pov-1"],
        instruction: text("限制在林烬视角", "PROSE_GENERATOR"),
      },
      length: {
        target: 2_000,
        minAcceptable: 1_700,
        metric: "CJK_CONTENT_CHARS",
        includePunctuation: false,
        countingPolicyVersion: "cjk-v1",
      },
    },
    canonicalConstraints: [projection("PROSE_GENERATOR")],
    allowedToState: [],
    hintOnly: [],
    forbiddenSurfaceClaims: [text("不得泄露未来", "PROSE_GENERATOR")],
    continuity: {
      stateAtoms: [{ stateAtomId: "state-1", canonicalValueHash: HASH_A, renderedText: text("门已打开", "PROSE_GENERATOR") }],
    },
    proseAnchors: [{ anchorId: "anchor-1", text: text("雨声", "PROSE_GENERATOR") }],
    styleRules: [text("保持紧凑", "PROSE_GENERATOR")],
    optionalEnrichment: [{ referenceId: "ref-1", text: text("旧雨气息", "PROSE_GENERATOR"), nonCanonicalFlavor: true }],
    finalChecklist: [{ requirementId: "req-1", usage: "MUST_CONSTRAIN", surface: "EXPLICIT_ALLOWED" }],
  };
}

function auditSnapshot(): AgentBundleProjectionAuditSnapshotV0 {
  const tokensByField: AgentMachineTokenRegistryV0 = {
    schemaVersion: ["m1-v0"],
    beatId: ["beat-1"],
    scopeId: ["pov-1"],
    stateAtomId: ["state-1"],
    anchorId: ["anchor-1"],
    referenceId: ["ref-1"],
    requirementId: ["req-1"],
    atomId: ["fact-PROSE_GENERATOR", "fact-AUDITOR"],
    entityId: [],
    claimSchemaId: [],
    hintId: [],
    storyEventId: [],
    sourceSpanId: ["span-1"],
    derivationId: ["renderer-v1"],
    countingPolicyVersion: ["cjk-v1"],
    artifactId: ["draft-1"],
    taskId: ["task-1"],
    issueId: ["issue-1", "missing-issue"],
    evidenceSpanId: ["evidence-1"],
    taskProjectorVersion: ["projector-v1"],
    bundleId: [
      `bundle-${EXECUTION.slice(-8)}`,
      `bundle-${OTHER_EXECUTION.slice(-8)}`,
      "bundle-writer",
      "bundle-auditor",
      "bundle-reviser",
    ],
    promptTemplateVersion: ["writer-v1", "auditor-v1", "reviser-v1"],
    modelRoute: ["route-writer", "route-auditor", "route-reviser"],
  };
  return deepFreeze({
    projectionPolicyHash: POLICY,
    machineTokenAuthority: {
      authorityHash: sha256CanonicalJson(tokensByField as unknown as JsonValue),
      tokensByField,
    },
    registeredDerivationIds: ["renderer-v1"],
    registeredSourceSpanIds: ["span-1"],
  });
}

const TOKEN_AUTHORITY_HASH = auditSnapshot().machineTokenAuthority.authorityHash as Sha256;

function expectCode(action: () => unknown, code: string): void {
  try {
    action();
    throw new Error("Expected action to throw");
  } catch (error) {
    expect(error).toBeInstanceOf(AgentBundleV0Error);
    expect((error as AgentBundleV0Error).code).toBe(code);
  }
}

function writerProducer(executionContextId = EXECUTION) {
  const key = { targetAgent: "WRITER" as const, executionContextId };
  const envelope = buildAgentBundleEnvelopeV0(
    `bundle-${executionContextId.slice(-8)}`,
    key,
    { targetAgent: "WRITER", payload: proseContext() },
    auditSnapshot(),
    WRITER_AUTHORITY,
    TOKEN_AUTHORITY_HASH,
  );
  const invocation = buildAgentInvocationV0(
    envelope,
    key,
    "writer-v1",
    "route-writer",
    auditSnapshot(),
    WRITER_AUTHORITY,
    TOKEN_AUTHORITY_HASH,
  );
  const binding: DraftProducerBindingV0 = {
    sourceEnvelope: envelope,
    sourceAgentContextKey: key,
    sourceInvocation: invocation,
    sourceBundleAuthority: WRITER_AUTHORITY,
    expectedProducerContextIssuanceHash: invocation.authorityHash,
  };
  return { key, envelope, invocation, binding, issuanceHash: invocation.authorityHash };
}

function draftIdentity(content: string, producer: ReturnType<typeof writerProducer>): BoundDraftIdentity {
  return {
    artifactId: "draft-1",
    draftContentHash: sha256Utf8(content),
    executionContextId: producer.envelope.executionContextId,
    sourceBundleHash: producer.envelope.bundleHash,
    sourceAgentContextId: producer.envelope.agentContextId,
    producerContextHash: producer.issuanceHash,
  };
}

function pairedDrafts(content = "正文") {
  const producer = writerProducer();
  const identity = draftIdentity(content, producer);
  return {
    producer,
    prose: buildBoundDraftInputV0(
      "PROSE_GENERATOR",
      identity,
      text(content, "PROSE_GENERATOR"),
      producer.binding,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    ),
    auditor: buildBoundDraftInputV0(
      "AUDITOR",
      identity,
      text(content, "AUDITOR"),
      producer.binding,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    ),
  };
}

function auditorChain(content = "正文") {
  const drafts = pairedDrafts(content);
  const key = {
    targetAgent: "AUDITOR" as const,
    executionContextId: EXECUTION,
    auditedDraftIdentityHash: drafts.auditor.identityHash,
  };
  const bundleAuthority = {
    targetAgent: "AUDITOR" as const,
    auditedDraftProducer: drafts.producer.binding,
  };
  const envelope = buildAgentBundleEnvelopeV0(
    "bundle-auditor",
    key,
    {
      targetAgent: "AUDITOR",
      payload: {
        schemaVersion: "m1-v0",
        proseContext: proseContext(),
        auditedDraft: drafts.auditor,
        auditOnlyProjections: [projection("AUDITOR")],
      },
    },
    auditSnapshot(),
    bundleAuthority,
    TOKEN_AUTHORITY_HASH,
  );
  const invocation = buildAgentInvocationV0(
    envelope,
    key,
    "auditor-v1",
    "route-auditor",
    auditSnapshot(),
    bundleAuthority,
    TOKEN_AUTHORITY_HASH,
  );
  const issueAuthority: AuditIssueSetAuthorityV0 = {
    auditorEnvelope: envelope,
    auditorAgentContextKey: key,
    auditorInvocation: invocation,
    auditorBundleAuthority: bundleAuthority,
    auditorInvocationIssuanceHash: invocation.authorityHash,
  };
  const issueSet = buildAuditIssueSetEnvelopeV0({
    auditedDraftIdentityHash: drafts.auditor.identityHash,
    auditorAgentContextId: envelope.agentContextId,
    auditorInvocationHash: invocation.invocationHash,
    auditorBundleHash: envelope.bundleHash,
    issues: [{ id: "issue-1", severity: "warn", dimension: "continuity", description: "machine-only raw issue prose" }],
  }, issueAuthority, auditSnapshot(), TOKEN_AUTHORITY_HASH);
  return { ...drafts, key, bundleAuthority, envelope, invocation, issueAuthority, issueSet };
}

function reviserChain(content = "待修正文") {
  const audited = auditorChain(content);
  const taskAuthority = {
    targetDraft: audited.prose,
    targetDraftProducer: audited.producer.binding,
    sourceIssueSet: audited.issueSet,
    sourceIssueSetAuthority: audited.issueAuthority,
  };
  const taskSet = buildReviserTaskSetEnvelopeV0({
    sourceIssueSetHash: audited.issueSet.issueSetHash,
    targetDraftIdentityHash: audited.prose.identityHash,
    taskProjectorVersion: "projector-v1",
    tasks: [{
      taskId: "task-1",
      sourceIssueId: "issue-1",
      instruction: text("修正期限", "PROSE_GENERATOR"),
      allowedEvidenceSpanIds: ["evidence-1"],
    }],
  }, taskAuthority, auditSnapshot(), TOKEN_AUTHORITY_HASH);
  const authority: ReviserBundleAuthorityV0 = { targetAgent: "REVISER", ...taskAuthority };
  const key = {
    targetAgent: "REVISER" as const,
    executionContextId: EXECUTION,
    targetDraftIdentityHash: audited.prose.identityHash,
    taskSetHash: taskSet.taskSetHash,
  };
  const envelope = buildAgentBundleEnvelopeV0(
    "bundle-reviser",
    key,
    {
      targetAgent: "REVISER",
      payload: { schemaVersion: "m1-v0", proseContext: proseContext(), targetDraft: audited.prose, taskSet },
    },
    auditSnapshot(),
    authority,
    TOKEN_AUTHORITY_HASH,
  );
  const invocation = buildAgentInvocationV0(
    envelope,
    key,
    "reviser-v1",
    "route-reviser",
    auditSnapshot(),
    authority,
    TOKEN_AUTHORITY_HASH,
  );
  return { audited, taskAuthority, taskSet, authority, key, envelope, invocation };
}

describe("M1 authenticated draft and task authorities", () => {
  it("hashes full identities and builds fresh immutable provenance-bound drafts", () => {
    const pair = pairedDrafts();
    expect(boundDraftIdentityHashV0(pair.prose.identity)).toBe(pair.prose.identityHash);
    expect(agentContextIdV0(pair.producer.key)).toBe(pair.producer.envelope.agentContextId);
    expect(pair.prose.identity.producerContextHash).toBe(pair.producer.issuanceHash);
    expect(pair.prose.identity.producerContextHash).not.toBe(pair.producer.invocation.invocationHash);
    const verified = verifyBoundDraftInputV0(
      "PROSE_GENERATOR",
      structuredClone(pair.prose),
      pair.producer.binding,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    );
    expect(verified).toEqual(pair.prose);
    expect(verified).not.toBe(pair.prose);
    expect(Object.isFrozen(verified.content)).toBe(true);
  });

  it("rejects content drift, fake producer hashes, wrong execution, cycles, and accessors", () => {
    const producer = writerProducer();
    for (const field of ["sourceBundleHash", "sourceAgentContextId", "producerContextHash"] as const) {
      expectCode(() => buildBoundDraftInputV0(
        "PROSE_GENERATOR",
        { ...draftIdentity("正文", producer), [field]: HASH_A },
        text("正文", "PROSE_GENERATOR"),
        producer.binding,
        auditSnapshot(),
        TOKEN_AUTHORITY_HASH,
      ), "CONTRACT_EDGE_MISMATCH");
    }
    expectCode(() => buildBoundDraftInputV0(
      "PROSE_GENERATOR",
      draftIdentity("正文", producer),
      text("正文!", "PROSE_GENERATOR"),
      producer.binding,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    ), "CONTEXT_HASH_MISMATCH");
    const other = writerProducer(OTHER_EXECUTION);
    const pair = pairedDrafts();
    expectCode(() => verifyBoundDraftInputV0(
      "PROSE_GENERATOR",
      pair.prose,
      other.binding,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    ), "CONTRACT_EDGE_MISMATCH");
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expectCode(() => verifyBoundDraftInputV0(
      "PROSE_GENERATOR",
      cyclic,
      producer.binding,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    ), "PROJECTION_PERIMETER_VIOLATION");
    let accessed = false;
    const accessor = Object.defineProperty({}, "identity", {
      enumerable: true,
      get() { accessed = true; throw new Error("must not run"); },
    });
    expectCode(() => verifyBoundDraftInputV0(
      "PROSE_GENERATOR",
      accessor,
      producer.binding,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    ), "PROJECTION_PERIMETER_VIOLATION");
    expect(accessed).toBe(false);
  });

  it("authenticates issue sets and task sets against exact draft and source issues", () => {
    const chain = reviserChain();
    expect(verifyAuditIssueSetEnvelopeV0(
      chain.audited.issueSet,
      chain.audited.issueAuthority,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    )).toEqual(chain.audited.issueSet);
    expect(verifyReviserTaskSetEnvelopeV0(
      chain.taskSet,
      chain.taskAuthority,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    )).toEqual(chain.taskSet);

    const missing = structuredClone(chain.taskSet);
    missing.payload.tasks[0]!.sourceIssueId = "missing-issue";
    missing.taskSetHash = sha256CanonicalJson(missing.payload as unknown as JsonValue);
    expectCode(() => verifyReviserTaskSetEnvelopeV0(
      missing,
      chain.taskAuthority,
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    ), "CONTRACT_EDGE_MISMATCH");

    const other = auditorChain("另一份原稿");
    expectCode(() => verifyReviserTaskSetEnvelopeV0(
      chain.taskSet,
      { ...chain.taskAuthority, sourceIssueSet: other.issueSet, sourceIssueSetAuthority: other.issueAuthority },
      auditSnapshot(),
      TOKEN_AUTHORITY_HASH,
    ), "CONTRACT_EDGE_MISMATCH");
  });
});

describe("M1 authenticated bundles and invocations", () => {
  it("builds and verifies Writer, Auditor, and Reviser graphs", () => {
    const writer = writerProducer();
    expect(verifyAgentBundleEnvelopeV0(
      writer.envelope,
      writer.key,
      auditSnapshot(),
      WRITER_AUTHORITY,
      TOKEN_AUTHORITY_HASH,
    )).toEqual(writer.envelope);
    const auditor = auditorChain();
    expect(verifyAgentBundleEnvelopeV0(
      auditor.envelope,
      auditor.key,
      auditSnapshot(),
      auditor.bundleAuthority,
      TOKEN_AUTHORITY_HASH,
    )).toEqual(auditor.envelope);
    const reviser = reviserChain();
    expect(verifyAgentBundleEnvelopeV0(
      reviser.envelope,
      reviser.key,
      auditSnapshot(),
      reviser.authority,
      TOKEN_AUTHORITY_HASH,
    )).toEqual(reviser.envelope);
    expect(Object.isFrozen(reviser.envelope.payload.payload)).toBe(true);
  });

  it("binds standalone invocation authorization to exact envelope and execution key", () => {
    const first = writerProducer(EXECUTION);
    const second = writerProducer(OTHER_EXECUTION);
    expect(first.invocation.invocationHash).toBe(second.invocation.invocationHash);
    expect(first.invocation.authorityHash).toBe(sha256CanonicalJson({
      invocationHash: first.invocation.invocationHash,
      bundleHash: first.invocation.bundleHash,
      agentContextId: first.invocation.agentContextId,
      executionContextId: first.invocation.executionContextId,
    } as unknown as JsonValue));
    expect(first.invocation.authorityHash).not.toBe(second.invocation.authorityHash);
    expect(verifyAgentInvocationV0(
      first.invocation,
      first.envelope,
      first.key,
      auditSnapshot(),
      WRITER_AUTHORITY,
      first.invocation.authorityHash,
      TOKEN_AUTHORITY_HASH,
    )).toEqual(first.invocation);
    expectCode(() => verifyAgentInvocationV0(
      first.invocation,
      second.envelope,
      second.key,
      auditSnapshot(),
      WRITER_AUTHORITY,
      first.invocation.authorityHash,
      TOKEN_AUTHORITY_HASH,
    ), "CONTRACT_EDGE_MISMATCH");
    const retagged = structuredClone(first.invocation);
    retagged.agentContextId = second.envelope.agentContextId;
    retagged.executionContextId = second.envelope.executionContextId;
    retagged.authorityHash = sha256CanonicalJson({
      invocationHash: retagged.invocationHash,
      bundleHash: retagged.bundleHash,
      agentContextId: retagged.agentContextId,
      executionContextId: retagged.executionContextId,
    } as unknown as JsonValue);
    expectCode(() => verifyAgentInvocationV0(
      retagged,
      second.envelope,
      second.key,
      auditSnapshot(),
      WRITER_AUTHORITY,
      first.invocation.authorityHash,
      TOKEN_AUTHORITY_HASH,
    ), "CONTEXT_HASH_MISMATCH");
  });

  it("requires Reviser authorities for invocation verification and rejects bundle replay", () => {
    const reviser = reviserChain();
    expect(verifyAgentInvocationV0(
      reviser.invocation,
      reviser.envelope,
      reviser.key,
      auditSnapshot(),
      reviser.authority,
      reviser.invocation.authorityHash,
      TOKEN_AUTHORITY_HASH,
    )).toEqual(reviser.invocation);
    const other = reviserChain("另一份待修正文");
    expectCode(() => verifyAgentInvocationV0(
      reviser.invocation,
      other.envelope,
      other.key,
      auditSnapshot(),
      other.authority,
      reviser.invocation.authorityHash,
      TOKEN_AUTHORITY_HASH,
    ), "CONTRACT_EDGE_MISMATCH");
  });

  it("hashes the complete route/template/tools payload and rejects nonempty tools", () => {
    const writer = writerProducer();
    expect(writer.invocation.invocationHash).toBe(
      sha256CanonicalJson(writer.invocation.payload as unknown as JsonValue),
    );
    const tools = structuredClone(writer.invocation) as unknown as {
      payload: { payload: { frozenToolCatalog: string[] } };
    };
    tools.payload.payload.frozenToolCatalog.push("read");
    expectCode(() => verifyAgentInvocationV0(
      tools,
      writer.envelope,
      writer.key,
      auditSnapshot(),
      WRITER_AUTHORITY,
      writer.invocation.authorityHash,
      TOKEN_AUTHORITY_HASH,
    ), "PROJECTION_PERIMETER_VIOLATION");
  });

  it("rejects machine prose, over-wide primitive arrays, mutable snapshots, and accessors", () => {
    const context = proseContext();
    context.proseAnchors[0]!.anchorId = "raw future secret: culprit is X";
    expectCode(() => buildAgentBundleEnvelopeV0(
      "bundle-writer",
      { targetAgent: "WRITER", executionContextId: EXECUTION },
      { targetAgent: "WRITER", payload: context },
      auditSnapshot(),
      WRITER_AUTHORITY,
      TOKEN_AUTHORITY_HASH,
    ), "PROJECTION_PERIMETER_VIOLATION");
    const opaqueButUnknown = proseContext();
    opaqueButUnknown.proseAnchors[0]!.anchorId = "future-secret-culprit-is-X";
    expectCode(() => buildAgentBundleEnvelopeV0(
      "bundle-writer",
      { targetAgent: "WRITER", executionContextId: EXECUTION },
      { targetAgent: "WRITER", payload: opaqueButUnknown },
      auditSnapshot(),
      WRITER_AUTHORITY,
      TOKEN_AUTHORITY_HASH,
    ), "PROJECTION_PERIMETER_VIOLATION");
    const tamperedSnapshot = structuredClone(auditSnapshot());
    tamperedSnapshot.machineTokenAuthority.tokensByField.anchorId.push("future-secret-culprit-is-X");
    tamperedSnapshot.machineTokenAuthority.authorityHash = sha256CanonicalJson(
      tamperedSnapshot.machineTokenAuthority.tokensByField as unknown as JsonValue,
    );
    deepFreeze(tamperedSnapshot);
    expectCode(() => buildAgentBundleEnvelopeV0(
      "bundle-writer",
      { targetAgent: "WRITER", executionContextId: EXECUTION },
      { targetAgent: "WRITER", payload: proseContext() },
      tamperedSnapshot,
      WRITER_AUTHORITY,
      TOKEN_AUTHORITY_HASH,
    ), "CONTEXT_HASH_MISMATCH");
    const wide = proseContext() as unknown as Record<string, unknown>;
    wide.styleRules = Array.from({ length: 10_001 }, () => "x");
    expectCode(() => buildAgentBundleEnvelopeV0(
      "bundle-writer",
      { targetAgent: "WRITER", executionContextId: EXECUTION },
      { targetAgent: "WRITER", payload: wide },
      auditSnapshot(),
      WRITER_AUTHORITY,
      TOKEN_AUTHORITY_HASH,
    ), "PROJECTION_PERIMETER_VIOLATION");
    expectCode(() => buildAgentBundleEnvelopeV0(
      "bundle-writer",
      { targetAgent: "WRITER", executionContextId: EXECUTION },
      { targetAgent: "WRITER", payload: proseContext() },
      structuredClone(auditSnapshot()),
      WRITER_AUTHORITY,
      TOKEN_AUTHORITY_HASH,
    ), "PROJECTION_PERIMETER_VIOLATION");
    let accessed = false;
    const accessor = Object.defineProperty({}, "targetAgent", {
      enumerable: true,
      get() { accessed = true; throw new Error("must not run"); },
    });
    expectCode(() => buildAgentBundleEnvelopeV0(
      "bundle",
      accessor,
      {},
      auditSnapshot(),
      WRITER_AUTHORITY,
      TOKEN_AUTHORITY_HASH,
    ), "INCOMPLETE_CONTEXT_CONTRACT");
    expect(accessed).toBe(false);
  });
});
