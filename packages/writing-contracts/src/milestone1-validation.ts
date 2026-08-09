import { z } from "zod";

import {
  BeatContractV0Schema,
  CanonicalAtomRefSchema,
  CharacterKnowledgeV0Schema,
  DisclosurePolicyV0Schema,
  FactAtomSchema,
  JsonValueSchema,
  ReaderDisclosureStateV0Schema,
  RuleAtomSchema,
  RuleEvaluationBindingSchema,
  SurfacePolicySchema,
  UsageRequirementSchema,
} from "./milestone1-context-contract.js";
import {
  ProseGeneratorAgentConstraintProjectionSchema,
  ProseGeneratorProjectedTextSchema,
  SafeHintSchema,
  SurfaceEvidenceRequirementSchema,
} from "./milestone1-projection-perimeter.js";
import {
  LengthContractSchema,
  RevisionRefSchema,
  Sha256Schema,
} from "./writer-context-contract.js";

const MAX_COLLECTION_ITEMS = 10_000;
const MAX_STRING_UTF8_BYTES = 16_384;
const NonBlankStringSchema = z
  .string()
  .min(1)
  .refine((value) => new TextEncoder().encode(value).byteLength <= MAX_STRING_UTF8_BYTES, {
    message: `String exceeds ${MAX_STRING_UTF8_BYTES} UTF-8 bytes`,
  })
  .refine((value) => value === value.trim() && value.length > 0, {
    message: "Expected a nonblank string without surrounding whitespace",
  });
const NonnegativeIntegerSchema = z.number().int().nonnegative();
const BoundedArray = <T extends z.ZodTypeAny>(item: T) =>
  z.array(item).max(MAX_COLLECTION_ITEMS);

function duplicateIndexes(values: readonly string[]): number[] {
  const seen = new Set<string>();
  const duplicates: number[] = [];
  values.forEach((value, index) => {
    if (seen.has(value)) duplicates.push(index);
    seen.add(value);
  });
  return duplicates;
}

function uniqueStringArray(message: string) {
  return BoundedArray(NonBlankStringSchema).superRefine((values, ctx) => {
    for (const index of duplicateIndexes(values)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [index] });
    }
  });
}

export const FrozenClaimMatcherKindSchema = z.enum([
  "EXACT",
  "TOKEN_SET",
  "REGEX_DFA",
  "TYPED_COMPARATOR",
]);
export type FrozenClaimMatcherKind = z.infer<typeof FrozenClaimMatcherKindSchema>;

export const FrozenClaimMatcherSchema = z
  .object({
    claimSchemaId: NonBlankStringSchema,
    claimSchemaVersion: NonnegativeIntegerSchema,
    matcherVersion: NonBlankStringSchema,
    matcherKind: FrozenClaimMatcherKindSchema,
    matcherPayload: JsonValueSchema,
  })
  .strict();
export type FrozenClaimMatcher = z.infer<typeof FrozenClaimMatcherSchema>;

export const ClaimMatcherRefSchema = z
  .object({
    claimSchemaId: NonBlankStringSchema,
    claimSchemaVersion: NonnegativeIntegerSchema,
    matcherVersion: NonBlankStringSchema,
  })
  .strict();
export type ClaimMatcherRef = z.infer<typeof ClaimMatcherRefSchema>;

export const ClaimValidationObligationSchema = z
  .object({
    obligationId: NonBlankStringSchema,
    atomRef: CanonicalAtomRefSchema.optional(),
    usage: UsageRequirementSchema,
    surface: SurfacePolicySchema,
    allowedHintIds: uniqueStringArray("allowedHintIds must be unique"),
    forbiddenClaims: BoundedArray(ProseGeneratorProjectedTextSchema),
    claimMatcherRefs: BoundedArray(ClaimMatcherRefSchema),
  })
  .strict()
  .superRefine((obligation, ctx) => {
    const keys = obligation.claimMatcherRefs.map((ref) =>
      JSON.stringify([ref.claimSchemaId, ref.claimSchemaVersion, ref.matcherVersion]),
    );
    for (const index of duplicateIndexes(keys)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "claimMatcherRefs must be unique",
        path: ["claimMatcherRefs", index],
      });
    }
  });
export type ClaimValidationObligation = z.infer<
  typeof ClaimValidationObligationSchema
>;

