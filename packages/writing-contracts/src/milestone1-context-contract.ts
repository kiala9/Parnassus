import { z } from "zod";

import {
  RevisionRefSchema,
  type RevisionRef,
  type WriterContextErrorCode,
} from "./writer-context-contract.js";

const NonBlankStringSchema = z.string().trim().min(1);
const NonnegativeIntegerSchema = z.number().int().nonnegative();

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

function isStrictJsonValue(input: unknown): input is JsonValue {
  const ancestors = new Set<object>();

  const visit = (value: unknown): value is JsonValue => {
    if (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "string"
    ) {
      return true;
    }
    if (typeof value === "number") {
      return Number.isFinite(value);
    }
    if (typeof value !== "object") {
      return false;
    }

    if (ancestors.has(value)) {
      return false;
    }
    ancestors.add(value);

    try {
      if (Array.isArray(value)) {
        const keys = Object.keys(value);
        const ownKeys = Reflect.ownKeys(value);
        if (
          keys.length !== value.length ||
          keys.some((key, index) => key !== String(index)) ||
          ownKeys.length !== value.length + 1 ||
          ownKeys.some(
            (key) =>
              key !== "length" &&
              (typeof key !== "string" || !/^\d+$/.test(key)),
          )
        ) {
          return false;
        }
        return value.every((item) => visit(item));
      }

      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        return false;
      }
      const ownKeys = Reflect.ownKeys(value);
      if (ownKeys.some((key) => typeof key !== "string")) {
        return false;
      }

      for (const key of ownKeys) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
          return false;
        }
        if (!visit(descriptor.value)) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    } finally {
      ancestors.delete(value);
    }
  };

  return visit(input);
}

/** Strict recursive JSON value: plain data only, finite and acyclic. */
export const JsonValueSchema: z.ZodType<JsonValue> = z.custom<JsonValue>(
  isStrictJsonValue,
  "Expected a finite, acyclic JSON value composed only of JSON primitives, arrays, and plain objects",
);
export const PredicateValueSchema = JsonValueSchema;
export type PredicateValue = JsonValue;

export const NarrativeFunctionSchema = z.enum([
  "HOOK",
  "SETUP",
  "ESCALATION",
  "REVERSAL",
  "REVEAL",
  "PAYOFF",
  "RECOVERY",
  "TRANSITION",
]);
export type NarrativeFunction = z.infer<typeof NarrativeFunctionSchema>;

export const ChapterRiskFlagSchema = z.enum([
  "RULE_HEAVY",
  "SECRET_HEAVY",
  "MULTI_CHARACTER",
  "LONG_DISTANCE_CONTINUITY",
  "TIME_JUMP",
  "POV_SHIFT",
]);
export type ChapterRiskFlag = z.infer<typeof ChapterRiskFlagSchema>;

export const CodexUseProfileSchema = z.enum([
  "MENTION",
  "PARTICIPATE",
  "OPERATE",
  "CONSTRAIN",
  "FORESHADOW",
  "REVEAL",
]);
export type CodexUseProfile = z.infer<typeof CodexUseProfileSchema>;

export const CodexSurfaceIntentSchema = z.enum(["NONE", "IMPLICIT", "EXPLICIT"]);
export const SurfaceIntentSchema = CodexSurfaceIntentSchema;
export type CodexSurfaceIntent = z.infer<typeof CodexSurfaceIntentSchema>;
export type SurfaceIntent = CodexSurfaceIntent;

export const UsageRequirementSchema = z.enum([
  "MUST_SURFACE",
  "MUST_CONSTRAIN",
  "MAY_ENRICH",
]);
export type UsageRequirement = z.infer<typeof UsageRequirementSchema>;

export const SurfacePolicySchema = z.enum([
  "EXPLICIT_ALLOWED",
  "HINT_ONLY",
  "FORBIDDEN",
]);
export type SurfacePolicy = z.infer<typeof SurfacePolicySchema>;

