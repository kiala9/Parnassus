import { z } from "zod";

import { AgentNameSchema } from "./agent.js";
import {
  ChapterRiskFlagSchema,
  CodexUseProfileSchema,
  NarrativeFunctionSchema,
} from "./milestone1-context-contract.js";
import {
  RevisionRefSchema,
  Sha256Schema,
} from "./writer-context-contract.js";

const NonBlankStringSchema = z.string().refine((value) => value.trim().length > 0, {
  message: "Expected a non-blank string",
});
export const EXECUTION_CONTEXT_MAX_COLLECTION_LENGTH = 10_000;

function duplicateIndexes(values: readonly string[]): number[] {
  const seen = new Set<string>();
  const duplicates: number[] = [];
  values.forEach((value, index) => {
    if (seen.has(value)) duplicates.push(index);
    seen.add(value);
  });
  return duplicates;
}

function uniqueArraySchema<T extends z.ZodType>(
  itemSchema: T,
  key: (value: z.infer<T>) => string,
  message: string,
) {
  return z.array(itemSchema).max(EXECUTION_CONTEXT_MAX_COLLECTION_LENGTH).superRefine((values, ctx) => {
    for (const index of duplicateIndexes(values.map(key))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [index] });
    }
  });
}

export const CompilationKeySchema = z
  .object({
    chapterSpecRevision: RevisionRefSchema,
    entityCatalogDependencySetHash: Sha256Schema,
    aliasCatalogDependencySetHash: Sha256Schema,
    outlineDependencySetHash: Sha256Schema,
    codexFactDependencySetHash: Sha256Schema,
    storyEventDependencySetHash: Sha256Schema,
    storyEventOrderDependencySetHash: Sha256Schema,
    disclosurePolicyDependencySetHash: Sha256Schema,
    safeHintDependencySetHash: Sha256Schema,
    readerDisclosureDependencySetHash: Sha256Schema,
    characterKnowledgeDependencySetHash: Sha256Schema,
    authorAccessDependencySetHash: Sha256Schema,
    manuscriptAnchorDependencySetHash: Sha256Schema,
    referenceTextDependencySetHash: Sha256Schema,
    openingContractDependencySetHash: Sha256Schema,
    ruleStackDependencySetHash: Sha256Schema,
    styleDependencySetHash: Sha256Schema,
    predicateRuleRegistryDependencySetHash: Sha256Schema,
    projectionRegistryDependencySetHash: Sha256Schema,
    claimMatcherRegistryDependencySetHash: Sha256Schema,
    beatVerifierRegistryDependencySetHash: Sha256Schema,
    beatDependencyGraphDependencySetHash: Sha256Schema,
    validationCoverageDependencySetHash: Sha256Schema,
    validatorSetVersion: NonBlankStringSchema,
    canonicalSerializationVersion: NonBlankStringSchema,
    compilerVersion: NonBlankStringSchema,
    projectionPolicyVersion: NonBlankStringSchema,
    packerVersion: NonBlankStringSchema,
    rendererVersion: NonBlankStringSchema,
    tokenizerId: NonBlankStringSchema,
    countingPolicyVersion: NonBlankStringSchema,
    frozenCandidateSetHash: Sha256Schema,
  })
  .strict();
export type CompilationKey = z.infer<typeof CompilationKeySchema>;

export const RepeatableReadBasesSchema = z
  .object({
    disclosureLedgerBaseRevision: RevisionRefSchema,
    characterKnowledgeBaseRevision: RevisionRefSchema,
    manuscriptSnapshotRevision: RevisionRefSchema,
  })
  .strict();
export type RepeatableReadBases = z.infer<typeof RepeatableReadBasesSchema>;

export const ExecutionRootKeySchema = z
  .object({
    runId: NonBlankStringSchema,
    chapterId: NonBlankStringSchema,
    runProtocolFenceHash: Sha256Schema,
    planningRoutePlanHash: Sha256Schema,
    compilationKeyHash: Sha256Schema,
    postPlanRoutePlanHash: Sha256Schema,
  })
  .strict();
export type ExecutionRootKey = z.infer<typeof ExecutionRootKeySchema>;

export const RunProtocolFenceSchema = z
  .object({
    contextContractVersion: NonBlankStringSchema,
    routingPolicyVersion: NonBlankStringSchema,
    validationPolicyVersion: NonBlankStringSchema,
    persistenceProtocolVersion: NonBlankStringSchema,
  })
  .strict();
export type RunProtocolFence = z.infer<typeof RunProtocolFenceSchema>;

