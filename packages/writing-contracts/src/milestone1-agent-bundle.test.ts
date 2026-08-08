import { describe, expect, it } from "vitest";

import {
  AgentBundleEnvelopeSchema,
  AgentContextKeySchema,
  AgentInvocationPayloadSchema,
  AgentMachineTokenRegistryV0Schema,
  AuditIssueSetPayloadSchema,
  AuditorBundlePayloadSchema,
  BoundDraftIdentitySchema,
  OpaqueMachineTokenSchema,
  ProseGeneratorContextPayloadSchema,
  ReviserBundlePayloadSchema,
  ReviserTaskSetPayloadSchema,
  WriterChapterProjectionSchema,
  validateAgentMachineTokensV0,
  type AgentConstraintProjection,
  type AgentMachineTokenRegistryV0,
  type ProjectedText,
  type ProseGeneratorContextPayload,
} from "./index.js";

const HASH_A = `sha256:${"a".repeat(64)}`;

function tokenRegistry(
  overrides: Partial<AgentMachineTokenRegistryV0> = {},
): AgentMachineTokenRegistryV0 {
  return {
    schemaVersion: [], beatId: [], scopeId: [], stateAtomId: [], anchorId: [],
    referenceId: [], requirementId: [], atomId: [], entityId: [], claimSchemaId: [],
    hintId: [], storyEventId: [], sourceSpanId: [], derivationId: [],
    countingPolicyVersion: [], artifactId: [], taskId: [], issueId: [],
    evidenceSpanId: [], taskProjectorVersion: [], bundleId: [],
    promptTemplateVersion: [], modelRoute: [], ...overrides,
  };
}

function text(value: string): ProjectedText<"PROSE_GENERATOR"> {
  return {
    text: value,
    sourceSpanIds: ["span-1"],
    projectionPolicyHash: HASH_A,
    targetAudience: "PROSE_GENERATOR",
    derivationId: "renderer-v1",
  };
}

function projection(
  usage: "MUST_CONSTRAIN" | "MUST_SURFACE",
  surface: "EXPLICIT_ALLOWED" | "HINT_ONLY",
): AgentConstraintProjection<"PROSE_GENERATOR"> {
  return {
    atomRef: { kind: "FACT", factId: `${usage}-${surface}`, revision: 0 },
    projectionAudience: "PROSE_GENERATOR",
    usage,
    writerView: "FULL_VALUE",
    surface,
    surfaceEvidence: usage === "MUST_SURFACE" && surface === "EXPLICIT_ALLOWED"
      ? { kind: "EXPLICIT_CLAIM", claimSchemaId: "claim-v1" }
      : usage === "MUST_SURFACE"
        ? { kind: "APPROVED_HINT", allowedHintIds: ["hint-1"] }
        : { kind: "NONE" },
    knowledgeByScope: [],
    modelPayload: {
      entityLabel: text("林烬"),
      predicate: text("追责期限"),
      value: text("七日"),
      instruction: text("追责期限必须为七日"),
    },
    ...(surface === "HINT_ONLY" ? { allowedHintIds: ["hint-1"] as [string] } : {}),
  };
}

function proseContext(): ProseGeneratorContextPayload {
  return {
    schemaVersion: "m1-v0",
    projectionPolicyHash: HASH_A,
    chapter: {
      writerObjective: text("完成追责场景"),
      writerBeats: [{ beatId: "beat-1", instruction: text("推开门"), required: true }],
      narrativeFunctions: ["ESCALATION"],
      focalization: {
        mode: "SINGLE",
        scopeIds: ["pov-1"],
        instruction: text("限制在林烬视角"),
      },
      length: {
        target: 2_000,
        minAcceptable: 1_700,
        metric: "CJK_CONTENT_CHARS",
        includePunctuation: false,
        countingPolicyVersion: "cjk-v1",
      },
    },
    canonicalConstraints: [projection("MUST_CONSTRAIN", "EXPLICIT_ALLOWED")],
    allowedToState: [projection("MUST_SURFACE", "EXPLICIT_ALLOWED")],
    hintOnly: [projection("MUST_SURFACE", "HINT_ONLY")],
    forbiddenSurfaceClaims: [text("不得说出未来秘密")],
    continuity: {
      stateAtoms: [{ stateAtomId: "state-1", canonicalValueHash: HASH_A, renderedText: text("门已打开") }],
    },
    proseAnchors: [{ anchorId: "anchor-1", text: text("雨声灌进屋里") }],
    styleRules: [text("句子保持紧凑")],
    optionalEnrichment: [{ referenceId: "ref-1", text: text("旧雨气息"), nonCanonicalFlavor: true }],
    finalChecklist: [{
      requirementId: "req-1",
      usage: "MUST_SURFACE",
      surface: "EXPLICIT_ALLOWED",
    }],
  };
}

