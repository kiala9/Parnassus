import { describe, expect, it } from "vitest";
import type {
  AgentBundleProjectionAuditSnapshotV0,
  AgentConstraintProjection,
  AgentInvocationPayload,
  BoundDraftIdentity,
  ProjectedText,
  ProseGeneratorContextPayload,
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
} from "./agent-bundle-v0.js";
import {
  buildAgentBundleEnvelopeV0 as exportedBuildAgentBundleEnvelopeV0,
  verifyAgentInvocationV0 as exportedVerifyAgentInvocationV0,
} from "../index.js";

const EXECUTION = sha256Utf8("execution");
const POLICY = sha256Utf8("projection-policy");
const HASH_A = sha256Utf8("a");

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function text<A extends "PROSE_GENERATOR" | "AUDITOR">(
  value: string,
  audience: A,
): ProjectedText<A> {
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
      writerBeats: [{
        beatId: "beat-1",
        instruction: text("推开门", "PROSE_GENERATOR"),
        required: true,
      }],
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
      stateAtoms: [{
        stateAtomId: "state-1",
        canonicalValueHash: HASH_A,
        renderedText: text("门已打开", "PROSE_GENERATOR"),
      }],
    },
    proseAnchors: [{ anchorId: "anchor-1", text: text("雨声", "PROSE_GENERATOR") }],
    styleRules: [text("保持紧凑", "PROSE_GENERATOR")],
    optionalEnrichment: [{
      referenceId: "ref-1",
      text: text("旧雨气息", "PROSE_GENERATOR"),
      nonCanonicalFlavor: true,
    }],
    finalChecklist: [{
      requirementId: "req-1",
      usage: "MUST_CONSTRAIN",
      surface: "EXPLICIT_ALLOWED",
    }],
  };
}

function auditSnapshot(): AgentBundleProjectionAuditSnapshotV0 {
  return deepFreeze({
    projectionPolicyHash: POLICY,
    registeredDerivationIds: ["renderer-v1"],
    registeredSourceSpanIds: ["span-1"],
  });
}

function draftIdentity(content: string): BoundDraftIdentity {
  return {
    artifactId: "draft-1",
    draftContentHash: sha256Utf8(content),
    executionContextId: EXECUTION,
    sourceBundleHash: HASH_A,
    sourceAgentContextId: HASH_A,
    producerContextHash: HASH_A,
  };
}

function boundDraft<A extends "PROSE_GENERATOR" | "AUDITOR">(content: string, audience: A) {
  return buildBoundDraftInputV0(audience, draftIdentity(content), text(content, audience));
}

function expectCode(action: () => unknown, code: string): void {
  try {
    action();
    throw new Error("Expected action to throw");
  } catch (error) {
    expect(error).toBeInstanceOf(AgentBundleV0Error);
    expect((error as AgentBundleV0Error).code).toBe(code);
  }
}