export const BeatProofValidationObligationSchema = z.object({
  obligationId: NonBlankStringSchema,
  beatId: NonBlankStringSchema,
  criterionId: NonBlankStringSchema,
  atomRef: CanonicalAtomRefSchema,
  expected: JsonValueSchema,
  claimMatcherRef: ClaimMatcherRefSchema,
}).strict();
export type BeatProofValidationObligation = z.infer<typeof BeatProofValidationObligationSchema>;

/** Minimal M1 completion for the design's otherwise undefined ExpectedStateDelta. */
export const ExpectedStateDeltaV0Schema = z
  .object({
    deltaId: NonBlankStringSchema,
    schemaId: NonBlankStringSchema,
    schemaVersion: NonnegativeIntegerSchema,
    payload: JsonValueSchema,
  })
  .strict();
export type ExpectedStateDeltaV0 = z.infer<typeof ExpectedStateDeltaV0Schema>;

export const SurfaceEvidenceBindingV0Schema = z
  .object({
    requirementId: NonBlankStringSchema,
    atomRef: CanonicalAtomRefSchema,
    requirement: SurfaceEvidenceRequirementSchema,
  })
  .strict();
export type SurfaceEvidenceBindingV0 = z.infer<
  typeof SurfaceEvidenceBindingV0Schema
>;

export const EventOrderEntryV0Schema = z
  .object({
    eventId: NonBlankStringSchema,
    index: NonnegativeIntegerSchema,
  })
  .strict();
export type EventOrderEntryV0 = z.infer<typeof EventOrderEntryV0Schema>;

/** Frozen event order supplied by the execution authority, never read from live state. */
export const EventOrderAuthorityV0Schema = z
  .object({
    revision: RevisionRefSchema,
    orderedEvents: BoundedArray(EventOrderEntryV0Schema),
  })
  .strict()
  .superRefine((authority, ctx) => {
    for (const index of duplicateIndexes(authority.orderedEvents.map((event) => event.eventId))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "eventId values must be unique",
        path: ["orderedEvents", index, "eventId"],
      });
    }
    authority.orderedEvents.forEach((event, index) => {
      if (event.index !== index) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "event indices must be contiguous and agree with array order",
          path: ["orderedEvents", index, "index"],
        });
      }
    });
  });
export type EventOrderAuthorityV0 = z.infer<typeof EventOrderAuthorityV0Schema>;

export const ValidationContextPayloadSchema = z
  .object({
    schemaVersion: NonBlankStringSchema,
    executionContextId: Sha256Schema,
    beats: BoundedArray(BeatContractV0Schema),
    canonicalAtoms: BoundedArray(z.union([FactAtomSchema, RuleAtomSchema])),
    ruleEvaluationBindings: BoundedArray(RuleEvaluationBindingSchema),
    effectiveProseConstraints: BoundedArray(
      ProseGeneratorAgentConstraintProjectionSchema,
    ),
    safeHints: BoundedArray(SafeHintSchema),
    claimValidationObligations: BoundedArray(ClaimValidationObligationSchema),
    beatProofValidationObligations: BoundedArray(BeatProofValidationObligationSchema),
    claimMatcherRegistry: BoundedArray(FrozenClaimMatcherSchema),
    surfaceEvidence: BoundedArray(SurfaceEvidenceBindingV0Schema),
    expectedStateDeltas: BoundedArray(ExpectedStateDeltaV0Schema),
    lengthContract: LengthContractSchema,
    characterKnowledgeInputs: BoundedArray(CharacterKnowledgeV0Schema),
    disclosurePolicies: BoundedArray(DisclosurePolicyV0Schema),
    readerDisclosureStates: BoundedArray(ReaderDisclosureStateV0Schema),
    eventOrderSnapshotRevision: RevisionRefSchema,
  })
  .strict()
  .superRefine((context, ctx) => {
    const criteria = context.beats.flatMap((beat) => beat.proofCriteria.map((criterion) =>
      `${beat.beatId}:${criterion.criterionId}`)).sort();
    const obligations = context.beatProofValidationObligations.map((item) =>
      `${item.beatId}:${item.criterionId}`).sort();
    if (JSON.stringify(criteria) !== JSON.stringify(obligations)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "beat proof criteria require an exact validation-obligation bijection", path: ["beatProofValidationObligations"] });
    }
    for (const index of duplicateIndexes(context.beatProofValidationObligations.map((item) => item.obligationId))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "beat proof obligationId values must be unique", path: ["beatProofValidationObligations", index, "obligationId"] });
    }
  });
