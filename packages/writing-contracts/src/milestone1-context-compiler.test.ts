import { describe, expect, it } from "vitest";

import {
  ChapterFieldProjectionAuthorityV0Schema,
  CODE_OWNED_COMPILE_POLICY_V0,
  CompilePolicySnapshotV0Schema,
  CONTEXT_COMPILER_MAX_DEPTH_V0,
  CONTEXT_COMPILER_MAX_WIDTH_V0,
  FrozenCandidateSetV0Schema,
  RequiredPlanV0Schema,
  UnboundCompileResultV0Schema,
} from "./milestone1-context-compiler.js";

const H = `sha256:${"a".repeat(64)}`;
const H2 = `sha256:${"b".repeat(64)}`;
const revision = {
  authority: "runtime",
  artifactId: "chapter-1",
  revision: "r1",
  contentHash: H,
};

function projected(text = "写出本章目标") {
  return {
    text,
    sourceSpanIds: ["span-1"],
    projectionPolicyHash: H,
    targetAudience: "PROSE_GENERATOR" as const,
    derivationId: "chapter-field-v0",
  };
}

function stats() {
  return {
    token: {
      hardTokenCap: 12_000,
      requiredCoreTokens: 100,
      optionalCandidateTokens: 0,
      admittedOptionalTokens: 0,
      totalPackedTokens: 100,
      droppedOptionalCount: 0,
      requiredShortRenderingCount: 0,
    },
    work: {
      nodesVisited: 10,
      edgesVisited: 2,
      maxDepthObserved: 3,
      maxFanOutObserved: 2,
      candidatesVisited: 1,
      candidateBytesVisited: 100,
      workUnits: 20,
    },
  };
}

function evidence() {
  return {
    entries: [{
      category: "CHAPTER_SPEC" as const,
      handles: [{ stableId: "chapter-1", authority: "runtime", revision: "r1", contentHash: H }],
      dependencySetHash: H,
    }],
  };
}

function requirement() {
  return {
    requirementId: "req-1",
    codexUseId: "use-1",
    entityId: "entity-1",
    profile: "CONSTRAIN" as const,
    effectiveRequired: true,
    usage: "MUST_CONSTRAIN" as const,
    surface: "EXPLICIT_ALLOWED" as const,
    beatIds: ["beat-1"],
    atomRefs: [{ kind: "FACT" as const, factId: "fact-1", revision: 1 }],
    provenanceIds: ["beat:beat-1"],
    status: "RESOLVED" as const,
  };
}

function blocked() {
  return {
    status: "BLOCKED" as const,
    requirements: [{ ...requirement(), status: "MISSING" as const, atomRefs: [] }],
    blockers: [{
      errorId: "error-1",
      code: "UNRESOLVED_REF" as const,
      requirementId: "req-1",
      path: ["requirements", 0],
      detailKey: "missing-atom",
    }],
    evidence: evidence(),
    stats: stats(),
  };
}

