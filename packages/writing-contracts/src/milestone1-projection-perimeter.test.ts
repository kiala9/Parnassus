import { describe, expect, it } from "vitest";

import {
  AgentConstraintProjectionSchema,
  AuditorAgentConstraintProjectionSchema,
  KnowledgeProjectionSchema,
  MODEL_VISIBLE_AUDIT_MAX_DEPTH,
  ProjectedTextSchema,
  ProjectionAudienceSchema,
  ProseGeneratorAgentConstraintProjectionSchema,
  SafeHintV0Schema,
  SurfaceEvidenceRequirementSchema,
  aggregateEffectiveProjectionsV0,
  auditModelVisibleLeavesV0,
  compareSurfaceInformationOrder,
  compareWriterViewInformationOrder,
  createProjectionPerimeterWorkCounterV0,
  projectionIdentityKeyV0,
  validateProjectionRegistryCoverageV0,
  validateAgentConstraintProjectionV0,
  type AgentConstraintProjection,
  type ProjectedText,
} from "./milestone1-projection-perimeter.js";

const HASH_A = `sha256:${"a".repeat(64)}`;
const HASH_B = `sha256:${"b".repeat(64)}`;

function text<A extends "PROSE_GENERATOR" | "AUDITOR">(
  value: string,
  audience: A,
  sourceSpanIds: [string, ...string[]] = ["span-1"],
): ProjectedText<A> {
  return {
    text: value,
    sourceSpanIds,
    projectionPolicyHash: HASH_A,
    targetAudience: audience,
    derivationId: "renderer-v1",
  };
}