export type ValidationContextPayload = z.infer<
  typeof ValidationContextPayloadSchema
>;

export const ValidationContextEnvelopeV0Schema = z
  .object({
    validationSubjectHash: Sha256Schema,
    payload: ValidationContextPayloadSchema,
  })
  .strict();
export type ValidationContextEnvelopeV0 = z.infer<
  typeof ValidationContextEnvelopeV0Schema
>;

export const ValidationPlanItemSchema = z
  .object({
    validatorId: NonBlankStringSchema,
    validatorVersion: NonBlankStringSchema,
    policyVersion: NonBlankStringSchema,
    immutableInputHash: Sha256Schema,
  })
  .strict();
export type ValidationPlanItem = z.infer<typeof ValidationPlanItemSchema>;

export const ValidationPlanPayloadSchema = z
  .object({
    validatorSetVersion: NonBlankStringSchema,
    validationSubjectHash: Sha256Schema,
    beatProofValidationObligations: BoundedArray(BeatProofValidationObligationSchema),
    requiredValidators: BoundedArray(ValidationPlanItemSchema).min(1),
  })
  .strict()
  .superRefine((plan, ctx) => {
    for (const index of duplicateIndexes(
      plan.requiredValidators.map((item) => item.validatorId),
    )) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "required validatorId values must be unique",
        path: ["requiredValidators", index, "validatorId"],
      });
    }
  });
export type ValidationPlanPayload = z.infer<typeof ValidationPlanPayloadSchema>;

export const ValidationPlanEnvelopeSchema = z
  .object({
    validationPlanHash: Sha256Schema,
    payload: ValidationPlanPayloadSchema,
  })
  .strict();
export type ValidationPlanEnvelope = z.infer<typeof ValidationPlanEnvelopeSchema>;

export const ValidatorCompletionSchema = z
  .object({
    validatorId: NonBlankStringSchema,
    validatorVersion: NonBlankStringSchema,
    policyVersion: NonBlankStringSchema,
    validationPlanHash: Sha256Schema,
    immutableInputHash: Sha256Schema,
    artifactId: NonBlankStringSchema,
    draftContentHash: Sha256Schema,
    bundleHash: Sha256Schema,
    agentContextId: Sha256Schema,
    producerContextHash: Sha256Schema,
    resultPayloadHash: Sha256Schema,
  })
  .strict();
export type ValidatorCompletion = z.infer<typeof ValidatorCompletionSchema>;

export const BlockingViolationV0Schema = z
  .object({
    code: NonBlankStringSchema,
    evidenceSpans: uniqueStringArray("evidenceSpans must be unique"),
    overridePolicy: z.enum(["NEVER", "EXPLICIT_POLICY_EXCEPTION"]),
  })
  .strict();
export type BlockingViolationV0 = z.infer<typeof BlockingViolationV0Schema>;

/** Frozen validator output; its hash, validity, and blocker count are derived. */
export const ValidatorResultPayloadV0Schema = z
  .object({
    validatorId: NonBlankStringSchema,
    validatorVersion: NonBlankStringSchema,
    policyVersion: NonBlankStringSchema,
    immutableInputHash: Sha256Schema,
    valid: z.boolean(),
    blockingViolations: BoundedArray(BlockingViolationV0Schema),
    craftScore: z.number().finite().optional(),
  })
  .strict()
  .superRefine((result, ctx) => {
    if (result.valid !== (result.blockingViolations.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "valid must be derived from an empty blockingViolations array",
        path: ["valid"],
      });
    }
    if (!result.valid && result.craftScore !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "craftScore is only allowed after hard validation succeeds",
        path: ["craftScore"],
      });
    }
  });
export type ValidatorResultPayloadV0 = z.infer<
  typeof ValidatorResultPayloadV0Schema
>;

export const ValidatorResultEnvelopeV0Schema = z
  .object({
    resultPayloadHash: Sha256Schema,
    payload: ValidatorResultPayloadV0Schema,
  })
  .strict();
export type ValidatorResultEnvelopeV0 = z.infer<
  typeof ValidatorResultEnvelopeV0Schema