export const CodexUseV0Schema = z
  .object({
    useId: NonBlankStringSchema,
    entityId: NonBlankStringSchema,
    profile: CodexUseProfileSchema,
    surfaceIntent: CodexSurfaceIntentSchema,
    required: z.boolean(),
  })
  .strict();
export type CodexUseV0 = z.infer<typeof CodexUseV0Schema>;
export const CodexUseSchema = CodexUseV0Schema;
export type CodexUse = CodexUseV0;

export const BeatProofCriterionV0Schema = z
  .object({
    criterionId: NonBlankStringSchema,
    claimSchemaId: NonBlankStringSchema,
    claimSchemaVersion: NonnegativeIntegerSchema,
    expected: JsonValueSchema,
  })
  .strict();
export type BeatProofCriterionV0 = z.infer<typeof BeatProofCriterionV0Schema>;

export const BeatBoundDependencyV0Schema = z
  .object({
    kind: z.literal("BOUND"),
    codexUseIds: z.tuple([NonBlankStringSchema], NonBlankStringSchema),
  })
  .strict();
export type BeatBoundDependencyV0 = z.infer<typeof BeatBoundDependencyV0Schema>;

function addContractIssue(
  ctx: z.RefinementCtx,
  code: WriterContextErrorCode,
  path: PropertyKey[],
  message: string,
): void {
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    message,
    path,
    params: { contractCode: code },
  });
}

function duplicateIndexes(values: readonly string[]): number[] {
  const seen = new Set<string>();
  const duplicates: number[] = [];
  values.forEach((value, index) => {
    if (seen.has(value)) {
      duplicates.push(index);
    }
    seen.add(value);
  });
  return duplicates;
}

export const BeatContractV0Schema = z
  .object({
    beatId: NonBlankStringSchema,
    required: z.boolean(),
    dependency: BeatBoundDependencyV0Schema,
    intent: NonBlankStringSchema,
    orderAfter: z.array(NonBlankStringSchema),
    proofCriteria: z.tuple(
      [BeatProofCriterionV0Schema],
      BeatProofCriterionV0Schema,
    ),
    expectedStateDeltaIds: z.array(NonBlankStringSchema),
    focalizationScopeId: NonBlankStringSchema.optional(),
  })
  .strict()
  .superRefine((beat, ctx) => {
    for (const index of duplicateIndexes(beat.dependency.codexUseIds)) {
      addContractIssue(
        ctx,
        "INCOMPLETE_CONTEXT_CONTRACT",
        ["dependency", "codexUseIds", index],
        "codexUseIds must be unique within a beat",
      );
    }
    for (const index of duplicateIndexes(beat.orderAfter)) {
      addContractIssue(
        ctx,
        "INCOMPLETE_CONTEXT_CONTRACT",
        ["orderAfter", index],
        "orderAfter references must be unique within a beat",
      );
    }
    beat.orderAfter.forEach((dependencyId, index) => {
      if (dependencyId === beat.beatId) {
        addContractIssue(
          ctx,
          "INCOMPLETE_CONTEXT_CONTRACT",
          ["orderAfter", index],
          "A beat cannot order itself after itself",
        );
      }
    });
    for (const index of duplicateIndexes(
      beat.proofCriteria.map((criterion) => criterion.criterionId),
    )) {
      addContractIssue(
        ctx,
        "INCOMPLETE_CONTEXT_CONTRACT",
        ["proofCriteria", index, "criterionId"],
        "criterionId must be unique within a beat",
      );
    }
    for (const index of duplicateIndexes(beat.expectedStateDeltaIds)) {
      addContractIssue(
        ctx,
        "INCOMPLETE_CONTEXT_CONTRACT",
        ["expectedStateDeltaIds", index],
        "expectedStateDeltaIds must be unique within a beat",
      );
    }
  });
export type BeatContractV0 = z.infer<typeof BeatContractV0Schema>;

/**
 * Local collection used to validate M1 planning references before ChapterSpec
 * exists. The declared delta IDs are identifiers only; typed delta contracts
 * are intentionally owned by the following task.
 */