function projection<A extends "PROSE_GENERATOR" | "AUDITOR">(
  audience: A,
  overrides: Partial<AgentConstraintProjection<A>> = {},
): AgentConstraintProjection<A> {
  return {
    atomRef: { kind: "FACT", factId: "fact-1", revision: 2 },
    entityId: "entity-1",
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
      instruction: text("追责期限必须为七日", audience),
    },
    forbiddenClaims: [text("三日追责", audience)],
    closedWorld: true,
    ...overrides,
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

function coverageInput() {
  return {
    validationCoverage: {
      supportedPredicateSchemas: ["duration@1"],
      supportedRuleOperators: ["EQ"],
      supportedRuleSubjectKinds: ["ENTITY"],
      supportedBindingSchemaVersions: ["binding-v1"],
      supportedClaimTypes: ["duration-claim@1"],
      validatorSetVersion: "validators-v1",
    },
    requirements: {
      predicateSchemas: ["duration@1"],
      ruleOperators: ["EQ"],
      ruleSubjectKinds: ["ENTITY"],
      bindingSchemaVersions: ["binding-v1"],
      claimTypes: ["duration-claim@1"],
      rendererIds: ["duration-renderer-v1"],
      derivationIds: ["renderer-v1"],
      sourceSpanIds: ["span-1"],
    },
    registry: {
      rendererIds: ["duration-renderer-v1"],
      derivationIds: ["renderer-v1"],
      sourceSpanIds: ["span-1"],
    },
  };
}

describe("M1 projected-text contracts", () => {
  it("accepts exactly the two target audiences and strict audience-bound text", () => {
    expect(ProjectionAudienceSchema.options).toEqual(["PROSE_GENERATOR", "AUDITOR"]);
    expect(ProjectedTextSchema.safeParse(text("七日", "PROSE_GENERATOR")).success).toBe(true);
    expect(ProjectedTextSchema.safeParse(text("七日", "AUDITOR")).success).toBe(true);
    expect(ProjectedTextSchema.safeParse({ ...text("七日", "AUDITOR"), extra: true }).success).toBe(false);
  });

  it("rejects blank text/derivation, malformed hashes, empty or duplicate spans", () => {
    for (const candidate of [
      { ...text("七日", "PROSE_GENERATOR"), text: "  " },
      { ...text("七日", "PROSE_GENERATOR"), derivationId: "" },
      { ...text("七日", "PROSE_GENERATOR"), projectionPolicyHash: HASH_A.toUpperCase() },
      { ...text("七日", "PROSE_GENERATOR"), sourceSpanIds: [] },
      { ...text("七日", "PROSE_GENERATOR"), sourceSpanIds: ["s", "s"] },
    ]) {
      expect(ProjectedTextSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it("preserves model-visible text bytes and never trims opaque identities", () => {
    const paddedText = text("  七日追责\n", "PROSE_GENERATOR");
    const parsed = ProjectedTextSchema.parse(paddedText);
    expect(parsed.text).toBe("  七日追责\n");

    for (const candidate of [
      { ...text("七日", "PROSE_GENERATOR"), derivationId: " renderer-v1" },
      { ...text("七日", "PROSE_GENERATOR"), derivationId: "renderer-v1 " },
      { ...text("七日", "PROSE_GENERATOR"), sourceSpanIds: [" span-1"] },
      { ...text("七日", "PROSE_GENERATOR"), sourceSpanIds: ["span-1 "] },
    ]) {
      expect(ProjectedTextSchema.safeParse(candidate).success).toBe(false);
    }

    const paddedAtom = projection("PROSE_GENERATOR", {
      atomRef: { kind: "FACT", factId: " fact-1", revision: 2 },
    });
    expect(validateAgentConstraintProjectionV0(paddedAtom).valid).toBe(false);
  });

  it("requires BELIEVES_FALSE projected values and omits them for other states", () => {
    const common = {
      focalizerId: "pov-1",
      beatIds: ["beat-1"],
      atStoryEventId: "event-1",
    };
    expect(KnowledgeProjectionSchema.safeParse({
      ...common,
      state: "BELIEVES_FALSE",
      believedValue: text("三日", "PROSE_GENERATOR"),
    }).success).toBe(true);
    expect(KnowledgeProjectionSchema.safeParse({ ...common, state: "BELIEVES_FALSE" }).success).toBe(false);
    expect(KnowledgeProjectionSchema.safeParse({
      ...common,
      state: "KNOWS",
      believedValue: text("七日", "PROSE_GENERATOR"),
    }).success).toBe(false);
    expect(KnowledgeProjectionSchema.safeParse({ ...common, state: "UNKNOWN", beatIds: ["b", "b"] }).success).toBe(false);
    expect(KnowledgeProjectionSchema.safeParse({
      ...common,
      state: "BELIEVES_FALSE",
      believedValue: "future-secret",
    }).success).toBe(false);
  });

  it("makes hint evidence nonempty/unique and forbids hint IDs on other variants", () => {
    expect(SurfaceEvidenceRequirementSchema.safeParse({
      kind: "APPROVED_HINT",
      allowedHintIds: ["hint-1"],
    }).success).toBe(true);
    expect(SurfaceEvidenceRequirementSchema.safeParse({
      kind: "APPROVED_HINT",
      allowedHintIds: [],
    }).success).toBe(false);
    expect(SurfaceEvidenceRequirementSchema.safeParse({
      kind: "NONE",
      allowedHintIds: ["hint-1"],
    }).success).toBe(false);
    expect(SurfaceEvidenceRequirementSchema.safeParse({
      kind: "EXPLICIT_CLAIM",
      claimSchemaId: "claim-1",
      allowedHintIds: ["hint-1"],
    }).success).toBe(false);
  });
});

describe("AgentConstraintProjection invariants", () => {
  it("accepts FULL, OPERATIONAL and value-less OPAQUE views", () => {
    expect(AgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR")).success).toBe(true);
    expect(AgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      writerView: "OPERATIONAL_ONLY",
      modelPayload: {
        entityLabel: text("林烬", "PROSE_GENERATOR"),
        predicate: text("追责期限", "PROSE_GENERATOR"),
        instruction: text("期限不可臆造", "PROSE_GENERATOR"),
      },
    })).success).toBe(true);
    expect(AgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      writerView: "OPAQUE_CONSTRAINT",
      modelPayload: {
        entityLabel: text("某人", "PROSE_GENERATOR"),
        predicate: text("未知约束", "PROSE_GENERATOR"),
        instruction: text("不得明确真实身份", "PROSE_GENERATOR"),
      },
    })).success).toBe(true);
    expect(AgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      modelPayload: {
        entityLabel: text("林烬", "PROSE_GENERATOR"),
        predicate: text("追责期限", "PROSE_GENERATOR"),
        instruction: text("期限不可臆造", "PROSE_GENERATOR"),
      },
    })).success).toBe(false);
    expect(AgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      writerView: "OPAQUE_CONSTRAINT",
    })).success).toBe(true);
  });

  it("enforces all MUST_SURFACE/surface combinations", () => {
    expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      usage: "MUST_SURFACE",
      surface: "EXPLICIT_ALLOWED",
      surfaceEvidence: { kind: "EXPLICIT_CLAIM", claimSchemaId: "duration-claim@1" },
    })).success).toBe(true);
    expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      usage: "MUST_SURFACE",
      surface: "EXPLICIT_ALLOWED",
      surfaceEvidence: { kind: "NONE" },
    })).success).toBe(false);
    expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      usage: "MUST_SURFACE",
      surface: "HINT_ONLY",
      allowedHintIds: ["hint-1"],
      surfaceEvidence: { kind: "APPROVED_HINT", allowedHintIds: ["hint-1"] },
    })).success).toBe(true);
    expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      usage: "MUST_SURFACE",
      surface: "HINT_ONLY",
      allowedHintIds: ["hint-1"],
      surfaceEvidence: { kind: "APPROVED_HINT", allowedHintIds: ["hint-2"] },
    })).success).toBe(false);
    expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      usage: "MUST_SURFACE",
      surface: "FORBIDDEN",
      surfaceEvidence: { kind: "NONE" },
    })).success).toBe(false);
  });

  it("allows MUST_CONSTRAIN with NONE while keeping hint policy explicit", () => {
    expect(AgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      usage: "MUST_CONSTRAIN",
      surfaceEvidence: { kind: "NONE" },
    })).success).toBe(true);
    expect(AgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
      usage: "MAY_ENRICH",
      surface: "HINT_ONLY",
      allowedHintIds: ["hint-1"],
      surfaceEvidence: { kind: "NONE" },
    })).success).toBe(true);
  });

  it("allows EXPLICIT_CLAIM only under EXPLICIT_ALLOWED", () => {
    for (const surface of ["HINT_ONLY", "FORBIDDEN"] as const) {
      expect(AgentConstraintProjectionSchema.safeParse(projection("PROSE_GENERATOR", {
        usage: "MUST_CONSTRAIN",
        surface,
        surfaceEvidence: { kind: "EXPLICIT_CLAIM", claimSchemaId: "claim-v1" },
        ...(surface === "HINT_ONLY" ? { allowedHintIds: ["hint-1"] } : {}),
      })).success).toBe(false);
    }
  });

  it("covers every usage/surface combination with explicit evidence artifacts", () => {
    for (const usage of ["MUST_SURFACE", "MUST_CONSTRAIN", "MAY_ENRICH"] as const) {
      for (const surface of ["EXPLICIT_ALLOWED", "HINT_ONLY", "FORBIDDEN"] as const) {
        const surfaceEvidence = usage === "MUST_SURFACE" && surface === "EXPLICIT_ALLOWED"
          ? { kind: "EXPLICIT_CLAIM" as const, claimSchemaId: "claim-v1" }
          : usage === "MUST_SURFACE" && surface === "HINT_ONLY"
            ? { kind: "APPROVED_HINT" as const, allowedHintIds: ["hint-1"] as [string] }
            : { kind: "NONE" as const };
        const candidate = projection("PROSE_GENERATOR", {
          usage,
          surface,
          surfaceEvidence,
          ...(surface === "HINT_ONLY" ? { allowedHintIds: ["hint-1"] } : {}),
        });
        expect(
          AgentConstraintProjectionSchema.safeParse(candidate).success,
          `${usage}+${surface}`,
        ).toBe(!(usage === "MUST_SURFACE" && surface === "FORBIDDEN"));
      }
    }
  });

  it("offers a standard-code unknown-input validator that never invokes accessors", () => {
    expect(validateAgentConstraintProjectionV0(projection("PROSE_GENERATOR")).valid).toBe(true);
    let accessed = false;
    const accessor = Object.defineProperty({}, "atomRef", {
      enumerable: true,
      get() {
        accessed = true;
        throw new Error("must not run");
      },
    });
    const invalid = validateAgentConstraintProjectionV0(accessor);
    expect(invalid.valid).toBe(false);
    expect(accessed).toBe(false);
    if (!invalid.valid) {
      expect(invalid.issues[0]!.code).toBe("PROJECTION_PERIMETER_VIOLATION");
    }
  });

  it("rejects audience/policy disagreement in every nested projected-text location", () => {
    const wrongAudience = projection("PROSE_GENERATOR");
    wrongAudience.knowledgeByScope = [{
      focalizerId: "pov-1",
      beatIds: ["beat-1"],
      atStoryEventId: "event-1",
      state: "BELIEVES_FALSE",
      believedValue: text("秘密", "AUDITOR") as unknown as ProjectedText<"PROSE_GENERATOR">,
    }];
    expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(wrongAudience).success).toBe(false);

    const wrongPolicy = projection("PROSE_GENERATOR");
    wrongPolicy.forbiddenClaims = [{
      ...text("三日", "PROSE_GENERATOR"),
      projectionPolicyHash: HASH_B,
    }];
    expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(wrongPolicy).success).toBe(false);
  });

  it("rejects duplicate or contradictory overlapping knowledge scopes", () => {
    const baseKnowledge = {
      focalizerId: "pov-1",
      beatIds: ["beat-1"] as [string],
      atStoryEventId: "event-1",
      state: "KNOWS" as const,
    };
    for (const second of [
      { ...baseKnowledge },
      { ...baseKnowledge, state: "UNKNOWN" as const },
      { ...baseKnowledge, atStoryEventId: "event-2", state: "UNKNOWN" as const },
      { ...baseKnowledge, state: "BELIEVES_FALSE" as const, believedValue: text("错误认知", "PROSE_GENERATOR") },
    ]) {
      const candidate = projection("PROSE_GENERATOR", {
        knowledgeByScope: [baseKnowledge, second],
      });
      expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(candidate).success).toBe(false);
      const result = validateAgentConstraintProjectionV0(candidate);
      expect(result.valid).toBe(false);
      if (!result.valid) {
        expect(result.issues).toContainEqual(expect.objectContaining({
          code: "AMBIGUOUS_KNOWLEDGE",
          path: ["knowledgeByScope", 1, "beatIds", 0],
        }));
      }
    }

    expect(validateAgentConstraintProjectionV0(projection("PROSE_GENERATOR", {
      knowledgeByScope: [
        { ...baseKnowledge, focalizerId: "a@b", beatIds: ["c"] },
        { ...baseKnowledge, focalizerId: "a", beatIds: ["b@c"] },
      ],
    })).valid).toBe(true);
  });

  it("rejects sparse or extra-property nested arrays before Zod can normalize them", () => {
    const sparseProjection = projection("PROSE_GENERATOR");
    const sparse: unknown[] = [];
    sparse.length = 2;
    sparse[1] = text("禁止披露", "PROSE_GENERATOR");
    sparseProjection.forbiddenClaims = sparse as typeof sparseProjection.forbiddenClaims;

    const extraProjection = projection("PROSE_GENERATOR");
    const extra = [text("禁止披露", "PROSE_GENERATOR")] as ProjectedText<"PROSE_GENERATOR">[] & {
      extra?: string;
    };
    extra.extra = "must-not-strip";
    extraProjection.forbiddenClaims = extra;

    for (const candidate of [sparseProjection, extraProjection]) {
      const result = validateAgentConstraintProjectionV0(candidate);
      expect(result.valid).toBe(false);
      if (!result.valid) {
        expect(result.issues).toEqual([expect.objectContaining({
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: [],
        })]);
      }
    }
  });

  it("keeps SafeHintV0 prose-only, strict, and free of raw secret/body fields", () => {
    const hint = {
      hintId: "hint-1",
      factId: "fact-1",
      revision: 0,
      modelText: text("他避开了那个名字", "PROSE_GENERATOR"),
      forbiddenClaims: [text("炭九", "PROSE_GENERATOR")],
    };
    expect(SafeHintV0Schema.safeParse(hint).success).toBe(true);
    expect(SafeHintV0Schema.safeParse({ ...hint, modelText: text("x", "AUDITOR") }).success).toBe(false);
    expect(SafeHintV0Schema.safeParse({ ...hint, futureSecret: "炭九" }).success).toBe(false);
    expect(SafeHintV0Schema.safeParse({ ...hint, revision: -1 }).success).toBe(false);
    expect(SafeHintV0Schema.safeParse({
      ...hint,
      forbiddenClaims: [{
        ...text("炭九", "PROSE_GENERATOR"),
        projectionPolicyHash: HASH_B,
      }],
    }).success).toBe(false);
  });
});