>;

export const ValidationAttestationSchema = z
  .object({
    attestationId: NonBlankStringSchema,
    artifactId: NonBlankStringSchema,
    draftContentHash: Sha256Schema,
    bundleHash: Sha256Schema,
    executionContextId: Sha256Schema,
    agentContextId: Sha256Schema,
    producerContextHash: Sha256Schema,
    validationPlanHash: Sha256Schema,
    completionSetHash: Sha256Schema,
    validationPolicyVersion: NonBlankStringSchema,
    resultHash: Sha256Schema,
    blockingViolationCount: NonnegativeIntegerSchema,
  })
  .strict();
export type ValidationAttestation = z.infer<typeof ValidationAttestationSchema>;

const ClaimSchemaSupportV0Schema = z
  .object({
    claimSchemaId: NonBlankStringSchema,
    claimSchemaVersion: NonnegativeIntegerSchema,
  })
  .strict();

const ClaimMatcherSupportV0Schema = z
  .object({
    claimSchemaId: NonBlankStringSchema,
    claimSchemaVersion: NonnegativeIntegerSchema,
    matcherVersion: NonBlankStringSchema,
    matcherKinds: BoundedArray(FrozenClaimMatcherKindSchema).min(1),
  })
  .strict();

const ExpectedStateDeltaSchemaSupportV0Schema = z
  .object({
    schemaId: NonBlankStringSchema,
    schemaVersion: NonnegativeIntegerSchema,
  })
  .strict();

const SupportedRuleSubjectKindsSchema = BoundedArray(
  z.enum(["ENTITY", "ROLE"]),
).min(1).superRefine((values, ctx) => {
  for (const index of duplicateIndexes(values)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "supportedRuleSubjectKinds must be unique",
      path: [index],
    });
  }
  const order = { ENTITY: 0, ROLE: 1 } as const;
  values.forEach((value, index) => {
    if (index > 0 && order[values[index - 1]!] > order[value]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "supportedRuleSubjectKinds must use canonical ENTITY, ROLE order",
        path: [index],
      });
    }
  });
});

/** Minimal executable-support registry. Its envelope hash must be pinned externally. */
export const ValidationSupportRegistryPayloadV0Schema = z
  .object({
    registryVersion: NonBlankStringSchema,
    claimSchemas: BoundedArray(ClaimSchemaSupportV0Schema),
    claimMatchers: BoundedArray(ClaimMatcherSupportV0Schema),
    expectedStateDeltaSchemas: BoundedArray(
      ExpectedStateDeltaSchemaSupportV0Schema,
    ),
    supportedBindingSchemaVersions: uniqueStringArray(
      "supportedBindingSchemaVersions must be unique",
    ).optional(),
    supportedRuleSubjectKinds: SupportedRuleSubjectKindsSchema.optional(),
  })
  .strict();
export type ValidationSupportRegistryPayloadV0 = z.infer<
  typeof ValidationSupportRegistryPayloadV0Schema
>;

export const ValidationSupportRegistryEnvelopeV0Schema = z
  .object({
    registryHash: Sha256Schema,
    payload: ValidationSupportRegistryPayloadV0Schema,
  })
  .strict();
export type ValidationSupportRegistryEnvelopeV0 = z.infer<
  typeof ValidationSupportRegistryEnvelopeV0Schema
>;

export const PinnedReaderDisclosureStateV0Schema = z
  .object({
    readerStateRevision: RevisionRefSchema,
    payload: ReaderDisclosureStateV0Schema,
  })
  .strict();
export type PinnedReaderDisclosureStateV0 = z.infer<
  typeof PinnedReaderDisclosureStateV0Schema
>;

export const DisclosureCandidateFactV0Schema = z
  .object({
    factId: NonBlankStringSchema,
    readerState: PinnedReaderDisclosureStateV0Schema,
  })
  .strict()
  .superRefine((candidate, ctx) => {
    if (candidate.factId !== candidate.readerState.payload.factId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "candidate factId must equal its pinned reader-state factId",
        path: ["readerState", "payload", "factId"],
      });
    }
  });
export type DisclosureCandidateFactV0 = z.infer<
  typeof DisclosureCandidateFactV0Schema
>;