export const BeatContractCollectionV0Schema = z
  .object({
    beats: z.array(BeatContractV0Schema),
    codexUses: z.array(CodexUseV0Schema),
    declaredExpectedStateDeltaIds: z.array(NonBlankStringSchema),
  })
  .strict()
  .superRefine((collection, ctx) => {
    const beatIds = collection.beats.map((beat) => beat.beatId);
    const useIds = collection.codexUses.map((use) => use.useId);
    const deltaIds = collection.declaredExpectedStateDeltaIds;

    for (const index of duplicateIndexes(beatIds)) {
      addContractIssue(
        ctx,
        "INCOMPLETE_CONTEXT_CONTRACT",
        ["beats", index, "beatId"],
        "beatId must be unique",
      );
    }
    for (const index of duplicateIndexes(useIds)) {
      addContractIssue(
        ctx,
        "INCOMPLETE_CONTEXT_CONTRACT",
        ["codexUses", index, "useId"],
        "useId must be unique",
      );
    }
    for (const index of duplicateIndexes(deltaIds)) {
      addContractIssue(
        ctx,
        "UNSUPPORTED_CANON_CONSTRAINT",
        ["declaredExpectedStateDeltaIds", index],
        "declared expected-state delta IDs must be unique",
      );
    }

    const criterionLocations = new Map<string, [number, number]>();
    collection.beats.forEach((beat, beatIndex) => {
      beat.proofCriteria.forEach((criterion, criterionIndex) => {
        if (criterionLocations.has(criterion.criterionId)) {
          addContractIssue(
            ctx,
            "INCOMPLETE_CONTEXT_CONTRACT",
            ["beats", beatIndex, "proofCriteria", criterionIndex, "criterionId"],
            "criterionId must be unique across the collection",
          );
        } else {
          criterionLocations.set(criterion.criterionId, [beatIndex, criterionIndex]);
        }
      });
    });

    const beatIdSet = new Set(beatIds);
    const useIdSet = new Set(useIds);
    const deltaIdSet = new Set(deltaIds);
    collection.beats.forEach((beat, beatIndex) => {
      beat.dependency.codexUseIds.forEach((useId, useIndex) => {
        if (!useIdSet.has(useId)) {
          addContractIssue(
            ctx,
            "UNRESOLVED_REF",
            ["beats", beatIndex, "dependency", "codexUseIds", useIndex],
            `Unknown Codex use reference: ${useId}`,
          );
        }
      });
      beat.orderAfter.forEach((predecessorId, orderIndex) => {
        if (!beatIdSet.has(predecessorId)) {
          addContractIssue(
            ctx,
            "UNRESOLVED_REF",
            ["beats", beatIndex, "orderAfter", orderIndex],
            `Unknown beat order reference: ${predecessorId}`,
          );
        }
      });
      beat.expectedStateDeltaIds.forEach((deltaId, deltaIndex) => {
        if (!deltaIdSet.has(deltaId)) {
          addContractIssue(
            ctx,
            "UNRESOLVED_REF",
            ["beats", beatIndex, "expectedStateDeltaIds", deltaIndex],
            `Unknown expected-state delta reference: ${deltaId}`,
          );
        }
      });
    });

    const adjacency = new Map<string, string[]>();
    for (const beat of collection.beats) {
      adjacency.set(
        beat.beatId,
        beat.orderAfter.filter((predecessorId) => beatIdSet.has(predecessorId)),
      );
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycleMembers = new Set<string>();
    const visit = (beatId: string): void => {
      if (visited.has(beatId)) return;
      if (visiting.has(beatId)) {
        cycleMembers.add(beatId);
        return;
      }
      visiting.add(beatId);
      for (const predecessorId of adjacency.get(beatId) ?? []) {
        if (visiting.has(predecessorId)) {
          cycleMembers.add(beatId);
          cycleMembers.add(predecessorId);
        } else {
          visit(predecessorId);
          if (cycleMembers.has(predecessorId)) cycleMembers.add(beatId);
        }
      }
      visiting.delete(beatId);
      visited.add(beatId);
    };
    [...beatIdSet].sort().forEach(visit);
    collection.beats.forEach((beat, beatIndex) => {
      if (cycleMembers.has(beat.beatId)) {
        addContractIssue(
          ctx,
          "INCOMPLETE_CONTEXT_CONTRACT",
          ["beats", beatIndex, "orderAfter"],
          "Beat order graph must be acyclic",
        );
      }
    });
  });
export type BeatContractCollectionV0 = z.infer<
  typeof BeatContractCollectionV0Schema
>;

export function validateBeatContractCollectionV0(input: unknown) {
  return BeatContractCollectionV0Schema.safeParse(input);
}

export const CanonicalAtomRefSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("FACT"),
      factId: NonBlankStringSchema,
      revision: NonnegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("RULE"),
      ruleId: NonBlankStringSchema,
      revision: NonnegativeIntegerSchema,
    })
    .strict(),
]);
export type CanonicalAtomRef = z.infer<typeof CanonicalAtomRefSchema>;