describe("effective projection aggregation", () => {
  it("publishes the explicit information order", () => {
    expect(compareWriterViewInformationOrder("OPAQUE_CONSTRAINT", "FULL_VALUE")).toBe("NARROWER");
    expect(compareWriterViewInformationOrder("OPERATIONAL_ONLY", "OPERATIONAL_ONLY")).toBe("EQUAL");
    expect(compareSurfaceInformationOrder("EXPLICIT_ALLOWED", "HINT_ONLY")).toBe("WIDER");
    expect(compareSurfaceInformationOrder("FORBIDDEN", "HINT_ONLY")).toBe("NARROWER");
  });

  it("uses collision-safe atom/revision/audience tuple keys", () => {
    const left = projectionIdentityKeyV0(
      { kind: "FACT", factId: "a@1", revision: 2 },
      "PROSE_GENERATOR",
    );
    const right = projectionIdentityKeyV0(
      { kind: "FACT", factId: "a", revision: 1 },
      "PROSE_GENERATOR",
    );
    expect(left).not.toBe(right);
    expect(JSON.parse(left)).toEqual(["FACT", "a@1", 2, "PROSE_GENERATOR"]);
  });

  it("preserves AMBIGUOUS_KNOWLEDGE through aggregation with a candidate-prefixed path", () => {
    const duplicateScope = {
      focalizerId: "pov-1",
      beatIds: ["beat-1"],
      atStoryEventId: "event-1",
      state: "KNOWS" as const,
    };
    const result = aggregateEffectiveProjectionsV0([{
      provenanceIds: ["source-1"],
      projection: projection("PROSE_GENERATOR", {
        knowledgeByScope: [{
          ...duplicateScope,
          atStoryEventId: "event-1",
        }, {
          ...duplicateScope,
          atStoryEventId: "event-2",
          state: "UNKNOWN",
        }],
      }),
    }]);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.issues).toContainEqual(expect.objectContaining({
        code: "AMBIGUOUS_KNOWLEDGE",
        path: [0, "projection", "knowledgeByScope", 1, "beatIds", 0],
      }));
    }
  });

  it("merges byte-identical candidates, provenance and source spans deterministically", () => {
    const first = projection("PROSE_GENERATOR");
    const second = projection("PROSE_GENERATOR");
    second.modelPayload.entityLabel.sourceSpanIds = ["span-2"];
    const forward = aggregateEffectiveProjectionsV0([
      { provenanceIds: ["use-z"], projection: first },
      { provenanceIds: ["use-a"], projection: second },
    ]);
    const reverse = aggregateEffectiveProjectionsV0([
      { provenanceIds: ["use-a"], projection: second },
      { provenanceIds: ["use-z"], projection: first },
    ]);
    expect(forward.valid).toBe(true);
    expect(reverse.valid).toBe(true);
    if (forward.valid && reverse.valid) {
      expect(forward.projections).toEqual(reverse.projections);
      expect(forward.projections).toHaveLength(1);
      expect(forward.projections[0]!.provenanceIds).toEqual(["use-a", "use-z"]);
      expect(forward.projections[0]!.projection.modelPayload.entityLabel.sourceSpanIds)
        .toEqual(["span-1", "span-2"]);
    }
  });

  it("keeps surrounding whitespace byte-significant during aggregation", () => {
    const first = projection("PROSE_GENERATOR");
    const second = projection("PROSE_GENERATOR");
    second.modelPayload.instruction.text = ` ${first.modelPayload.instruction.text} `;
    const result = aggregateEffectiveProjectionsV0([
      { provenanceIds: ["first"], projection: first },
      { provenanceIds: ["second"], projection: second },
    ]);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.issues[0]!.code).toBe("POLICY_CONFLICT");
  });

  it("uses code-unit ordering for composed/decomposed Unicode under permutation", () => {
    const composed = "é";
    const decomposed = "e\u0301";
    const factComposed = projection("PROSE_GENERATOR", {
      atomRef: { kind: "FACT", factId: composed, revision: 1 },
    });
    const factDecomposed = projection("PROSE_GENERATOR", {
      atomRef: { kind: "FACT", factId: decomposed, revision: 1 },
    });
    const forward = aggregateEffectiveProjectionsV0([
      { provenanceIds: [composed], projection: factComposed },
      { provenanceIds: [decomposed], projection: factDecomposed },
    ]);
    const reverse = aggregateEffectiveProjectionsV0([
      { provenanceIds: [decomposed], projection: factDecomposed },
      { provenanceIds: [composed], projection: factComposed },
    ]);
    expect(forward).toEqual(reverse);
    expect(forward.valid).toBe(true);
    if (forward.valid) {
      expect(forward.projections.map((item) =>
        item.projection.atomRef.kind === "FACT" ? item.projection.atomRef.factId : "",
      )).toEqual([decomposed, composed]);
    }

    const sameFactForward = aggregateEffectiveProjectionsV0([
      { provenanceIds: [composed], projection: projection("PROSE_GENERATOR") },
      { provenanceIds: [decomposed], projection: projection("PROSE_GENERATOR") },
    ]);
    const sameFactReverse = aggregateEffectiveProjectionsV0([
      { provenanceIds: [decomposed], projection: projection("PROSE_GENERATOR") },
      { provenanceIds: [composed], projection: projection("PROSE_GENERATOR") },
    ]);
    expect(sameFactForward).toEqual(sameFactReverse);
    if (sameFactForward.valid) {
      expect(sameFactForward.projections[0]!.provenanceIds).toEqual([
        decomposed,
        composed,
      ]);
    }
  });

  it("rejects divergent payload/policy/surface/view and optional widening", () => {
    const variants = [
      projection("PROSE_GENERATOR", {
        modelPayload: {
          ...projection("PROSE_GENERATOR").modelPayload,
          instruction: text("另一条指令", "PROSE_GENERATOR"),
        },
      }),
      projection("PROSE_GENERATOR", { writerView: "OPERATIONAL_ONLY" }),
      projection("PROSE_GENERATOR", { surface: "FORBIDDEN" }),
    ];
    for (const divergent of variants) {
      const result = aggregateEffectiveProjectionsV0([
        { provenanceIds: ["required"], projection: projection("PROSE_GENERATOR") },
        { provenanceIds: ["duplicate"], projection: divergent },
      ]);
      expect(result.valid).toBe(false);
    }

    const required = projection("PROSE_GENERATOR", {
      writerView: "OPAQUE_CONSTRAINT",
      surface: "FORBIDDEN",
      modelPayload: {
        entityLabel: text("某人", "PROSE_GENERATOR"),
        predicate: text("秘密", "PROSE_GENERATOR"),
        instruction: text("不得披露", "PROSE_GENERATOR"),
      },
    });
    const optional = projection("PROSE_GENERATOR", { usage: "MAY_ENRICH" });
    const widened = aggregateEffectiveProjectionsV0([
      { provenanceIds: ["required"], projection: required },
      { provenanceIds: ["optional"], projection: optional },
    ]);
    expect(widened.valid).toBe(false);
    if (!widened.valid) {
      expect(widened.issues.some((issue) =>
        issue.code === "PROJECTION_PERIMETER_VIOLATION" && issue.path[0] === 1,
      )).toBe(true);
    }
  });

  it("lets MAY_ENRICH add provenance only, never required evidence spans", () => {
    const required = projection("PROSE_GENERATOR");
    const requiredSecondSpan = projection("PROSE_GENERATOR");
    requiredSecondSpan.modelPayload.entityLabel.sourceSpanIds = ["span-2"];
    const optionalSame = projection("PROSE_GENERATOR", { usage: "MAY_ENRICH" });
    const acceptedCandidates = [
      { provenanceIds: ["required"], projection: required },
      { provenanceIds: ["required-2"], projection: requiredSecondSpan },
      { provenanceIds: ["optional"], projection: optionalSame },
    ];
    const accepted = aggregateEffectiveProjectionsV0(acceptedCandidates);
    expect(accepted.valid).toBe(true);
    if (accepted.valid) {
      expect(accepted.projections[0]!.provenanceIds).toEqual([
        "optional",
        "required",
        "required-2",
      ]);
      expect(accepted.projections[0]!.projection.modelPayload.entityLabel.sourceSpanIds)
        .toEqual(["span-1", "span-2"]);
    }
    expect(aggregateEffectiveProjectionsV0([
      acceptedCandidates[2],
      acceptedCandidates[1],
      acceptedCandidates[0],
    ])).toEqual(accepted);

    const optionalDifferentSpan = projection("PROSE_GENERATOR", {
      usage: "MAY_ENRICH",
    });
    optionalDifferentSpan.modelPayload.entityLabel.sourceSpanIds = ["span-optional"];
    const rejected = aggregateEffectiveProjectionsV0([
      { provenanceIds: ["required"], projection: required },
      { provenanceIds: ["optional"], projection: optionalDifferentSpan },
    ]);
    expect(rejected.valid).toBe(false);
    if (!rejected.valid) {
      expect(rejected.issues).toContainEqual(expect.objectContaining({
        code: "PROJECTION_PERIMETER_VIOLATION",
        path: [1, "projection"],
      }));
    }
  });

  it("keeps audiences and revisions as distinct effective keys", () => {
    const candidates = [
      { provenanceIds: ["p"], projection: projection("PROSE_GENERATOR") },
      { provenanceIds: ["a"], projection: projection("AUDITOR") },
      {
        provenanceIds: ["r"],
        projection: projection("PROSE_GENERATOR", {
          atomRef: { kind: "FACT", factId: "fact-1", revision: 3 },
        }),
      },
    ];
    const result = aggregateEffectiveProjectionsV0(candidates);
    expect(result.valid).toBe(true);
    if (result.valid) expect(result.projections).toHaveLength(3);
    const permuted = aggregateEffectiveProjectionsV0([
      candidates[2],
      candidates[0],
      candidates[1],
    ]);
    expect(permuted).toEqual(result);
  });

  it("never throws on cyclic, accessor, exotic, or deeply nested unknown input", () => {
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    let accessed = false;
    const accessor = Object.defineProperty({}, "projection", {
      enumerable: true,
      get() {
        accessed = true;
        throw new Error("must not run");
      },
    });
    for (const value of [cyclic, [accessor], [new Date()]]) {
      expect(() => aggregateEffectiveProjectionsV0(value)).not.toThrow();
      expect(aggregateEffectiveProjectionsV0(value).valid).toBe(false);
    }
    expect(accessed).toBe(false);
  });

  it("rejects sparse or extra-property arrays before Zod can normalize them", () => {
    const candidate = {
      provenanceIds: ["source-1"],
      projection: projection("PROSE_GENERATOR"),
    };
    const sparse: unknown[] = [];
    sparse.length = 2;
    sparse[1] = candidate;
    const extra = [candidate] as unknown[] & { extra?: string };
    extra.extra = "must-not-strip";
    for (const input of [sparse, extra]) {
      const result = aggregateEffectiveProjectionsV0(input);
      expect(result.valid).toBe(false);
      if (!result.valid) {
        expect(result.issues).toEqual([expect.objectContaining({
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: [],
        })]);
      }
    }
  });
});

