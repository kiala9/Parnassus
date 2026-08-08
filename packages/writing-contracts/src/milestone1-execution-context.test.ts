import { describe, expect, it } from "vitest";

import {
  ChapterExecutionContextBuildInputV0Schema,
  ChapterExecutionContextSchema,
  CompilationKeySchema,
  ExecutionRootKeySchema,
  RepeatableReadBasesSchema,
  RoutePlanSchema,
  RunProtocolFenceSchema,
  type CompilationKey,
} from "./milestone1-execution-context.js";
import {
  CompilationKeySchema as ExportedCompilationKeySchema,
  RoutePlanSchema as ExportedRoutePlanSchema,
} from "./index.js";

const HASH = `sha256:${"a".repeat(64)}`;
const REF = {
  authority: "chapter-spec",
  artifactId: "chapter-1",
  revision: "r1",
  contentHash: HASH,
};

function compilationKey(): CompilationKey {
  return {
    chapterSpecRevision: REF,
    entityCatalogDependencySetHash: HASH,
    aliasCatalogDependencySetHash: HASH,
    outlineDependencySetHash: HASH,
    codexFactDependencySetHash: HASH,
    storyEventDependencySetHash: HASH,
    storyEventOrderDependencySetHash: HASH,
    disclosurePolicyDependencySetHash: HASH,
    safeHintDependencySetHash: HASH,
    readerDisclosureDependencySetHash: HASH,
    characterKnowledgeDependencySetHash: HASH,
    authorAccessDependencySetHash: HASH,
    manuscriptAnchorDependencySetHash: HASH,
    referenceTextDependencySetHash: HASH,
    openingContractDependencySetHash: HASH,
    ruleStackDependencySetHash: HASH,
    styleDependencySetHash: HASH,
    predicateRuleRegistryDependencySetHash: HASH,
    projectionRegistryDependencySetHash: HASH,
    claimMatcherRegistryDependencySetHash: HASH,
    beatVerifierRegistryDependencySetHash: HASH,
    beatDependencyGraphDependencySetHash: HASH,
    validationCoverageDependencySetHash: HASH,
    validatorSetVersion: "validators-v1",
    canonicalSerializationVersion: "canonical-json-v1",
    compilerVersion: "compiler-v1",
    projectionPolicyVersion: "projection-v1",
    packerVersion: "packer-v1",
    rendererVersion: "renderer-v1",
    tokenizerId: "tokenizer-v1",
    countingPolicyVersion: "count-v1",
    frozenCandidateSetHash: HASH,
  };
}

const FENCE = {
  contextContractVersion: "context-v1",
  routingPolicyVersion: "routing-v1",
  validationPolicyVersion: "validation-v1",
  persistenceProtocolVersion: "persistence-v1",
};
const PLANNING = {
  stage: "PLANNING" as const,
  ruleSetVersion: "routing-v1",
  decisions: [{ agent: "planner" as const, route: "planner-route", reasons: ["default"] }],
};
const POST_PLAN = {
  stage: "POST_PLAN" as const,
  ruleSetVersion: "routing-v1",
  decisions: [
    { agent: "writer" as const, route: "writer-route", reasons: ["typed signal"] },
    { agent: "reviser" as const, route: "reviser-route", reasons: ["default"] },
    { agent: "auditor" as const, route: "auditor-route", reasons: ["risk flag"] },
  ],
};