export const FactEnforcementSchema = z.enum([
  "CLOSED_WORLD",
  "CONSTRAINT",
  "OPEN_TEXTURE",
]);
export type FactEnforcement = z.infer<typeof FactEnforcementSchema>;

export const FactAtomSchema = z
  .object({
    factId: NonBlankStringSchema,
    entityId: NonBlankStringSchema,
    predicateSchemaId: NonBlankStringSchema,
    predicateSchemaVersion: NonnegativeIntegerSchema,
    value: PredicateValueSchema,
    editorialRevision: NonnegativeIntegerSchema,
    validFromEventId: NonBlankStringSchema.optional(),
    validToEventId: NonBlankStringSchema.optional(),
    enforcement: FactEnforcementSchema,
    sourceSpanId: NonBlankStringSchema,
  })
  .strict();
export type FactAtom = z.infer<typeof FactAtomSchema>;

export const RuleSubjectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ENTITY"), entityId: NonBlankStringSchema }).strict(),
  z.object({ kind: z.literal("ROLE"), roleId: NonBlankStringSchema }).strict(),
]);
export type RuleSubject = z.infer<typeof RuleSubjectSchema>;

export const FactTestOperatorSchema = z.enum(["EQ", "NE", "IN", "RANGE", "EXISTS"]);
export type FactTestOperator = z.infer<typeof FactTestOperatorSchema>;

export const FactTestSchema = z
  .object({
    subject: RuleSubjectSchema,
    predicateSchemaId: NonBlankStringSchema,
    predicateSchemaVersion: NonnegativeIntegerSchema,
    operator: FactTestOperatorSchema,
    expected: PredicateValueSchema.optional(),
  })
  .strict();
export type FactTest = z.infer<typeof FactTestSchema>;

export type RuleExpr =
  | { kind: "TEST"; test: FactTest }
  | { kind: "ALL"; items: RuleExpr[] }
  | { kind: "ANY"; items: RuleExpr[] }
  | { kind: "NOT"; item: RuleExpr }
  | { kind: "IMPLIES"; if: RuleExpr; then: RuleExpr };

export const RuleExprSchema: z.ZodType<RuleExpr> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("TEST"), test: FactTestSchema }).strict(),
    z.object({ kind: z.literal("ALL"), items: z.array(RuleExprSchema) }).strict(),
    z.object({ kind: z.literal("ANY"), items: z.array(RuleExprSchema) }).strict(),
    z.object({ kind: z.literal("NOT"), item: RuleExprSchema }).strict(),
    z
      .object({
        kind: z.literal("IMPLIES"),
        if: RuleExprSchema,
        then: RuleExprSchema,
      })
      .strict(),
  ]),
);

export const RuleAtomSchema = z
  .object({
    ruleId: NonBlankStringSchema,
    expression: RuleExprSchema,
    sourceSpanId: NonBlankStringSchema,
    editorialRevision: NonnegativeIntegerSchema,
    validFromEventId: NonBlankStringSchema.optional(),
    validToEventId: NonBlankStringSchema.optional(),
    enforcement: z.enum(["CLOSED_WORLD", "CONSTRAINT"]),
  })
  .strict();
