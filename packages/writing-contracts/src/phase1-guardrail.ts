import { z } from "zod";
import { PipelinePhaseSchema } from "./pipeline.js";
import {
  Phase1RouteAuthorityDescriptorSchema,
  ResolvedRouteSchema,
} from "./routing.js";
import {
  EmergencyContextReceiptSchema,
  Sha256Schema,
  WriterContextErrorCodeSchema,
} from "./writer-context-contract.js";

export const PHASE1_GUARDRAIL_SCHEMA_VERSION = 1 as const;

export const Phase1GuardrailLifecycleStatusSchema = z.enum([
  "CONTEXT_READY",
  "PROMPT_VERIFIED",
  "VALIDATED",
  "BLOCKED",
]);

export const Phase1GuardrailBlockerSchema = z
  .object({
    code: WriterContextErrorCodeSchema,
    reason: z.string().trim().min(1),
    refId: z.string().trim().min(1).optional(),
    actualCount: z.number().int().nonnegative().optional(),
    requiredMinimum: z.number().int().nonnegative().optional(),
  })
  .strict();

const AvailabilitySchema = z.enum(["AVAILABLE", "UNAVAILABLE"]);

export const Phase1GuardrailValidatorCoverageSchema = z
  .object({
    requiredRefResolution: AvailabilitySchema,
    receiptByteVerification: AvailabilitySchema,
    lengthPolicy: z.discriminatedUnion("coverage", [
      z.object({ coverage: z.literal("UNAVAILABLE") }).strict(),
      z
        .object({
          coverage: z.literal("AVAILABLE"),
          countingPolicyVersion: z.string().trim().min(1),
          actualCount: z.number().int().nonnegative(),
          minimumRequired: z.number().int().nonnegative(),
        })
        .strict(),
    ]),
  })
  .strict();

const COMPOSE_BLOCKERS = new Set([
  "UNRESOLVED_REF",
  "UNSUPPORTED_PROJECTION",
  "EMERGENCY_SCOPE_BLOCKED",
  "EMERGENCY_CORE_OVER_BUDGET",
]);

export const Phase1GuardrailSnapshotSchema = z
  .object({
    schemaVersion: z.literal(PHASE1_GUARDRAIL_SCHEMA_VERSION),
    runId: z.string().trim().min(1),
    chapter: z.number().int().nonnegative(),
    lifecycleStatus: Phase1GuardrailLifecycleStatusSchema,
    stage: PipelinePhaseSchema,
    resolvedRefIds: z.array(z.string().trim().min(1)),
    requiredRefSetHash: Sha256Schema,
    emergencyContextReceipt: EmergencyContextReceiptSchema.optional(),
    blocker: Phase1GuardrailBlockerSchema.optional(),
    validatorCoverage: Phase1GuardrailValidatorCoverageSchema,
    routeAuthority: Phase1RouteAuthorityDescriptorSchema,
    selectedRoute: ResolvedRouteSchema.optional(),
    writerInvocationCount: z.number().int().nonnegative(),
    writerModelCallCount: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((snapshot, ctx) => {
    const sorted = [...snapshot.resolvedRefIds].sort((left, right) => left.localeCompare(right));
    if (new Set(snapshot.resolvedRefIds).size !== snapshot.resolvedRefIds.length
      || sorted.some((id, index) => id !== snapshot.resolvedRefIds[index])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolvedRefIds"],
        message: "resolvedRefIds must be unique and sorted",
      });
    }

    if (snapshot.lifecycleStatus === "BLOCKED" && snapshot.blocker === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["blocker"], message: "BLOCKED requires blocker" });
    }
    if (snapshot.lifecycleStatus !== "BLOCKED" && snapshot.blocker !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["blocker"], message: "non-BLOCKED forbids blocker" });
    }
    if (
      (snapshot.lifecycleStatus === "PROMPT_VERIFIED" || snapshot.lifecycleStatus === "VALIDATED")
      && snapshot.emergencyContextReceipt === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["emergencyContextReceipt"],
        message: `${snapshot.lifecycleStatus} requires receipt`,
      });
    }

    const receipt = snapshot.emergencyContextReceipt;
    if (receipt !== undefined) {
      const receiptIds = receipt.requiredRefs.map((ref) => ref.refId).sort((a, b) => a.localeCompare(b));
      if (receipt.requiredRefSetHash !== snapshot.requiredRefSetHash) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["requiredRefSetHash"],
          message: "snapshot and receipt required-ref hashes must agree",
        });
      }
      if (receiptIds.length !== snapshot.resolvedRefIds.length
        || receiptIds.some((id, index) => id !== snapshot.resolvedRefIds[index])) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["resolvedRefIds"],
          message: "snapshot and receipt required-ref sets must agree",
        });
      }
    }

    if (
      snapshot.stage === "composing"
      && snapshot.blocker !== undefined
      && COMPOSE_BLOCKERS.has(snapshot.blocker.code)
      && (snapshot.writerInvocationCount !== 0 || snapshot.writerModelCallCount !== 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["writerInvocationCount"],
        message: "compose context blockers require both Writer counts to be zero",
      });
    }
    if (snapshot.writerModelCallCount > 0 && snapshot.writerInvocationCount === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["writerModelCallCount"],
        message: "Writer model calls require a formal Writer invocation",
      });
    }
  });

export type Phase1GuardrailSnapshot = z.infer<typeof Phase1GuardrailSnapshotSchema>;