describe("M1 execution-context contracts", () => {
  it("exports every strict execution identity schema", () => {
    expect(ExportedCompilationKeySchema).toBe(CompilationKeySchema);
    expect(ExportedRoutePlanSchema).toBe(RoutePlanSchema);
    expect(ExecutionRootKeySchema).toBeDefined();
    expect(RepeatableReadBasesSchema).toBeDefined();
    expect(RunProtocolFenceSchema).toBeDefined();
    expect(ChapterExecutionContextSchema).toBeDefined();
  });

  it("preserves the complete CompilationKey field set", () => {
    const parsed = CompilationKeySchema.parse(compilationKey());
    expect(Object.keys(parsed).sort()).toEqual([
      "aliasCatalogDependencySetHash",
      "authorAccessDependencySetHash",
      "beatDependencyGraphDependencySetHash",
      "beatVerifierRegistryDependencySetHash",
      "canonicalSerializationVersion",
      "chapterSpecRevision",
      "characterKnowledgeDependencySetHash",
      "claimMatcherRegistryDependencySetHash",
      "codexFactDependencySetHash",
      "compilerVersion",
      "countingPolicyVersion",
      "disclosurePolicyDependencySetHash",
      "entityCatalogDependencySetHash",
      "frozenCandidateSetHash",
      "manuscriptAnchorDependencySetHash",
      "openingContractDependencySetHash",
      "outlineDependencySetHash",
      "packerVersion",
      "predicateRuleRegistryDependencySetHash",
      "projectionPolicyVersion",
      "projectionRegistryDependencySetHash",
      "readerDisclosureDependencySetHash",
      "referenceTextDependencySetHash",
      "rendererVersion",
      "ruleStackDependencySetHash",
      "safeHintDependencySetHash",
      "storyEventDependencySetHash",
      "storyEventOrderDependencySetHash",
      "styleDependencySetHash",
      "tokenizerId",
      "validationCoverageDependencySetHash",
      "validatorSetVersion",
    ]);
  });

  it("rejects missing and unknown CompilationKey fields", () => {
    const missing = { ...compilationKey() } as Record<string, unknown>;
    delete missing.referenceTextDependencySetHash;
    expect(CompilationKeySchema.safeParse(missing).success).toBe(false);
    expect(
      CompilationKeySchema.safeParse({ ...compilationKey(), unrelatedDependencyHash: HASH }).success,
    ).toBe(false);
  });

  it("requires nonblank routes/reasons and unique agents", () => {
    expect(RoutePlanSchema.safeParse({ ...PLANNING, decisions: [] }).success).toBe(true);
    expect(RoutePlanSchema.safeParse({
      ...PLANNING,
      decisions: [
        PLANNING.decisions[0],
        { agent: "planner", route: "other", reasons: ["override"] },
      ],
    }).success).toBe(false);
    expect(RoutePlanSchema.safeParse({
      ...PLANNING,
      decisions: [{ agent: "planner", route: " ", reasons: [] }],
    }).success).toBe(false);
    expect(RoutePlanSchema.safeParse({
      ...PLANNING,
      decisions: [{
        agent: "planner",
        route: "planner-route",
        reasons: Array.from({ length: 10_001 }, (_, index) => `r${index}`),
      }],
    }).success).toBe(false);
  });

  it("rejects duplicate typed signals and legacy chapterTag", () => {
    const input = {
      runId: "run-1",
      chapterId: "chapter-1",
      chapterNumber: 1,
      compilationKey: compilationKey(),
      protocolFence: FENCE,
      narrativeFunctions: ["HOOK", "HOOK"],
      riskFlags: ["SECRET_HEAVY"],
      codexUseProfiles: ["REVEAL"],
      requiredBeatCount: 1,
      disclosureOperationCount: 1,
      expectedStateDeltaCount: 0,
      planningRoutePlan: PLANNING,
      postPlanRoutePlan: POST_PLAN,
    };
    expect(ChapterExecutionContextBuildInputV0Schema.safeParse(input).success).toBe(false);
    expect(ChapterExecutionContextBuildInputV0Schema.safeParse({
      ...input,
      narrativeFunctions: ["HOOK"],
      chapterTag: "opening",
    }).success).toBe(false);
  });

  it("makes route stages and routing-policy fence agreement mandatory in context", () => {
    const context = {
      executionContextId: HASH,
      chapterId: "chapter-1",
      chapterNumber: 1,
      compilationKeyHash: HASH,
      protocolFence: FENCE,
      narrativeFunctions: ["HOOK"],
      riskFlags: [],
      codexUseProfiles: [],
      hasRequiredBeats: false,
      hasDisclosureOperations: false,
      hasExpectedStateDeltas: false,
      planningRoutePlan: PLANNING,
      postPlanRoutePlan: POST_PLAN,
    };
    expect(ChapterExecutionContextSchema.safeParse(context).success).toBe(true);
    expect(ChapterExecutionContextSchema.safeParse({
      ...context,
      planningRoutePlan: { ...PLANNING, stage: "POST_PLAN" },
    }).success).toBe(false);
    expect(ChapterExecutionContextSchema.safeParse({
      ...context,
      postPlanRoutePlan: { ...POST_PLAN, ruleSetVersion: "routing-v2" },
    }).success).toBe(false);
  });
});