export type RuleAtom = z.infer<typeof RuleAtomSchema>;

export const RuleEvaluationBindingSchema = z
  .object({
    ruleRef: z
      .object({
        kind: z.literal("RULE"),
        ruleId: NonBlankStringSchema,
        revision: NonnegativeIntegerSchema,
      })
      .strict(),
    beatId: NonBlankStringSchema,
    atStoryEventId: NonBlankStringSchema,
    eventOrderSnapshotRevision: RevisionRefSchema,
    roleBindings: z.record(NonBlankStringSchema, NonBlankStringSchema),
    bindingSchemaVersion: NonBlankStringSchema,
  })
  .strict();
export type RuleEvaluationBinding = z.infer<typeof RuleEvaluationBindingSchema>;

function uniqueStringArraySchema(errorMessage: string) {
  return z.array(NonBlankStringSchema).superRefine((values, ctx) => {
    for (const index of duplicateIndexes(values)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: errorMessage,
        path: [index],
      });
    }
  });
}

export const RuleSubjectKindSchema = z.enum(["ENTITY", "ROLE"]);
export type RuleSubjectKind = z.infer<typeof RuleSubjectKindSchema>;

export const ValidationCoverageV0Schema = z
  .object({
    supportedPredicateSchemas: uniqueStringArraySchema(
      "supportedPredicateSchemas must be unique",
    ),
    supportedRuleOperators: uniqueStringArraySchema(
      "supportedRuleOperators must be unique",
    ),
    supportedRuleSubjectKinds: z
      .array(RuleSubjectKindSchema)
      .superRefine((values, ctx) => {
        for (const index of duplicateIndexes(values)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "supportedRuleSubjectKinds must be unique",
            path: [index],
          });
        }
      }),
    supportedBindingSchemaVersions: uniqueStringArraySchema(
      "supportedBindingSchemaVersions must be unique",
    ),
    supportedClaimTypes: uniqueStringArraySchema(
      "supportedClaimTypes must be unique",
    ),
    validatorSetVersion: NonBlankStringSchema,
  })
  .strict();
export type ValidationCoverageV0 = z.infer<typeof ValidationCoverageV0Schema>;

/** Local V0 completion for the otherwise undefined ChapterOrEventRef. */
export const ChapterOrEventRefV0Schema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("CHAPTER"), chapterNumber: z.number().int().positive() })
    .strict(),
  z.object({ kind: z.literal("EVENT"), eventId: NonBlankStringSchema }).strict(),
]);
export type ChapterOrEventRefV0 = z.infer<typeof ChapterOrEventRefV0Schema>;

function revisionRefKey(ref: RevisionRef): string {
  return JSON.stringify([ref.authority, ref.artifactId, ref.revision, ref.contentHash]);
}

export const DisclosurePolicyV0Schema = z
  .object({
    factId: NonBlankStringSchema,
    earliestExplicitAt: ChapterOrEventRefV0Schema.optional(),
    preRevealModes: z
      .array(z.enum(["NONE", "HINT"]))
      .superRefine((values, ctx) => {
        for (const index of duplicateIndexes(values)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "preRevealModes must be unique",
            path: [index],
          });
        }
      }),
    allowedHintRefs: z.array(RevisionRefSchema).superRefine((refs, ctx) => {
      const seen = new Set<string>();
      refs.forEach((ref, index) => {
        const key = revisionRefKey(ref);
        if (seen.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "allowedHintRefs must be unique",
            path: [index],
          });
        }
        seen.add(key);
      });
    }),
    forbiddenAliases: uniqueStringArraySchema("forbiddenAliases must be unique"),
    authorityRevision: RevisionRefSchema,
  })
  .strict();
export type DisclosurePolicyV0 = z.infer<typeof DisclosurePolicyV0Schema>;