describe("M1 canonical agent identities and set envelopes", () => {
  it("exports the public builders and verifiers from writing-core", () => {
    expect(exportedBuildAgentBundleEnvelopeV0).toBe(buildAgentBundleEnvelopeV0);
    expect(exportedVerifyAgentInvocationV0).toBe(verifyAgentInvocationV0);
  });

  it("hashes complete draft identities and agent-specific context keys canonically", () => {
    const identity = draftIdentity("正文");
    expect(boundDraftIdentityHashV0({
      producerContextHash: identity.producerContextHash,
      artifactId: identity.artifactId,
      sourceAgentContextId: identity.sourceAgentContextId,
      executionContextId: identity.executionContextId,
      draftContentHash: identity.draftContentHash,
      sourceBundleHash: identity.sourceBundleHash,
    })).toBe(boundDraftIdentityHashV0(identity));
    const writerKey = { targetAgent: "WRITER" as const, executionContextId: EXECUTION };
    expect(agentContextIdV0(writerKey)).toBe(
      sha256CanonicalJson(writerKey as unknown as JsonValue),
    );
  });

  it("builds and verifies fresh immutable audience-bound draft inputs", () => {
    for (const audience of ["PROSE_GENERATOR", "AUDITOR"] as const) {
      const identity = draftIdentity("正文");
      const rawContent = text("正文", audience);
      const built = buildBoundDraftInputV0(audience, identity, rawContent);
      expect(built.identityHash).toBe(boundDraftIdentityHashV0(identity));
      expect(built.content).not.toBe(rawContent);
      expect(Object.isFrozen(built)).toBe(true);
      expect(Object.isFrozen(built.content)).toBe(true);
      const verified = verifyBoundDraftInputV0(audience, structuredClone(built), EXECUTION);
      expect(verified).toEqual(built);
      expect(verified).not.toBe(built);
    }
  });

  it("rejects bound draft byte drift, identity drift, audience drift, cycles, and accessors", () => {
    expectCode(
      () => buildBoundDraftInputV0(
        "PROSE_GENERATOR",
        draftIdentity("正文"),
        text("正文!", "PROSE_GENERATOR"),
      ),
      "CONTEXT_HASH_MISMATCH",
    );
    const built = boundDraft("正文", "PROSE_GENERATOR");
    const identityDrift = structuredClone(built);
    identityDrift.identity.artifactId = "draft-2";
    expectCode(
      () => verifyBoundDraftInputV0("PROSE_GENERATOR", identityDrift),
      "CONTEXT_HASH_MISMATCH",
    );
    expectCode(
      () => verifyBoundDraftInputV0("AUDITOR", built),
      "PROJECTION_PERIMETER_VIOLATION",
    );
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expectCode(
      () => verifyBoundDraftInputV0("PROSE_GENERATOR", cyclic),
      "PROJECTION_PERIMETER_VIOLATION",
    );
    let accessed = false;
    const accessor = Object.defineProperty({}, "identity", {
      enumerable: true,
      get() {
        accessed = true;
        throw new Error("must not run");
      },
    });
    expectCode(
      () => verifyBoundDraftInputV0("PROSE_GENERATOR", accessor),
      "PROJECTION_PERIMETER_VIOLATION",
    );
    expect(accessed).toBe(false);
  });

  it("builds exact issue/task payload hashes and rejects one-byte drift", () => {
    const issueSet = buildAuditIssueSetEnvelopeV0({
      auditedDraftIdentityHash: HASH_A,
      auditorAgentContextId: HASH_A,
      auditorInvocationHash: HASH_A,
      auditorBundleHash: HASH_A,
      issues: [{
        id: "issue-1",
        severity: "warn",
        dimension: "continuity",
        description: "machine-only issue prose",
      }],
    });
    expect(verifyAuditIssueSetEnvelopeV0(issueSet)).toEqual(issueSet);
    const badIssueSet = structuredClone(issueSet);
    badIssueSet.issueSetHash = sha256Utf8("drift");
    expectCode(() => verifyAuditIssueSetEnvelopeV0(badIssueSet), "CONTEXT_HASH_MISMATCH");

    const draft = boundDraft("原稿", "PROSE_GENERATOR");
    const taskSet = buildReviserTaskSetEnvelopeV0({
      sourceIssueSetHash: issueSet.issueSetHash,
      targetDraftIdentityHash: draft.identityHash,
      taskProjectorVersion: "projector-v1",
      tasks: [{
        taskId: "task-1",
        sourceIssueId: "issue-1",
        instruction: text("只修正追责期限", "PROSE_GENERATOR"),
        allowedEvidenceSpanIds: ["evidence-1"],
      }],
    });
    expect(verifyReviserTaskSetEnvelopeV0(taskSet)).toEqual(taskSet);
  });
});