export const RoutePlanStageSchema = z.enum(["PLANNING", "POST_PLAN"]);
export type RoutePlanStage = z.infer<typeof RoutePlanStageSchema>;

export const RouteDecisionSchema = z
  .object({
    agent: AgentNameSchema,
    route: NonBlankStringSchema,
    reasons: uniqueArraySchema(
      NonBlankStringSchema,
      (reason) => reason,
      "Route decision reasons must be unique",
    ).min(1),
  })
  .strict();
export type RouteDecision = z.infer<typeof RouteDecisionSchema>;

export const RoutePlanSchema = z
  .object({
    stage: RoutePlanStageSchema,
    ruleSetVersion: NonBlankStringSchema,
    userOverrideRevision: NonBlankStringSchema.optional(),
    decisions: z.array(RouteDecisionSchema).max(EXECUTION_CONTEXT_MAX_COLLECTION_LENGTH),
  })
  .strict()
  .superRefine((plan, ctx) => {
    for (const index of duplicateIndexes(plan.decisions.map((decision) => decision.agent))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Route decisions must contain at most one decision per agent",
        path: ["decisions", index, "agent"],
      });
    }
  });
export type RoutePlan = z.infer<typeof RoutePlanSchema>;

const UniqueNarrativeFunctionsSchema = uniqueArraySchema(
  NarrativeFunctionSchema,
  (value) => value,
  "Narrative functions must be unique",
);
const UniqueRiskFlagsSchema = uniqueArraySchema(
  ChapterRiskFlagSchema,
  (value) => value,
  "Chapter risk flags must be unique",
);
const UniqueCodexUseProfilesSchema = uniqueArraySchema(
  CodexUseProfileSchema,
  (value) => value,
  "Codex-use profiles must be unique",
);

export const ChapterExecutionContextSchema = z
  .object({
    executionContextId: Sha256Schema,
    chapterId: NonBlankStringSchema,
    chapterNumber: z.number().int().positive(),
    compilationKeyHash: Sha256Schema,
    protocolFence: RunProtocolFenceSchema,
    narrativeFunctions: UniqueNarrativeFunctionsSchema,
    riskFlags: UniqueRiskFlagsSchema,
    openingContractRef: RevisionRefSchema.optional(),
    codexUseProfiles: UniqueCodexUseProfilesSchema,
    hasRequiredBeats: z.boolean(),
    hasDisclosureOperations: z.boolean(),
    hasExpectedStateDeltas: z.boolean(),
    planningRoutePlan: RoutePlanSchema,
    postPlanRoutePlan: RoutePlanSchema,
  })
  .strict()
  .superRefine((context, ctx) => {
    if (context.planningRoutePlan.stage !== "PLANNING") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "planningRoutePlan must use the PLANNING stage",
        path: ["planningRoutePlan", "stage"],
      });
    }
    if (context.postPlanRoutePlan.stage !== "POST_PLAN") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "postPlanRoutePlan must use the POST_PLAN stage",
        path: ["postPlanRoutePlan", "stage"],
      });
    }
    for (const key of ["planningRoutePlan", "postPlanRoutePlan"] as const) {
      if (context[key].ruleSetVersion !== context.protocolFence.routingPolicyVersion) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Route-plan ruleSetVersion must match protocolFence.routingPolicyVersion",
          path: [key, "ruleSetVersion"],
        });
      }
    }
  });
export type ChapterExecutionContext = z.infer<typeof ChapterExecutionContextSchema>;

/** Runtime-only typed/count inputs from which boolean route signals are derived. */
export const ChapterExecutionContextBuildInputV0Schema = z
  .object({
    runId: NonBlankStringSchema,
    chapterId: NonBlankStringSchema,
    chapterNumber: z.number().int().positive(),
    compilationKey: CompilationKeySchema,
    protocolFence: RunProtocolFenceSchema,
    narrativeFunctions: UniqueNarrativeFunctionsSchema,
    riskFlags: UniqueRiskFlagsSchema,
    openingContractRef: RevisionRefSchema.optional(),
    codexUseProfiles: UniqueCodexUseProfilesSchema,
    requiredBeatCount: z.number().int().nonnegative(),
    disclosureOperationCount: z.number().int().nonnegative(),
    expectedStateDeltaCount: z.number().int().nonnegative(),
    planningRoutePlan: RoutePlanSchema,
    postPlanRoutePlan: RoutePlanSchema,
  })
  .strict();
export type ChapterExecutionContextBuildInputV0 = z.infer<
  typeof ChapterExecutionContextBuildInputV0Schema
>;