export const ReaderDisclosureStateV0Schema = z
  .object({
    manuscriptSnapshotRevision: RevisionRefSchema,
    factId: NonBlankStringSchema,
    state: z.enum(["UNREVEALED", "HINTED", "EXPLICIT"]),
    evidenceSpanRefs: z.array(RevisionRefSchema).superRefine((refs, ctx) => {
      const seen = new Set<string>();
      refs.forEach((ref, index) => {
        const key = revisionRefKey(ref);
        if (seen.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "evidenceSpanRefs must be unique",
            path: [index],
          });
        }
        seen.add(key);
      });
    }),
  })
  .strict();
export type ReaderDisclosureStateV0 = z.infer<
  typeof ReaderDisclosureStateV0Schema
>;

export const CharacterKnowledgeStateV0Schema = z.enum([
  "KNOWS",
  "SUSPECTS",
  "BELIEVES_FALSE",
  "UNKNOWN",
]);
export type CharacterKnowledgeStateV0 = z.infer<
  typeof CharacterKnowledgeStateV0Schema
>;

export const CharacterKnowledgeV0Schema = z
  .object({
    focalizerId: NonBlankStringSchema,
    factId: NonBlankStringSchema,
    beatIds: z.tuple([NonBlankStringSchema], NonBlankStringSchema),
    state: CharacterKnowledgeStateV0Schema,
    believedValue: JsonValueSchema.optional(),
    authorityRevision: RevisionRefSchema,
  })
  .strict()
  .superRefine((knowledge, ctx) => {
    for (const index of duplicateIndexes(knowledge.beatIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "beatIds must be unique",
        path: ["beatIds", index],
      });
    }
    if (knowledge.state === "BELIEVES_FALSE" && knowledge.believedValue === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "BELIEVES_FALSE requires believedValue",
        path: ["believedValue"],
      });
    }
    if (knowledge.state !== "BELIEVES_FALSE" && knowledge.believedValue !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Only BELIEVES_FALSE may carry believedValue",
        path: ["believedValue"],
      });
    }
  });
export type CharacterKnowledgeV0 = z.infer<typeof CharacterKnowledgeV0Schema>;

export const AuthorAccessPrincipalV0Schema = z.enum([
  "PLANNER",
  "WRITER",
  "REVISER",
  "AUDITOR",
  "HUMAN",
]);
export type AuthorAccessPrincipalV0 = z.infer<
  typeof AuthorAccessPrincipalV0Schema
>;

export const AuthorAccessReadLevelV0Schema = z.enum([
  "NONE",
  "OPERATIONAL",
  "FULL",
]);
export type AuthorAccessReadLevelV0 = z.infer<
  typeof AuthorAccessReadLevelV0Schema
>;

export const AuthorAccessGrantV0Schema = z
  .object({
    atomRef: CanonicalAtomRefSchema,
    principal: AuthorAccessPrincipalV0Schema,
    readLevel: AuthorAccessReadLevelV0Schema,
  })
  .strict();
export type AuthorAccessGrantV0 = z.infer<typeof AuthorAccessGrantV0Schema>;

function atomRefKey(ref: CanonicalAtomRef): string {
  return ref.kind === "FACT"
    ? `FACT:${ref.factId}:${ref.revision}`
    : `RULE:${ref.ruleId}:${ref.revision}`;
}