describe("frozen projection registry coverage", () => {
  it("accepts complete frozen renderer/validator/source coverage", () => {
    expect(validateProjectionRegistryCoverageV0(deepFreeze(coverageInput()))).toEqual({
      valid: true,
      issues: [],
    });
  });

  it("maps every unknown canon coverage dimension to UNSUPPORTED_CANON_CONSTRAINT", () => {
    const fields = [
      "predicateSchemas",
      "ruleOperators",
      "ruleSubjectKinds",
      "bindingSchemaVersions",
      "claimTypes",
    ] as const;
    for (const field of fields) {
      const input = coverageInput();
      (input.requirements[field] as string[]).push("unknown");
      const result = validateProjectionRegistryCoverageV0(deepFreeze(input));
      expect(result.valid).toBe(false);
      if (!result.valid) {
        expect(result.issues.some((issue) =>
          issue.code === "UNSUPPORTED_CANON_CONSTRAINT" && issue.path.includes(field),
        )).toBe(true);
      }
    }
  });

  it("distinguishes missing renderer/derivation from a missing real source span", () => {
    for (const [field, code] of [
      ["rendererIds", "UNSUPPORTED_PROJECTION"],
      ["derivationIds", "UNSUPPORTED_PROJECTION"],
      ["sourceSpanIds", "PROJECTION_PERIMETER_VIOLATION"],
    ] as const) {
      const input = coverageInput();
      input.registry[field] = [];
      const result = validateProjectionRegistryCoverageV0(deepFreeze(input));
      expect(result.valid).toBe(false);
      if (!result.valid) expect(result.issues[0]!.code).toBe(code);
    }
  });

  it("rejects mutable, cyclic, accessor-backed and exotic snapshots without throwing", () => {
    expect(validateProjectionRegistryCoverageV0(coverageInput()).valid).toBe(false);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    Object.freeze(cyclic);
    expect(() => validateProjectionRegistryCoverageV0(cyclic)).not.toThrow();
    expect(validateProjectionRegistryCoverageV0(cyclic).valid).toBe(false);
    let accessed = false;
    const accessor = Object.defineProperty({}, "validationCoverage", {
      enumerable: true,
      get() {
        accessed = true;
        throw new Error("must not run");
      },
    });
    Object.freeze(accessor);
    expect(validateProjectionRegistryCoverageV0(accessor).valid).toBe(false);
    expect(accessed).toBe(false);
    expect(validateProjectionRegistryCoverageV0(Object.freeze(new Date())).valid).toBe(false);
  });

  it("rejects padded coverage IDs instead of normalizing them", () => {
    const input = coverageInput();
    input.validationCoverage.supportedPredicateSchemas = [" duration@1"];
    const result = validateProjectionRegistryCoverageV0(deepFreeze(input));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.issues[0]!.path).toContain("supportedPredicateSchemas");
    }
  });
});

