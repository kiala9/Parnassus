import { z } from "zod";

const NonBlankStringSchema = z.string().trim().min(1);

/** Serialized lowercase SHA-256 digest. */
export const Sha256Schema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export type Sha256 = z.infer<typeof Sha256Schema>;

/** Immutable identity for one pinned authority artifact revision. */
export const RevisionRefSchema = z
  .object({
    authority: NonBlankStringSchema,
    artifactId: NonBlankStringSchema,
    revision: NonBlankStringSchema,
    contentHash: Sha256Schema,
  })
  .strict();
export type RevisionRef = z.infer<typeof RevisionRefSchema>;

export const EmergencyContextReceiptRequiredRefSchema = z
  .object({
    refId: NonBlankStringSchema,
    sourceRevision: RevisionRefSchema,
    projectionHash: Sha256Schema,
    projectionRendererVersion: NonBlankStringSchema,
    canonicalEmittedBytesHash: Sha256Schema,
    framedSegmentId: NonBlankStringSchema,
    byteStart: z.number().int().nonnegative(),
    byteLength: z.number().int().positive(),
    finalPromptSpanHash: Sha256Schema,
  })
  .strict();
export type EmergencyContextReceiptRequiredRef = z.infer<
  typeof EmergencyContextReceiptRequiredRefSchema
>;

/** Phase -1 proof that every required projection reached the serialized prompt. */
export const EmergencyContextReceiptSchema = z
  .object({
    promptSerializationVersion: NonBlankStringSchema,
    requiredRefSetHash: Sha256Schema,
    injectedRequiredProjectionSetHash: Sha256Schema,
    finalPromptHash: Sha256Schema,
    requiredRefs: z.array(EmergencyContextReceiptRequiredRefSchema),
  })
  .strict()
  .superRefine((receipt, ctx) => {
    const refIds = new Set<string>();
    const framedSegmentIds = new Set<string>();

    for (let index = 0; index < receipt.requiredRefs.length; index += 1) {
      const ref = receipt.requiredRefs[index]!;
      if (refIds.has(ref.refId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "refId must be unique within a receipt",
          path: ["requiredRefs", index, "refId"],
        });
      }
      refIds.add(ref.refId);

      if (framedSegmentIds.has(ref.framedSegmentId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "framedSegmentId must be unique within a receipt",
          path: ["requiredRefs", index, "framedSegmentId"],
        });
      }
      framedSegmentIds.add(ref.framedSegmentId);
    }

    const ranges = receipt.requiredRefs
      .map((ref, index) => ({
        index,
        start: ref.byteStart,
        end: ref.byteStart + ref.byteLength,
      }))
      .sort((left, right) => left.start - right.start);

    for (let index = 1; index < ranges.length; index += 1) {
      const previous = ranges[index - 1]!;
      const current = ranges[index]!;
      if (current.start < previous.end) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "declared byte ranges must not overlap",
          path: ["requiredRefs", current.index, "byteStart"],
        });
      }
    }
  });
export type EmergencyContextReceipt = z.infer<typeof EmergencyContextReceiptSchema>;

export const LengthMetricSchema = z.enum([
  "CJK_CONTENT_CHARS",
  "UNICODE_GRAPHEMES",
  "SEGMENTED_WORDS",
]);
export type LengthMetric = z.infer<typeof LengthMetricSchema>;

export const LengthContractSchema = z
  .object({
    target: z.number().int().positive(),
    minAcceptable: z.number().int().nonnegative(),
    metric: LengthMetricSchema,
    includePunctuation: z.boolean(),
    countingPolicyVersion: NonBlankStringSchema,
  })
  .strict()
  .superRefine((contract, ctx) => {
    if (contract.minAcceptable > contract.target) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "minAcceptable must be <= target",
        path: ["minAcceptable"],
      });
    }
  });
export type LengthContract = z.infer<typeof LengthContractSchema>;

/** Writer context standard errors from design spec section 12. */
export const WriterContextErrorCodeSchema = z.enum([
  "INCOMPLETE_CONTEXT_CONTRACT",
  "CONTRACT_EDGE_MISMATCH",
  "UNBOUND_CODEX_MENTION",
  "UNRESOLVED_REF",
  "UNSUPPORTED_PROJECTION",
  "UNSUPPORTED_CANON_CONSTRAINT",
  "UNVALIDATED_HARD_CLAIM",
  "AMBIGUOUS_FACT",
  "POLICY_CONFLICT",
  "DISCLOSURE_CONFLICT",
  "DISCLOSURE_COVERAGE_UNAVAILABLE",
  "POV_POLICY_CONFLICT",
  "POV_COVERAGE_UNAVAILABLE",
  "AMBIGUOUS_KNOWLEDGE",
  "EMERGENCY_SCOPE_BLOCKED",
  "EMERGENCY_CORE_OVER_BUDGET",
  "EMERGENCY_RECEIPT_MISMATCH",
  "STALE_CONTEXT",
  "CONTEXT_HASH_MISMATCH",
  "PROJECTION_PERIMETER_VIOLATION",
  "CONTEXT_WORK_LIMIT",
  "CONTEXT_DEADLINE_EXCEEDED",
  "DEPENDENCY_REBUILD_REQUIRED",
  "CORE_OVER_BUDGET",
  "VALIDATION_PLAN_INCOMPLETE",
  "VALIDATOR_COMPLETION_MISMATCH",
  "DELTA_ATTESTATION_STALE",
  "REPLAY_STALE",
  "OPTIONAL_SOURCE_CONFLICT",
  "ABORTED_RESTART_REQUIRED",
  "LENGTH_FAIL",
  "CANON_CONFLICT",
  "DISCLOSURE_LEAK",
  "POV_KNOWLEDGE_LEAK",
  "BEAT_MISSING",
]);
export type WriterContextErrorCode = z.infer<typeof WriterContextErrorCodeSchema>;