/** Local V0 completion: explicit atom/principal grants, independent of disclosure/POV. */
export const AuthorAccessV0Schema = z
  .object({
    authorityRevision: RevisionRefSchema,
    grants: z.array(AuthorAccessGrantV0Schema),
  })
  .strict()
  .superRefine((authority, ctx) => {
    const seen = new Set<string>();
    authority.grants.forEach((grant, index) => {
      const key = `${atomRefKey(grant.atomRef)}|${grant.principal}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Author access grants must have unique atom/principal keys",
          path: ["grants", index],
        });
      }
      seen.add(key);
    });
  });
export type AuthorAccessV0 = z.infer<typeof AuthorAccessV0Schema>;

export const PovCoverageRequirementV0Schema = z
  .object({
    focalizerId: NonBlankStringSchema,
    factId: NonBlankStringSchema,
    beatId: NonBlankStringSchema,
  })
  .strict();
export type PovCoverageRequirementV0 = z.infer<
  typeof PovCoverageRequirementV0Schema
>;

export const AuthorAccessRequirementV0Schema = z
  .object({
    atomRef: CanonicalAtomRefSchema,
    principal: AuthorAccessPrincipalV0Schema,
    minimumReadLevel: z.enum(["OPERATIONAL", "FULL"]),
  })
  .strict();
export type AuthorAccessRequirementV0 = z.infer<
  typeof AuthorAccessRequirementV0Schema
>;

export const M1AuthorityCoverageInputSchema = z
  .object({
    disclosureOperationFactIds: z.array(NonBlankStringSchema),
    povRequirements: z.array(PovCoverageRequirementV0Schema),
    authorAccessRequirements: z.array(AuthorAccessRequirementV0Schema),
    disclosurePolicies: z.array(DisclosurePolicyV0Schema),
    readerDisclosureStates: z.array(ReaderDisclosureStateV0Schema),
    characterKnowledge: z.array(CharacterKnowledgeV0Schema),
    authorAccess: AuthorAccessV0Schema,
  })
  .strict()
  .superRefine((input, ctx) => {
    for (const index of duplicateIndexes(input.disclosureOperationFactIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "disclosure operation requirements must be unique",
        path: ["disclosureOperationFactIds", index],
      });
    }

    const povKeys = input.povRequirements.map(
      (requirement) =>
        `${requirement.focalizerId}|${requirement.factId}|${requirement.beatId}`,
    );
    for (const index of duplicateIndexes(povKeys)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "POV coverage requirements must be unique",
        path: ["povRequirements", index],
      });
    }

    const accessKeys = input.authorAccessRequirements.map(
      (requirement) =>
        `${atomRefKey(requirement.atomRef)}|${requirement.principal}|${requirement.minimumReadLevel}`,
    );
    for (const index of duplicateIndexes(accessKeys)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "author-access requirements must be unique",
        path: ["authorAccessRequirements", index],
      });
    }
  });
export type M1AuthorityCoverageInput = z.infer<
  typeof M1AuthorityCoverageInputSchema
>;

export const M1AuthorityCoverageErrorCodeSchema = z.enum([
  "DISCLOSURE_COVERAGE_UNAVAILABLE",
  "POV_COVERAGE_UNAVAILABLE",
  "AMBIGUOUS_KNOWLEDGE",
  "POLICY_CONFLICT",
]);
export type M1AuthorityCoverageErrorCode = z.infer<
  typeof M1AuthorityCoverageErrorCodeSchema
>;

export const M1AuthorityCoverageErrorSchema = z
  .object({
    code: M1AuthorityCoverageErrorCodeSchema,
    requirementKey: NonBlankStringSchema,
  })
  .strict();
export type M1AuthorityCoverageError = z.infer<
  typeof M1AuthorityCoverageErrorSchema
>;

export const M1AuthorityCoverageResultSchema = z
  .object({
    valid: z.boolean(),
    errors: z.array(M1AuthorityCoverageErrorSchema),
  })
  .strict();
export type M1AuthorityCoverageResult = z.infer<
  typeof M1AuthorityCoverageResultSchema
>;

function jsonValueKey(value: JsonValue | undefined): string {
  if (value === undefined) return "<absent>";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(jsonValueKey).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${jsonValueKey(value[key])}`)
    .join(",")}}`;
}

function readLevelSatisfies(
  actual: AuthorAccessReadLevelV0,
  minimum: "OPERATIONAL" | "FULL",
): boolean {
  if (minimum === "FULL") return actual === "FULL";
  return actual === "OPERATIONAL" || actual === "FULL";
}

/** Pure, deterministic M1 authority coverage check. No inferred defaults. */
export function validateM1AuthorityCoverage(
  candidate: unknown,
): M1AuthorityCoverageResult {
  const parsed = M1AuthorityCoverageInputSchema.safeParse(candidate);
  if (!parsed.success) {
    const invalidErrors = new Map<string, M1AuthorityCoverageError>();
    for (const issue of parsed.error.issues) {
      const root = issue.path[0];
      const code: M1AuthorityCoverageErrorCode =
        root === "disclosureOperationFactIds" ||
        root === "disclosurePolicies" ||
        root === "readerDisclosureStates"
          ? "DISCLOSURE_COVERAGE_UNAVAILABLE"
          : root === "povRequirements" || root === "characterKnowledge"
            ? "POV_COVERAGE_UNAVAILABLE"
            : "POLICY_CONFLICT";
      const requirementKey = `invalid:${issue.path.join(".") || "input"}`;
      invalidErrors.set(`${code}|${requirementKey}`, { code, requirementKey });
    }
    const errors = [...invalidErrors.values()].sort((left, right) =>
      `${left.code}|${left.requirementKey}`.localeCompare(
        `${right.code}|${right.requirementKey}`,
      ),
    );
    return { valid: false, errors };
  }

  const input = parsed.data;
  const errors: M1AuthorityCoverageError[] = [];
  const add = (
    code: M1AuthorityCoverageErrorCode,
    requirementKey: string,
  ): void => {
    errors.push({ code, requirementKey });
  };

  for (const factId of [...new Set(input.disclosureOperationFactIds)].sort()) {
    const policyCount = input.disclosurePolicies.filter(
      (policy) => policy.factId === factId,
    ).length;
    const stateCount = input.readerDisclosureStates.filter(
      (state) => state.factId === factId,
    ).length;
    if (policyCount !== 1 || stateCount !== 1) {
      add("DISCLOSURE_COVERAGE_UNAVAILABLE", `disclosure:${factId}`);
    }
  }

  const povRequirements = new Map<string, PovCoverageRequirementV0>();
  for (const requirement of input.povRequirements) {
    const key = `${requirement.focalizerId}|${requirement.factId}|${requirement.beatId}`;
    povRequirements.set(key, requirement);
  }
  for (const [key, requirement] of [...povRequirements.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const matches = input.characterKnowledge.filter(
      (knowledge) =>
        knowledge.focalizerId === requirement.focalizerId &&
        knowledge.factId === requirement.factId &&
        knowledge.beatIds.includes(requirement.beatId),
    );
    if (matches.length === 0) {
      add("POV_COVERAGE_UNAVAILABLE", `pov:${key}`);
      continue;
    }
    const effectiveStates = new Set(
      matches.map(
        (knowledge) =>
          `${knowledge.state}:${jsonValueKey(knowledge.believedValue)}`,
      ),
    );
    if (matches.length !== 1 || effectiveStates.size !== 1) {
      add("AMBIGUOUS_KNOWLEDGE", `pov:${key}`);
    }
  }

  const grants = new Map<string, AuthorAccessGrantV0[]>();
  for (const grant of input.authorAccess.grants) {
    const key = `${atomRefKey(grant.atomRef)}|${grant.principal}`;
    const existing = grants.get(key) ?? [];
    existing.push(grant);
    grants.set(key, existing);
  }
  const accessRequirements = new Map<string, AuthorAccessRequirementV0>();
  for (const requirement of input.authorAccessRequirements) {
    const key = `${atomRefKey(requirement.atomRef)}|${requirement.principal}|${requirement.minimumReadLevel}`;
    accessRequirements.set(key, requirement);
  }
  for (const [key, requirement] of [...accessRequirements.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const grantKey = `${atomRefKey(requirement.atomRef)}|${requirement.principal}`;
    const matches = grants.get(grantKey) ?? [];
    if (
      matches.length !== 1 ||
      !readLevelSatisfies(matches[0]!.readLevel, requirement.minimumReadLevel)
    ) {
      add("POLICY_CONFLICT", `author-access:${key}`);
    }
  }

  errors.sort((left, right) =>
    `${left.code}|${left.requirementKey}`.localeCompare(
      `${right.code}|${right.requirementKey}`,
    ),
  );
  return { valid: errors.length === 0, errors };
}

export const validateAuthorityCoverageV0 = validateM1AuthorityCoverage;