function ready() {
  const prose = projected();
  return {
    status: "READY" as const,
    requirements: [requirement()],
    blockers: [],
    contexts: {
      proseContext: {
        schemaVersion: "prose-context-v0",
        projectionPolicyHash: H,
        chapter: {
          writerObjective: prose,
          writerBeats: [{ beatId: "beat-1", instruction: prose, required: true }],
          narrativeFunctions: ["SETUP" as const],
          focalization: { mode: "SINGLE" as const, scopeIds: ["scope-1"], instruction: prose },
          length: {
            target: 2500,
            minAcceptable: 2125,
            metric: "CJK_CONTENT_CHARS" as const,
            includePunctuation: false,
            countingPolicyVersion: "cjk-v1",
          },
        },
        canonicalConstraints: [],
        allowedToState: [],
        hintOnly: [],
        forbiddenSurfaceClaims: [],
        continuity: { stateAtoms: [] },
        proseAnchors: [],
        styleRules: [],
        optionalEnrichment: [],
        finalChecklist: [{
          requirementId: "req-1",
          atomRef: { kind: "FACT" as const, factId: "fact-1", revision: 1 },
          usage: "MUST_CONSTRAIN" as const,
          surface: "EXPLICIT_ALLOWED" as const,
        }],
      },
      auditorOnlyProjections: [],
    },
    validation: {
      beats: [{
        beatId: "beat-1",
        required: true,
        dependency: { kind: "BOUND" as const, codexUseIds: ["use-1"] },
        intent: "推进剧情",
        orderAfter: [],
        proofCriteria: [{ criterionId: "criterion-1", claimSchemaId: "claim-1", claimSchemaVersion: 0, expected: true }],
        expectedStateDeltaIds: [],
      }],
      claimValidationObligations: [],
      claimMatchers: [],
      surfaceEvidence: [],
      expectedStateDeltas: [],
      disclosurePolicies: [],
      readerDisclosureStates: [],
      characterKnowledge: [],
      lengthContract: {
        target: 2500,
        minAcceptable: 2125,
        metric: "CJK_CONTENT_CHARS" as const,
        includePunctuation: false,
        countingPolicyVersion: "cjk-v1",
      },
    },
    routeSignals: {
      chapterId: "chapter-1",
      chapterNumber: 1,
      narrativeFunctions: ["SETUP" as const],
      riskFlags: [],
      codexUseProfiles: ["CONSTRAIN" as const],
      requiredBeatCount: 1,
      disclosureOperationCount: 0,
      expectedStateDeltaCount: 0,
      forbiddenProjectionCount: 0,
      hintOnlyProjectionCount: 0,
    },
    evidence: evidence(),
    stats: stats(),
    packTrace: {
      policy: {
        tokenizer: { tokenizerId: "tok", tokenizerVersion: "v1", countingUnit: "MODEL_INPUT_TOKEN" as const },
        packer: {
          packerVersion: "v1",
          hardTokenCap: 12_000,
          optionalTokenCap: 1200,
          optionalShareBasisPointsCap: 1500,
          requiredCompressionModes: ["FULL", "REGISTERED_SHORT"] as const,
          truncationPolicy: "FORBIDDEN" as const,
        },
        work: {
          workPolicyVersion: "v1",
          maxNodes: 50_000,
          maxEdges: 50_000,
          maxDepth: 64,
          maxFanOut: 10_000,
          maxCandidateCount: 10_000,
          maxCandidateBytes: 4_194_304,
          maxWorkUnits: 1_000_000,
        },
      },
      entries: [{ sequence: 0, candidateId: "candidate-1", action: "ADMIT_REQUIRED" as const, beforeTokens: 0, afterTokens: 100 }],
    },
    requiredCoreHash: H,
    projectionReceipts: { surface: [], chapterFieldAuthorityHash: H },
  };
}