export const DisclosureCandidateFactSetPayloadV0Schema = z
  .object({
    manuscriptSnapshotRevision: RevisionRefSchema,
    candidates: BoundedArray(DisclosureCandidateFactV0Schema),
  })
  .strict()
  .superRefine((set, ctx) => {
    for (const index of duplicateIndexes(set.candidates.map((item) => item.factId))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "candidate factId values must be unique",
        path: ["candidates", index, "factId"],
      });
    }
  });
export type DisclosureCandidateFactSetPayloadV0 = z.infer<
  typeof DisclosureCandidateFactSetPayloadV0Schema
>;

export const DisclosureCandidateFactSetEnvelopeV0Schema = z
  .object({
    candidateFactSetHash: Sha256Schema,
    payload: DisclosureCandidateFactSetPayloadV0Schema,
  })
  .strict();
export type DisclosureCandidateFactSetEnvelopeV0 = z.infer<
  typeof DisclosureCandidateFactSetEnvelopeV0Schema
>;

export const DisclosureEvidenceSetPayloadV0Schema = z
  .object({
    artifactId: NonBlankStringSchema,
    draftContentHash: Sha256Schema,
    evidenceSpanRefs: BoundedArray(RevisionRefSchema),
  })
  .strict();
export type DisclosureEvidenceSetPayloadV0 = z.infer<
  typeof DisclosureEvidenceSetPayloadV0Schema
>;

export const DisclosureEvidenceSetEnvelopeV0Schema = z
  .object({
    evidenceSetHash: Sha256Schema,
    payload: DisclosureEvidenceSetPayloadV0Schema,
  })
  .strict();
export type DisclosureEvidenceSetEnvelopeV0 = z.infer<
  typeof DisclosureEvidenceSetEnvelopeV0Schema
>;

export const DisclosureDeltaV0Schema = z
  .object({
    factId: NonBlankStringSchema,
    mode: z.enum(["HINT", "EXPLICIT"]),
    evidenceSpanRefs: BoundedArray(RevisionRefSchema).min(1),
    baseReaderStateRevision: RevisionRefSchema,
    nextState: z.enum(["HINTED", "EXPLICIT"]),
  })
  .strict()
  .superRefine((delta, ctx) => {
    if (
      (delta.mode === "HINT" && delta.nextState !== "HINTED") ||
      (delta.mode === "EXPLICIT" && delta.nextState !== "EXPLICIT")
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "mode must determine nextState",
        path: ["nextState"],
      });
    }
  });
export type DisclosureDeltaV0 = z.infer<typeof DisclosureDeltaV0Schema>;

export const DisclosureDeltaSetPayloadV0Schema = z
  .object({
    artifactId: NonBlankStringSchema,
    draftContentHash: Sha256Schema,
    manuscriptSnapshotRevision: RevisionRefSchema,
    deltas: BoundedArray(DisclosureDeltaV0Schema),
    candidateFactSetHash: Sha256Schema,
    evidenceSetHash: Sha256Schema,
    extractionPolicyVersion: NonBlankStringSchema,
  })
  .strict()
  .superRefine((set, ctx) => {
    for (const index of duplicateIndexes(set.deltas.map((delta) => delta.factId))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "at most one disclosure delta is allowed per fact",
        path: ["deltas", index, "factId"],
      });
    }
  });
export type DisclosureDeltaSetPayloadV0 = z.infer<
  typeof DisclosureDeltaSetPayloadV0Schema
>;

export const DisclosureDeltaSetEnvelopeV0Schema = z
  .object({
    disclosureDeltaSetHash: Sha256Schema,
    payload: DisclosureDeltaSetPayloadV0Schema,
  })
  .strict();
export type DisclosureDeltaSetEnvelopeV0 = z.infer<
  typeof DisclosureDeltaSetEnvelopeV0Schema
>;

export const DisclosureDeltaAttestationV0Schema = z
  .object({
    artifactId: NonBlankStringSchema,
    draftContentHash: Sha256Schema,
    executionContextId: Sha256Schema,
    validationAttestationId: NonBlankStringSchema,
    disclosureDeltaSetHash: Sha256Schema,
    extractorVersion: NonBlankStringSchema,
    disclosureReducerVersion: NonBlankStringSchema,
  })
  .strict();
export type DisclosureDeltaAttestationV0 = z.infer<
  typeof DisclosureDeltaAttestationV0Schema
>;