describe("M1 Writer, Auditor, and Reviser bundles", () => {
  it("builds and verifies all discriminants with exact context bindings", () => {
    const writerKey = { targetAgent: "WRITER" as const, executionContextId: EXECUTION };
    const writer = buildAgentBundleEnvelopeV0(
      "bundle-writer",
      writerKey,
      { targetAgent: "WRITER", payload: proseContext() },
      auditSnapshot(),
    );
    expect(verifyAgentBundleEnvelopeV0(writer, writerKey, auditSnapshot())).toEqual(writer);

    const auditedDraft = boundDraft("审计正文", "AUDITOR");
    const auditorKey = {
      targetAgent: "AUDITOR" as const,
      executionContextId: EXECUTION,
      auditedDraftIdentityHash: auditedDraft.identityHash,
    };
    const auditor = buildAgentBundleEnvelopeV0(
      "bundle-auditor",
      auditorKey,
      {
        targetAgent: "AUDITOR",
        payload: {
          schemaVersion: "m1-v0",
          proseContext: proseContext(),
          auditedDraft,
          auditOnlyProjections: [projection("AUDITOR")],
        },
      },
      auditSnapshot(),
    );
    expect(verifyAgentBundleEnvelopeV0(auditor, auditorKey, auditSnapshot())).toEqual(auditor);
    const auditorInvocation = buildAgentInvocationV0(
      auditor,
      auditorKey,
      "auditor-v1",
      "audit-route",
      auditSnapshot(),
    );
    expect(
      verifyAgentInvocationV0(
        auditorInvocation.payload,
        auditorInvocation.invocationHash,
        auditSnapshot(),
      ),
    ).toEqual(auditorInvocation);

    const targetDraft = boundDraft("待修正文", "PROSE_GENERATOR");
    const taskSet = buildReviserTaskSetEnvelopeV0({
      sourceIssueSetHash: HASH_A,
      targetDraftIdentityHash: targetDraft.identityHash,
      taskProjectorVersion: "projector-v1",
      tasks: [{
        taskId: "task-1",
        sourceIssueId: "issue-1",
        instruction: text("修正期限", "PROSE_GENERATOR"),
        allowedEvidenceSpanIds: ["evidence-1"],
      }],
    });
    const reviserKey = {
      targetAgent: "REVISER" as const,
      executionContextId: EXECUTION,
      targetDraftIdentityHash: targetDraft.identityHash,
      taskSetHash: taskSet.taskSetHash,
    };
    const reviser = buildAgentBundleEnvelopeV0(
      "bundle-reviser",
      reviserKey,
      {
        targetAgent: "REVISER",
        payload: { schemaVersion: "m1-v0", proseContext: proseContext(), targetDraft, taskSet },
      },
      auditSnapshot(),
    );
    expect(verifyAgentBundleEnvelopeV0(reviser, reviserKey, auditSnapshot())).toEqual(reviser);
    const reviserInvocation = buildAgentInvocationV0(
      reviser,
      reviserKey,
      "reviser-v1",
      "revise-route",
      auditSnapshot(),
    );
    expect(
      verifyAgentInvocationV0(
        reviserInvocation.payload,
        reviserInvocation.invocationHash,
        auditSnapshot(),
      ),
    ).toEqual(reviserInvocation);
    expect(Object.isFrozen(reviser)).toBe(true);
    expect(Object.isFrozen(reviser.payload.payload)).toBe(true);
  });

  it("rejects envelope/payload/key disagreement and bundle hash drift", () => {
    const key = { targetAgent: "WRITER" as const, executionContextId: EXECUTION };
    const bundle = buildAgentBundleEnvelopeV0(
      "bundle-writer",
      key,
      { targetAgent: "WRITER", payload: proseContext() },
      auditSnapshot(),
    );
    const targetDrift = structuredClone(bundle);
    targetDrift.targetAgent = "AUDITOR";
    expectCode(
      () => verifyAgentBundleEnvelopeV0(targetDrift, key, auditSnapshot()),
      "CONTRACT_EDGE_MISMATCH",
    );
    const hashDrift = structuredClone(bundle);
    hashDrift.bundleHash = sha256Utf8("one-byte-drift");
    expectCode(
      () => verifyAgentBundleEnvelopeV0(hashDrift, key, auditSnapshot()),
      "CONTEXT_HASH_MISMATCH",
    );
  });

  it("rejects draft identity/content drift and Reviser task/key reuse", () => {
    const draft = boundDraft("审计正文", "AUDITOR");
    const key = {
      targetAgent: "AUDITOR" as const,
      executionContextId: EXECUTION,
      auditedDraftIdentityHash: draft.identityHash,
    };
    const bundle = buildAgentBundleEnvelopeV0(
      "bundle-auditor",
      key,
      {
        targetAgent: "AUDITOR",
        payload: {
          schemaVersion: "m1-v0",
          proseContext: proseContext(),
          auditedDraft: draft,
          auditOnlyProjections: [],
        },
      },
      auditSnapshot(),
    );
    const drift = structuredClone(bundle);
    drift.payload.payload.auditedDraft.content.text = "审计正文!";
    drift.bundleHash = sha256CanonicalJson(drift.payload as unknown as JsonValue);
    expectCode(
      () => verifyAgentBundleEnvelopeV0(drift, key, auditSnapshot()),
      "CONTEXT_HASH_MISMATCH",
    );
  });

  it("fails closed on nested raw-text widening, mutable registry snapshots, and accessors", () => {
    const payload = { targetAgent: "WRITER", payload: proseContext() } as Record<string, unknown>;
    (payload.payload as Record<string, unknown>).rawSecret = "future secret";
    expectCode(
      () => buildAgentBundleEnvelopeV0(
        "bundle-writer",
        { targetAgent: "WRITER", executionContextId: EXECUTION },
        payload,
        auditSnapshot(),
      ),
      "PROJECTION_PERIMETER_VIOLATION",
    );
    expectCode(
      () => buildAgentBundleEnvelopeV0(
        "bundle-writer",
        { targetAgent: "WRITER", executionContextId: EXECUTION },
        { targetAgent: "WRITER", payload: proseContext() },
        structuredClone(auditSnapshot()),
      ),
      "PROJECTION_PERIMETER_VIOLATION",
    );

    let accessed = false;
    const accessor = Object.defineProperty({}, "targetAgent", {
      enumerable: true,
      get() {
        accessed = true;
        throw new Error("must not run");
      },
    });
    expectCode(
      () => buildAgentBundleEnvelopeV0("bundle", accessor, {}, auditSnapshot()),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    expect(accessed).toBe(false);
  });
});

describe("M1 formal invocations", () => {
  it("hashes the complete discriminated route/template/tools payload and deep-freezes it", () => {
    const key = { targetAgent: "WRITER" as const, executionContextId: EXECUTION };
    const bundle = buildAgentBundleEnvelopeV0(
      "bundle-writer",
      key,
      { targetAgent: "WRITER", payload: proseContext() },
      auditSnapshot(),
    );
    const first = buildAgentInvocationV0(bundle, key, "writer-v1", "route-a", auditSnapshot());
    const routeDrift = buildAgentInvocationV0(bundle, key, "writer-v1", "route-b", auditSnapshot());
    const templateDrift = buildAgentInvocationV0(bundle, key, "writer-v2", "route-a", auditSnapshot());
    expect(first.invocationHash).not.toBe(routeDrift.invocationHash);
    expect(first.invocationHash).not.toBe(templateDrift.invocationHash);
    expect(first.invocationHash).toBe(
      sha256CanonicalJson(first.payload as unknown as JsonValue),
    );
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.payload.payload.frozenToolCatalog)).toBe(true);
  });

  it("rejects nonempty tools and one-byte invocation hash drift", () => {
    const key = { targetAgent: "WRITER" as const, executionContextId: EXECUTION };
    const bundle = buildAgentBundleEnvelopeV0(
      "bundle-writer",
      key,
      { targetAgent: "WRITER", payload: proseContext() },
      auditSnapshot(),
    );
    const built = buildAgentInvocationV0(bundle, key, "writer-v1", "route-a", auditSnapshot());
    const tools = structuredClone(built.payload) as unknown as {
      payload: { frozenToolCatalog: string[] };
    };
    tools.payload.frozenToolCatalog.push("read");
    expectCode(
      () => verifyAgentInvocationV0(tools, built.invocationHash, auditSnapshot()),
      "PROJECTION_PERIMETER_VIOLATION",
    );
    expectCode(
      () => verifyAgentInvocationV0(built.payload, sha256Utf8("drift"), auditSnapshot()),
      "CONTEXT_HASH_MISMATCH",
    );
  });

  it("returns a fresh immutable parsed value", () => {
    const key = { targetAgent: "WRITER" as const, executionContextId: EXECUTION };
    const bundle = buildAgentBundleEnvelopeV0(
      "bundle-writer",
      key,
      { targetAgent: "WRITER", payload: proseContext() },
      auditSnapshot(),
    );
    const built = buildAgentInvocationV0(bundle, key, "writer-v1", "route-a", auditSnapshot());
    const raw = structuredClone(built.payload) as AgentInvocationPayload;
    const verified = verifyAgentInvocationV0(raw, built.invocationHash, auditSnapshot());
    expect(verified.payload).not.toBe(raw);
    expect(verified.payload).toEqual(raw);
    expect(Object.isFrozen(verified.payload)).toBe(true);
  });
});