describe("M1 compiler contracts", () => {
  it("publishes one frozen code-owned tokenizer, packer, and work policy", () => {
    expect(CompilePolicySnapshotV0Schema.safeParse(CODE_OWNED_COMPILE_POLICY_V0).success).toBe(true);
    expect(Object.isFrozen(CODE_OWNED_COMPILE_POLICY_V0)).toBe(true);
    expect(Object.isFrozen(CODE_OWNED_COMPILE_POLICY_V0.packer.requiredCompressionModes)).toBe(true);
  });

  it("separates READY and BLOCKED before all execution identities", () => {
    expect(UnboundCompileResultV0Schema.safeParse(ready()).success).toBe(true);
    expect(UnboundCompileResultV0Schema.safeParse(blocked()).success).toBe(true);

    for (const forbidden of [
      "executionContextId", "agentContextId", "bundleId", "bundleHash", "validationPlanHash",
    ]) {
      expect(UnboundCompileResultV0Schema.safeParse({ ...ready(), [forbidden]: H2 }).success).toBe(false);
      expect(UnboundCompileResultV0Schema.safeParse({ ...blocked(), [forbidden]: H2 }).success).toBe(false);
    }
    expect(UnboundCompileResultV0Schema.safeParse({ ...blocked(), contexts: ready().contexts }).success).toBe(false);
    expect(UnboundCompileResultV0Schema.safeParse({ ...ready(), blockers: blocked().blockers }).success).toBe(false);
  });

  it("rejects strict extras and non-canonical or duplicate requirement keys", () => {
    const plan = {
      schemaVersion: "required-plan-v0" as const,
      chapterSpecRevision: revision,
      requirements: [requirement()],
      requiredRequirementIds: ["req-1"],
      optionalRequirementIds: [],
      blockers: [],
    };
    expect(RequiredPlanV0Schema.safeParse(plan).success).toBe(true);
    expect(RequiredPlanV0Schema.safeParse({ ...plan, repair: true }).success).toBe(false);
    expect(RequiredPlanV0Schema.safeParse({ ...plan, requirements: [requirement(), requirement()] }).success).toBe(false);
    expect(RequiredPlanV0Schema.safeParse({
      ...plan,
      requirements: [{
        ...requirement(),
        atomRefs: [{ kind: "FACT" as const, factId: " fact-1 ", revision: 1 }],
      }],
    }).success).toBe(false);
  });

  it("models required and optional candidate provenance without coercion", () => {
    const textCandidate = (candidateId: string, provenance: "REQUIRED" | "OPTIONAL", source: "REQUIRED_PLAN" | "CONTEXT_SCOUT") => ({
      kind: "REFERENCE_TEXT" as const,
      candidateId,
      provenance,
      source,
      sourceHandle: { stableId: candidateId, authority: "reference", revision: "r1", contentHash: H },
      provenanceIds: [`source:${candidateId}`],
      projectedText: projected(`参考 ${candidateId}`),
      nonCanonicalFlavor: true,
    });
    const set = {
      schemaVersion: "frozen-candidate-set-v0" as const,
      candidateSetId: "set-1",
      revision: "r1",
      contentHash: H,
      candidates: [
        textCandidate("candidate-1", "REQUIRED", "REQUIRED_PLAN"),
        textCandidate("candidate-2", "OPTIONAL", "CONTEXT_SCOUT"),
      ],
    };
    expect(FrozenCandidateSetV0Schema.safeParse(set).success).toBe(true);
    expect(FrozenCandidateSetV0Schema.safeParse({ ...set, candidates: [textCandidate("candidate-1", "REQUIRED", "CONTEXT_SCOUT")] }).success).toBe(false);
    expect(FrozenCandidateSetV0Schema.safeParse({ ...set, candidates: [set.candidates[1], set.candidates[0]] }).success).toBe(false);
  });

  it("requires externally pinned ChapterSpec-field projections", () => {
    const authority = {
      authorityId: "chapter-field-authority",
      revision: "r1",
      contentHash: H,
      projectorVersion: "v1",
      projectionPolicyHash: H,
      records: [{
        projectionId: "objective-1",
        fieldKind: "OBJECTIVE" as const,
        fieldId: "chapter-1",
        sourceHandle: { stableId: "chapter-1", authority: "runtime", revision: "r1", contentHash: H },
        sourcePath: ["spec", "objective"],
        sourceTextHash: H2,
        proseProjection: projected(),
      }],
    };
    expect(ChapterFieldProjectionAuthorityV0Schema.safeParse(authority).success).toBe(true);
    expect(ChapterFieldProjectionAuthorityV0Schema.safeParse({ ...authority, records: [{ ...authority.records[0], rawText: "绕过投影" }] }).success).toBe(false);
  });

  it("rejects accessors, cycles, sparse arrays, over-depth, and over-width before parsing", () => {
    let getterCalled = false;
    const accessor: Record<string, unknown> = {};
    Object.defineProperty(accessor, "status", { enumerable: true, get() { getterCalled = true; return "BLOCKED"; } });
    expect(UnboundCompileResultV0Schema.safeParse(accessor).success).toBe(false);
    expect(getterCalled).toBe(false);

    const cycle: Record<string, unknown> = blocked();
    cycle.self = cycle;
    expect(UnboundCompileResultV0Schema.safeParse(cycle).success).toBe(false);

    const sparse = blocked();
    sparse.requirements = new Array(2) as typeof sparse.requirements;
    sparse.requirements[0] = { ...requirement(), status: "MISSING", atomRefs: [] };
    expect(UnboundCompileResultV0Schema.safeParse(sparse).success).toBe(false);

    let deep: unknown = "leaf";
    for (let index = 0; index <= CONTEXT_COMPILER_MAX_DEPTH_V0; index += 1) deep = { child: deep };
    expect(UnboundCompileResultV0Schema.safeParse(deep).success).toBe(false);

    const wide = Object.fromEntries(Array.from({ length: CONTEXT_COMPILER_MAX_WIDTH_V0 + 1 }, (_, index) => [`k${index}`, index]));
    expect(UnboundCompileResultV0Schema.safeParse(wide).success).toBe(false);

    const brandedLookalike = Object.create({ inherited: true }) as Record<string, unknown>;
    Object.assign(brandedLookalike, blocked());
    expect(UnboundCompileResultV0Schema.safeParse(brandedLookalike).success).toBe(false);

    const overBytes = blocked();
    overBytes.blockers[0]!.path = ["x".repeat(4_194_305)];
    expect(UnboundCompileResultV0Schema.safeParse(overBytes).success).toBe(false);
  });
});