describe("M1 agent bundle contract shapes", () => {
  it("accepts the exact prose-context collections and rejects extra raw prose", () => {
    expect(ProseGeneratorContextPayloadSchema.safeParse(proseContext()).success).toBe(true);
    expect(ProseGeneratorContextPayloadSchema.safeParse({
      ...proseContext(),
      optionalEnrichment: [{ ...proseContext().optionalEnrichment[0]!, rawExcerpt: "secret" }],
    }).success).toBe(false);
    expect(ProseGeneratorContextPayloadSchema.safeParse({
      ...proseContext(),
      optionalEnrichment: [projection("MUST_CONSTRAIN", "EXPLICIT_ALLOWED")],
    }).success).toBe(false);
  });

  it("enforces collection categories, unique effective atom keys, IDs, audience, and policy", () => {
    const wrongCategory = proseContext();
    wrongCategory.allowedToState[0]!.usage = "MUST_CONSTRAIN";
    expect(ProseGeneratorContextPayloadSchema.safeParse(wrongCategory).success).toBe(false);

    const duplicateAtom = proseContext();
    duplicateAtom.hintOnly[0]!.atomRef = duplicateAtom.allowedToState[0]!.atomRef;
    expect(ProseGeneratorContextPayloadSchema.safeParse(duplicateAtom).success).toBe(false);

    const duplicateChecklist = proseContext();
    duplicateChecklist.finalChecklist.push({ ...duplicateChecklist.finalChecklist[0]! });
    expect(ProseGeneratorContextPayloadSchema.safeParse(duplicateChecklist).success).toBe(false);

    const wrongPolicy = proseContext();
    wrongPolicy.chapter.writerObjective.projectionPolicyHash = `sha256:${"b".repeat(64)}`;
    expect(ProseGeneratorContextPayloadSchema.safeParse(wrongPolicy).success).toBe(false);
  });

  it("requires resolvable beat/focalization references", () => {
    const chapter = proseContext().chapter;
    chapter.writerBeats[0]!.orderAfter = ["missing"];
    chapter.writerBeats[0]!.focalizationScopeId = "missing";
    expect(WriterChapterProjectionSchema.safeParse(chapter).success).toBe(false);
  });

  it("defines exact bound identity and discriminated agent keys", () => {
    const identity = {
      artifactId: "draft-1",
      draftContentHash: HASH_A,
      executionContextId: HASH_A,
      sourceBundleHash: HASH_A,
      sourceAgentContextId: HASH_A,
      producerContextHash: HASH_A,
    };
    expect(BoundDraftIdentitySchema.safeParse(identity).success).toBe(true);
    expect(BoundDraftIdentitySchema.safeParse({ ...identity, parentDraftHash: HASH_A }).success).toBe(false);
    expect(AgentContextKeySchema.safeParse({ targetAgent: "WRITER", executionContextId: HASH_A }).success).toBe(true);
    expect(AgentContextKeySchema.safeParse({
      targetAgent: "AUDITOR",
      executionContextId: HASH_A,
    }).success).toBe(false);
    expect(AgentContextKeySchema.safeParse({
      targetAgent: "REVISER",
      executionContextId: HASH_A,
      targetDraftIdentityHash: HASH_A,
      taskSetHash: HASH_A,
    }).success).toBe(true);
  });

  it("keeps machine audit issues strict and projected reviser tasks nonempty/unique", () => {
    const issue = {
      id: "issue-1",
      severity: "warn",
      dimension: "continuity",
      description: "machine-side raw issue prose",
    };
    expect(AuditIssueSetPayloadSchema.safeParse({
      auditedDraftIdentityHash: HASH_A,
      auditorAgentContextId: HASH_A,
      auditorInvocationHash: HASH_A,
      auditorBundleHash: HASH_A,
      issues: [issue],
    }).success).toBe(true);
    expect(AuditIssueSetPayloadSchema.safeParse({
      auditedDraftIdentityHash: HASH_A,
      auditorAgentContextId: HASH_A,
      auditorInvocationHash: HASH_A,
      auditorBundleHash: HASH_A,
      issues: [{ ...issue, hidden: "not allowed" }],
    }).success).toBe(false);
    expect(AuditIssueSetPayloadSchema.safeParse({
      auditedDraftIdentityHash: HASH_A,
      auditorAgentContextId: HASH_A,
      auditorInvocationHash: HASH_A,
      auditorBundleHash: HASH_A,
      issues: [{
        ...issue,
        continuityPatchContext: {
          reviewId: "review-1",
          sourceIssueId: "issue-1",
          bridgeIssueId: "bridge-1",
          kind: "direct_contradiction",
          title: "title",
          description: "description",
          suggestedAction: "action",
          evidence: [],
          relatedFactIds: [],
          relatedHookIds: [],
          recalledFactExcerpts: [],
          tokenHints: [],
        },
      }],
    }).success).toBe(true);
    expect(AuditIssueSetPayloadSchema.safeParse({
      auditedDraftIdentityHash: HASH_A,
      auditorAgentContextId: HASH_A,
      auditorInvocationHash: HASH_A,
      auditorBundleHash: HASH_A,
      issues: [{
        ...issue,
        anchor: { matchQuality: "exact", rawNestedField: "must-not-be-stripped" },
      }],
    }).success).toBe(false);
    expect(AuditIssueSetPayloadSchema.safeParse({
      auditedDraftIdentityHash: HASH_A,
      auditorAgentContextId: HASH_A,
      auditorInvocationHash: HASH_A,
      auditorBundleHash: HASH_A,
      issues: [{
        ...issue,
        continuityPatchContext: {
          reviewId: "review-1",
          sourceIssueId: "issue-1",
          bridgeIssueId: "bridge-1",
          kind: "direct_contradiction",
          title: "title",
          description: "description",
          suggestedAction: "action",
        },
      }],
    }).success).toBe(false);
    expect(AuditIssueSetPayloadSchema.safeParse({
      auditedDraftIdentityHash: HASH_A,
      auditorAgentContextId: HASH_A,
      auditorInvocationHash: HASH_A,
      auditorBundleHash: HASH_A,
      issues: [issue, { ...issue }],
    }).success).toBe(false);
    expect(ReviserTaskSetPayloadSchema.safeParse({
      sourceIssueSetHash: HASH_A,
      targetDraftIdentityHash: HASH_A,
      taskProjectorVersion: "projector-v1",
      tasks: [],
    }).success).toBe(false);
    const task = {
      taskId: "task-1",
      sourceIssueId: "issue-1",
      instruction: text("修正期限"),
      allowedEvidenceSpanIds: ["span-1"],
    };
    expect(ReviserTaskSetPayloadSchema.safeParse({
      sourceIssueSetHash: HASH_A,
      targetDraftIdentityHash: HASH_A,
      taskProjectorVersion: "projector-v1",
      tasks: [task, { ...task, sourceIssueId: "issue-2" }],
    }).success).toBe(false);
  });

  it("keeps Auditor prose and audit-only audiences separate", () => {
    const context = proseContext();
    const auditorText = {
      ...text("审计正文"),
      targetAudience: "AUDITOR" as const,
    };
    const identity = {
      artifactId: "draft-1",
      draftContentHash: HASH_A,
      executionContextId: HASH_A,
      sourceBundleHash: HASH_A,
      sourceAgentContextId: HASH_A,
      producerContextHash: HASH_A,
    };
    const bundle = {
      schemaVersion: "m1-v0",
      proseContext: context,
      auditedDraft: { identityHash: HASH_A, identity, content: auditorText },
      auditOnlyProjections: [],
    };
    expect(AuditorBundlePayloadSchema.safeParse(bundle).success).toBe(true);
    expect(AuditorBundlePayloadSchema.safeParse({
      ...bundle,
      auditedDraft: { ...bundle.auditedDraft, content: text("wrong audience") },
    }).success).toBe(false);
  });

  it("requires envelope target agreement and exact empty invocation tools", () => {
    const payload = { targetAgent: "WRITER" as const, payload: proseContext() };
    expect(AgentBundleEnvelopeSchema.safeParse({
      bundleId: "bundle-1",
      executionContextId: HASH_A,
      agentContextId: HASH_A,
      targetAgent: "AUDITOR",
      bundleHash: HASH_A,
      payload,
    }).success).toBe(false);
    const invocation = {
      targetAgent: "WRITER",
      payload: {
        bundlePayload: proseContext(),
        frozenToolCatalog: [],
        promptTemplateVersion: "writer-v1",
        modelRoute: "route-a",
      },
    };
    expect(AgentInvocationPayloadSchema.safeParse(invocation).success).toBe(true);
    expect(AgentInvocationPayloadSchema.safeParse({
      ...invocation,
      payload: { ...invocation.payload, frozenToolCatalog: ["tool"] },
    }).success).toBe(false);
  });

  it("rejects prose injected into every known formal-bundle machine string leaf", () => {
    const identity = {
      artifactId: "draft-1",
      draftContentHash: HASH_A,
      executionContextId: HASH_A,
      sourceBundleHash: HASH_A,
      sourceAgentContextId: HASH_A,
      producerContextHash: HASH_A,
    };
    const proseDraft = { identityHash: HASH_A, identity, content: text("待修正文") };
    const auditorDraft = {
      identityHash: HASH_A,
      identity,
      content: { ...text("审计正文"), targetAudience: "AUDITOR" as const },
    };
    const taskSet = {
      taskSetHash: HASH_A,
      payload: {
        sourceIssueSetHash: HASH_A,
        targetDraftIdentityHash: HASH_A,
        taskProjectorVersion: "projector-v1",
        tasks: [{
          taskId: "task-1",
          sourceIssueId: "issue-1",
          instruction: text("修正期限"),
          allowedEvidenceSpanIds: ["span-1"],
        }],
      },
    };
    const cases = [
      [ProseGeneratorContextPayloadSchema, proseContext()],
      [ReviserBundlePayloadSchema, {
        schemaVersion: "m1-v0",
        proseContext: proseContext(),
        targetDraft: proseDraft,
        taskSet,
      }],
      [AuditorBundlePayloadSchema, {
        schemaVersion: "m1-v0",
        proseContext: proseContext(),
        auditedDraft: auditorDraft,
        auditOnlyProjections: [],
      }],
    ] as const;

    function machineStringPaths(value: unknown, path: (string | number)[] = []): (string | number)[][] {
      if (value === null || typeof value !== "object") return [];
      if (Array.isArray(value)) {
        return value.flatMap((entry, index) => machineStringPaths(entry, [...path, index]));
      }
      const record = value as Record<string, unknown>;
      const projectedText = record.targetAudience === "PROSE_GENERATOR" || record.targetAudience === "AUDITOR";
      return Object.entries(record).flatMap(([key, entry]) => {
        if (typeof entry === "string") {
          return projectedText && key === "text" ? [] : [[...path, key]];
        }
        return machineStringPaths(entry, [...path, key]);
      });
    }

    for (const [schema, value] of cases) {
      expect(schema.safeParse(value).success).toBe(true);
      const paths = machineStringPaths(value);
      expect(paths.length).toBeGreaterThan(10);
      for (const path of paths) {
        const mutated = structuredClone(value) as unknown;
        let target = mutated as Record<string | number, unknown>;
        for (const segment of path.slice(0, -1)) {
          target = target[segment] as Record<string | number, unknown>;
        }
        target[path[path.length - 1]!] = "raw future secret: culprit is X";
        expect(schema.safeParse(mutated).success, path.join(".")).toBe(false);
      }
    }
  });

  it("requires field-aware token authority beyond opaque-token syntax and fails closed", () => {
    const unknown = "future-secret-culprit-is-X";
    expect(OpaqueMachineTokenSchema.safeParse(unknown).success).toBe(true);
    const registry = tokenRegistry({ anchorId: ["anchor-1"] });
    expect(AgentMachineTokenRegistryV0Schema.safeParse(registry).success).toBe(true);
    expect(validateAgentMachineTokensV0({ anchorId: "anchor-1" }, registry)).toBe(true);
    expect(validateAgentMachineTokensV0({ anchorId: unknown }, registry)).toBe(false);

    const cycle: Record<string, unknown> = {};
    cycle.anchorId = "anchor-1";
    cycle.self = cycle;
    expect(validateAgentMachineTokensV0(cycle, registry)).toBe(false);

    let accessed = false;
    const accessor = Object.defineProperty({}, "anchorId", {
      enumerable: true,
      get() { accessed = true; return "anchor-1"; },
    });
    expect(validateAgentMachineTokensV0(accessor, registry)).toBe(false);
    expect(accessed).toBe(false);
    const registryAccessor = Object.defineProperty({ ...registry }, "anchorId", {
      enumerable: true,
      get() { accessed = true; return ["anchor-1"]; },
    }) as AgentMachineTokenRegistryV0;
    expect(validateAgentMachineTokensV0({ anchorId: "anchor-1" }, registryAccessor)).toBe(false);
    expect(accessed).toBe(false);
    expect(validateAgentMachineTokensV0(
      { anchorId: Array.from({ length: 10_001 }, () => "anchor-1") },
      registry,
    )).toBe(false);
  });

  it("covers beat, invocation, and every known context token field without cross-field authority", () => {
    const registry = tokenRegistry({
      schemaVersion: ["m1-v0"],
      beatId: ["beat-1"],
      scopeId: ["pov-1"],
      stateAtomId: ["state-1"],
      anchorId: ["anchor-1"],
      referenceId: ["ref-1"],
      requirementId: ["req-1"],
      atomId: [
        "MUST_CONSTRAIN-EXPLICIT_ALLOWED",
        "MUST_SURFACE-EXPLICIT_ALLOWED",
        "MUST_SURFACE-HINT_ONLY",
      ],
      claimSchemaId: ["claim-v1"],
      hintId: ["hint-1"],
      sourceSpanId: ["span-1"],
      derivationId: ["renderer-v1"],
      countingPolicyVersion: ["cjk-v1"],
      promptTemplateVersion: ["writer-v1"],
      modelRoute: ["route-a"],
    });
    expect(validateAgentMachineTokensV0(proseContext(), registry)).toBe(true);
    expect(validateAgentMachineTokensV0({ beatIds: ["beat-1"] }, registry)).toBe(true);
    expect(validateAgentMachineTokensV0({
      promptTemplateVersion: "writer-v1",
      modelRoute: "route-a",
    }, registry)).toBe(true);
    expect(validateAgentMachineTokensV0({ beatIds: ["future-secret-culprit-is-X"] }, registry)).toBe(false);
    expect(validateAgentMachineTokensV0({
      promptTemplateVersion: "future-secret-culprit-is-X",
      modelRoute: "route-a",
    }, registry)).toBe(false);
    expect(validateAgentMachineTokensV0(
      { anchorId: "ref-1" },
      tokenRegistry({ referenceId: ["ref-1"] }),
    )).toBe(false);
    expect(validateAgentMachineTokensV0(
      { futureMachineField: "future-secret-culprit-is-X" },
      registry,
    )).toBe(false);
    expect(validateAgentMachineTokensV0({ kind: "future-secret-culprit-is-X" }, registry)).toBe(false);
    expect(validateAgentMachineTokensV0({ executionContextId: "sha256:not-a-hash" }, registry)).toBe(false);
  });

  it("exempts text only for exact descriptor-safe ProjectedText objects", () => {
    const registry = tokenRegistry({
      sourceSpanId: ["span-1"],
      derivationId: ["renderer-v1"],
    });
    const proseGenerator = text("合法正文");
    const auditor = { ...text("合法审计正文"), targetAudience: "AUDITOR" as const };
    expect(validateAgentMachineTokensV0(proseGenerator, registry)).toBe(true);
    expect(validateAgentMachineTokensV0(auditor, registry)).toBe(true);
    expect(validateAgentMachineTokensV0({ nested: [proseGenerator, auditor] }, registry)).toBe(true);

    for (const targetAudience of ["PROSE_GENERATOR", "AUDITOR"] as const) {
      expect(validateAgentMachineTokensV0({
        targetAudience,
        text: "future secret: culprit is X",
      }, registry)).toBe(false);
      expect(validateAgentMachineTokensV0({
        ...text("future secret: culprit is X"),
        targetAudience,
        rawFutureField: "future-secret-culprit-is-X",
      }, registry)).toBe(false);
    }
    const missingDerivation = structuredClone(proseGenerator) as Partial<ProjectedText<"PROSE_GENERATOR">>;
    delete missingDerivation.derivationId;
    expect(validateAgentMachineTokensV0(missingDerivation, registry)).toBe(false);

    let getterCalls = 0;
    const accessor = Object.defineProperty(
      { text: "future secret: culprit is X" },
      "targetAudience",
      {
        enumerable: true,
        get() {
          getterCalls += 1;
          return "AUDITOR";
        },
      },
    );
    expect(validateAgentMachineTokensV0(accessor, registry)).toBe(false);
    expect(getterCalls).toBe(0);

    expect(validateAgentMachineTokensV0({
      nested: Array.from({ length: 10_001 }, () => proseGenerator),
    }, registry)).toBe(false);
  });
});