describe("recursive model-visible leaf audit", () => {
  const options = {
    targetAudience: "PROSE_GENERATOR",
    projectionPolicyHash: HASH_A,
    registeredDerivationIds: ["renderer-v1"],
    registeredSourceSpanIds: ["span-1"],
    machineOnlyPaths: {
      "/schemaVersion": true,
      "/nested/id": true,
      "/nested/kind": true,
      "/nested/text": true,
    },
  } as const;

  it("accepts projected text plus only explicitly mapped machine-only strings", () => {
    const result = auditModelVisibleLeavesV0({
      schemaVersion: "v0",
      instruction: text("写出七日追责", "PROSE_GENERATOR"),
      nested: { id: "id-1", kind: "FACT", text: "machine-label", count: 7 },
    }, options);
    expect(result).toEqual({ valid: true, issues: [] });
  });

  it("accepts wrappers whose text property is ProjectedText", () => {
    const payload = {
      anchor: {
        anchorId: "anchor-1",
        text: text("锚点正文", "PROSE_GENERATOR"),
      },
      reference: {
        referenceId: "reference-1",
        text: text("参考正文", "PROSE_GENERATOR"),
        nonCanonicalFlavor: true,
      },
    };
    expect(auditModelVisibleLeavesV0(payload, {
      ...options,
      machineOnlyPaths: {
        "/anchor/anchorId": true,
        "/reference/referenceId": true,
      },
    })).toEqual({ valid: true, issues: [] });

    const malformed = auditModelVisibleLeavesV0({ anchor: { text: "raw anchor" } }, {
      ...options,
      machineOnlyPaths: {},
    });
    expect(malformed.valid).toBe(false);
    if (!malformed.valid) {
      expect(malformed.issues.some((issue) =>
        issue.path[0] === "anchor" && issue.path.includes("sourceSpanIds"),
      )).toBe(true);
    }
  });

  it("reports deterministic JSON-pointer-like paths for nested raw strings", () => {
    const payload = {
      z: { believedValue: { hidden: "炭九" } },
      a: [{ forbiddenClaims: ["罪神注销令"] }],
    };
    const first = auditModelVisibleLeavesV0(payload, {
      ...options,
      machineOnlyPaths: {},
    });
    const second = auditModelVisibleLeavesV0(payload, {
      ...options,
      machineOnlyPaths: {},
    });
    expect(first).toEqual(second);
    expect(first.valid).toBe(false);
    if (!first.valid) {
      expect(first.issues.map((issue) => `/${issue.path.join("/")}`)).toEqual([
        "/a/0/forbiddenClaims/0",
        "/z/believedValue/hidden",
      ]);
      expect(new Set(first.issues.map((issue) => issue.code))).toEqual(
        new Set(["PROJECTION_PERIMETER_VIOLATION"]),
      );
    }
  });

  it("sorts Unicode issue paths by code unit independent of insertion order", () => {
    const composed = "é";
    const decomposed = "e\u0301";
    const forward = auditModelVisibleLeavesV0({
      [composed]: "composed",
      [decomposed]: "decomposed",
    }, { ...options, machineOnlyPaths: {} });
    const reverse = auditModelVisibleLeavesV0({
      [decomposed]: "decomposed",
      [composed]: "composed",
    }, { ...options, machineOnlyPaths: {} });
    expect(forward).toEqual(reverse);
    expect(forward.valid).toBe(false);
    if (!forward.valid) {
      expect(forward.issues.map((issue) => issue.path[0])).toEqual([
        decomposed,
        composed,
      ]);
    }
  });

  it("rejects wrong audience, policy hash, blank spans and raw hint/task/style/draft wrappers", () => {
    const leaves = [
      text("auditor-only", "AUDITOR"),
      { ...text("wrong policy", "PROSE_GENERATOR"), projectionPolicyHash: HASH_B },
      { ...text("empty span", "PROSE_GENERATOR"), sourceSpanIds: [] },
    ];
    for (const leaf of leaves) {
      expect(auditModelVisibleLeavesV0({ value: leaf }, {
        ...options,
        machineOnlyPaths: {},
      }).valid).toBe(false);
    }
    const rawWrappers = {
      hint: { body: "future-secret" },
      styleRules: ["purple prose"],
      anchor: { textValue: "raw anchor" },
      reference: { excerpt: "raw reference" },
      task: { instructionValue: "raw task" },
      draft: { contentValue: "raw draft" },
    };
    const result = auditModelVisibleLeavesV0(rawWrappers, {
      ...options,
      machineOnlyPaths: {},
    });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.issues).toHaveLength(6);
  });

  it("requires every derivation and real source span to exist in the supplied registry", () => {
    const unknownDerivation = {
      ...text("unregistered", "PROSE_GENERATOR"),
      derivationId: "renderer-missing",
    };
    const unknownSpan = text("unregistered span", "PROSE_GENERATOR", ["span-missing"]);
    const result = auditModelVisibleLeavesV0({ unknownDerivation, unknownSpan }, {
      ...options,
      machineOnlyPaths: {},
    });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.issues.map((issue) => `/${issue.path.join("/")}`)).toEqual([
        "/unknownDerivation/derivationId",
        "/unknownSpan/sourceSpanIds/0",
      ]);
    }
  });

  it("does not invoke accessors and fails closed on cycles/exotics/depth", () => {
    let accessed = false;
    const accessor = Object.defineProperty({}, "secret", {
      enumerable: true,
      get() {
        accessed = true;
        throw new Error("must not run");
      },
    });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    let deep: Record<string, unknown> = {};
    const deepRoot = deep;
    for (let index = 0; index < MODEL_VISIBLE_AUDIT_MAX_DEPTH + 5; index += 1) {
      deep.next = {};
      deep = deep.next as Record<string, unknown>;
    }
    for (const value of [accessor, cyclic, new Map(), deepRoot, { fn: () => "secret" }, { bad: undefined }, { bad: Number.NaN }]) {
      expect(() => auditModelVisibleLeavesV0(value, {
        ...options,
        machineOnlyPaths: {},
      })).not.toThrow();
      expect(auditModelVisibleLeavesV0(value, {
        ...options,
        machineOnlyPaths: {},
      }).valid).toBe(false);
    }
    expect(accessed).toBe(false);
  });

  it("bounds wide primitive arrays and objects to one deterministic issue", () => {
    const wideArray = Array.from({ length: 50_001 }, (_, index) => `raw-${index}`);
    const arrayResult = auditModelVisibleLeavesV0(wideArray, {
      ...options,
      machineOnlyPaths: {},
    });
    expect(arrayResult).toEqual({
      valid: false,
      issues: [{
        code: "PROJECTION_PERIMETER_VIOLATION",
        path: [],
        message: "Model-visible payload exceeds deterministic audit bounds",
      }],
    });

    const wideObject: Record<string, string> = {};
    for (let index = 0; index < 50_001; index += 1) {
      wideObject[`key-${index}`] = `raw-${index}`;
    }
    expect(auditModelVisibleLeavesV0(wideObject, {
      ...options,
      machineOnlyPaths: {},
    })).toEqual(arrayResult);
  });

  it("meters repeated ProjectedText span membership during the actual audit", () => {
    const spans = Array.from({ length: 5_004 }, (_, index) => `span-${index}`) as [string, ...string[]];
    const leaf = text("bounded belief", "PROSE_GENERATOR", spans);
    const payload = Array.from({ length: 1_500 }, () => leaf);
    const counter = createProjectionPerimeterWorkCounterV0();
    const result = auditModelVisibleLeavesV0(payload, {
      ...options,
      registeredSourceSpanIds: spans,
      machineOnlyPaths: {},
    }, counter);
    expect(result).toEqual({
      valid: false,
      issues: [expect.objectContaining({ code: "CONTEXT_WORK_LIMIT" })],
    });
    expect(counter.workUnits).toBeGreaterThan(10_000_000);
    expect(counter.workUnits).toBeLessThanOrEqual(10_005_004);
    expect(counter.auditUnits).toBe(counter.workUnits);
  });

  it("reuses one counter across audit and aggregation without synthetic estimates", () => {
    const counter = createProjectionPerimeterWorkCounterV0();
    expect(auditModelVisibleLeavesV0({ value: text("visible", "PROSE_GENERATOR") }, {
      ...options,
      machineOnlyPaths: {},
    }, counter)).toEqual({ valid: true, issues: [] });
    const afterAudit = counter.workUnits;
    expect(afterAudit).toBe(counter.auditUnits);
    const aggregated = aggregateEffectiveProjectionsV0([{
      provenanceIds: ["source-1"],
      projection: projection("PROSE_GENERATOR"),
    }], counter);
    expect(aggregated.valid).toBe(true);
    expect(counter.aggregateUnits).toBeGreaterThan(0);
    expect(counter.workUnits).toBe(counter.auditUnits + counter.aggregateUnits);
    expect(counter.workUnits).toBeGreaterThan(afterAudit);
  });

  it("preserves the work-limit sentinel through every public projection boundary", () => {
    const assertWorkLimit = (result: { valid: boolean; issues: Array<{ code: string }> }) => {
      expect(result.valid).toBe(false);
      expect(result.issues).toEqual([
        expect.objectContaining({ code: "CONTEXT_WORK_LIMIT" }),
      ]);
    };

    const validationCounter = createProjectionPerimeterWorkCounterV0(2);
    assertWorkLimit(validateAgentConstraintProjectionV0(
      projection("PROSE_GENERATOR"),
      validationCounter,
    ));
    expect(validationCounter.workUnits).toBeGreaterThan(2);

    const auditCounter = createProjectionPerimeterWorkCounterV0(2);
    assertWorkLimit(auditModelVisibleLeavesV0(
      { value: text("visible", "PROSE_GENERATOR") },
      { ...options, machineOnlyPaths: {} },
      auditCounter,
    ));
    expect(auditCounter.workUnits).toBeGreaterThan(2);
    expect(auditCounter.auditUnits).toBe(auditCounter.workUnits);

    const aggregateCounter = createProjectionPerimeterWorkCounterV0(2);
    assertWorkLimit(aggregateEffectiveProjectionsV0([{
      provenanceIds: ["source-1"],
      projection: projection("PROSE_GENERATOR"),
    }], aggregateCounter));
    expect(aggregateCounter.workUnits).toBeGreaterThan(2);
    expect(aggregateCounter.aggregateUnits).toBe(aggregateCounter.workUnits);
  });

  it("rejects sparse and extra-property arrays without invoking their values", () => {
    const sparse: unknown[] = [];
    sparse.length = 2;
    sparse[1] = text("正文", "PROSE_GENERATOR");
    const extra = [text("正文", "PROSE_GENERATOR")] as unknown[] & { extra?: string };
    extra.extra = "raw-extra";
    for (const input of [sparse, extra]) {
      const result = auditModelVisibleLeavesV0(input, {
        ...options,
        machineOnlyPaths: {},
      });
      expect(result).toEqual({
        valid: false,
        issues: [{
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: [],
          message: "Model-visible payload must contain only strict plain data",
        }],
      });
    }
  });

  it("fails closed for malformed options and never wraps or mutates raw text", () => {
    const payload = { objective: "raw objective" };
    const before = structuredClone(payload);
    expect(auditModelVisibleLeavesV0(payload, {
      targetAudience: "WRITER",
      projectionPolicyHash: "bad",
      machineOnlyPaths: [],
    }).valid).toBe(false);
    expect(payload).toEqual(before);
    let accessed = false;
    const accessorOptions = Object.defineProperty({}, "targetAudience", {
      enumerable: true,
      get() {
        accessed = true;
        throw new Error("must not run");
      },
    });
    expect(auditModelVisibleLeavesV0(payload, accessorOptions).valid).toBe(false);
    expect(accessed).toBe(false);
  });
});

describe("audience-specific schema boundaries", () => {
  it("accepts Auditor-only projections but never parses them as prose-generator projections", () => {
    const auditor = projection("AUDITOR");
    expect(AuditorAgentConstraintProjectionSchema.safeParse(auditor).success).toBe(true);
    expect(ProseGeneratorAgentConstraintProjectionSchema.safeParse(auditor).success).toBe(false);
  });
});
