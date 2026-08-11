import { z } from "zod";
import { Sha256Schema } from "./writer-context-contract.js";

const NonBlankStringSchema = z.string().trim().min(1);

export const WriterContextLaunchModeV0Schema = z.enum([
  "LEGACY",
  "SHADOW",
  "FORMAL_CANARY",
]);
export type WriterContextLaunchModeV0 = z.infer<
  typeof WriterContextLaunchModeV0Schema
>;

/** Explicit archive protocol. Missing is not proof of a pre-launch-mode archive. */
export const RunArchiveProtocolV0Schema = z.enum([
  "pre-writer-context-launch-v0",
  "writer-context-launch-v0",
]);
export type RunArchiveProtocolV0 = z.infer<typeof RunArchiveProtocolV0Schema>;

/**
 * Write-once run-genesis launch authority payload. Issuance is owned by the
 * Pipeline launch-authority journal; the per-run sidecar is only a cache that
 * must match journal attestation during recovery.
 */
export const WriterContextRunGenesisAuthorityV0Schema = z
  .object({
    schemaVersion: z.literal("writer-context-run-genesis-v0"),
    runId: NonBlankStringSchema,
    bookId: NonBlankStringSchema,
    chapter: z.number().int().nonnegative(),
    mode: WriterContextLaunchModeV0Schema,
    authorityHash: Sha256Schema,
  })
  .strict();
export type WriterContextRunGenesisAuthorityV0 = z.infer<
  typeof WriterContextRunGenesisAuthorityV0Schema
>;

export const WriterContextLaunchTelemetryStageV0Schema = z.enum([
  "LAUNCH",
  "SHADOW_PLAN",
  "SHADOW_COMPILE",
  "CANARY_PREFLIGHT",
]);
export type WriterContextLaunchTelemetryStageV0 = z.infer<
  typeof WriterContextLaunchTelemetryStageV0Schema
>;

export const WriterContextFormalCanaryUniverseV0Schema = z.enum([
  "EMPTY",
  "SCALAR",
  "INELIGIBLE",
]);
export type WriterContextFormalCanaryUniverseV0 = z.infer<
  typeof WriterContextFormalCanaryUniverseV0Schema
>;

export const WriterContextLaunchBlockerV0Schema = z
  .object({
    code: NonBlankStringSchema,
    detail: NonBlankStringSchema,
  })
  .strict();
export type WriterContextLaunchBlockerV0 = z.infer<
  typeof WriterContextLaunchBlockerV0Schema
>;

const WriterContextLaunchTelemetryCommonV0Schema = z
  .object({
    schemaVersion: z.literal("writer-context-launch-telemetry-v0"),
    runId: NonBlankStringSchema,
    bookId: NonBlankStringSchema,
    chapter: z.number().int().nonnegative(),
    recordHash: Sha256Schema,
  })
  .strict();

export const WriterContextLaunchRunTelemetryV0Schema =
  WriterContextLaunchTelemetryCommonV0Schema.extend({
    stage: z.literal("LAUNCH"),
    mode: WriterContextLaunchModeV0Schema,
    launchConfigHash: Sha256Schema,
  }).strict();
export type WriterContextLaunchRunTelemetryV0 = z.infer<
  typeof WriterContextLaunchRunTelemetryV0Schema
>;

export const WriterContextShadowPlanTelemetryV0Schema =
  WriterContextLaunchTelemetryCommonV0Schema.extend({
    stage: z.literal("SHADOW_PLAN"),
    mode: z.literal("SHADOW"),
    frozenInputHash: Sha256Schema,
    candidateHash: Sha256Schema.nullable(),
    compileHash: Sha256Schema.nullable(),
    legacyOutputHash: Sha256Schema,
    blocker: WriterContextLaunchBlockerV0Schema.nullable(),
  }).strict();
export type WriterContextShadowPlanTelemetryV0 = z.infer<
  typeof WriterContextShadowPlanTelemetryV0Schema
>;

/**
 * Dual-run compile comparison for SHADOW mode (spec §10.4 / Task 21).
 * Telemetry-only: never grants acceptance or launch authority.
 */
export const WriterContextShadowRoutePlanDiffV0Schema = z
  .object({
    unexplainedDivergenceCodes: z.array(NonBlankStringSchema),
    postPlanConsistentWithSignals: z.boolean(),
    legacyRequiredRefSetHash: Sha256Schema,
    v2RequiredRefSetHash: Sha256Schema,
    legacyBlocked: z.boolean(),
    v2Blocked: z.boolean(),
    legacyRouteFingerprint: Sha256Schema,
    v2RouteFingerprint: Sha256Schema.nullable(),
  })
  .strict();
export type WriterContextShadowRoutePlanDiffV0 = z.infer<
  typeof WriterContextShadowRoutePlanDiffV0Schema
>;

/**
 * Positive proof that a SHADOW dual-run produced zero authority/READY/archive
 * side effects, bound to the same identity hashes as the plan record.
 */
export const WriterContextShadowAuthorityIsolationV0Schema = z
  .object({
    schemaVersion: z.literal("shadow-authority-isolation-v0"),
    bookId: NonBlankStringSchema,
    runId: NonBlankStringSchema,
    chapter: z.number().int().nonnegative(),
    frozenInputHash: Sha256Schema,
    candidateHash: Sha256Schema.nullable(),
    acceptedChapterSpec: z.literal(false),
    readyManifestWritten: z.literal(false),
    archiveWritten: z.literal(false),
    authorityMinted: z.literal(false),
    runStateMutated: z.literal(false),
  })
  .strict();
export type WriterContextShadowAuthorityIsolationV0 = z.infer<
  typeof WriterContextShadowAuthorityIsolationV0Schema
>;

export const WriterContextShadowCompileTelemetryV0Schema =
  WriterContextLaunchTelemetryCommonV0Schema.extend({
    stage: z.literal("SHADOW_COMPILE"),
    mode: z.literal("SHADOW"),
    legacyPromptHash: Sha256Schema,
    v2BundleHash: Sha256Schema.nullable(),
    routePlanDiff: WriterContextShadowRoutePlanDiffV0Schema,
    blockerCodes: z.array(NonBlankStringSchema),
    authorityIsolation: WriterContextShadowAuthorityIsolationV0Schema,
  }).strict();
export type WriterContextShadowCompileTelemetryV0 = z.infer<
  typeof WriterContextShadowCompileTelemetryV0Schema
>;

export const WriterContextFormalCanaryPreflightTelemetryV0Schema =
  WriterContextLaunchTelemetryCommonV0Schema.extend({
    stage: z.literal("CANARY_PREFLIGHT"),
    mode: z.literal("FORMAL_CANARY"),
    frozenInputHash: Sha256Schema,
    universe: WriterContextFormalCanaryUniverseV0Schema,
    eligible: z.boolean(),
    planningCatalogHash: Sha256Schema.nullable(),
    validationSupportHash: Sha256Schema.nullable(),
    blocker: WriterContextLaunchBlockerV0Schema.nullable(),
  })
    .strict()
    .superRefine((value, ctx) => {
      if (value.eligible !== (value.universe !== "INELIGIBLE")) {
        ctx.addIssue({
          code: "custom",
          path: ["eligible"],
          message: "eligible must match the closed canary universe",
        });
      }
      if (value.eligible && value.blocker !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["blocker"],
          message: "eligible canary preflight cannot carry a blocker",
        });
      }
      if (!value.eligible && value.blocker === null) {
        ctx.addIssue({
          code: "custom",
          path: ["blocker"],
          message: "ineligible canary preflight requires a blocker",
        });
      }
    });
export type WriterContextFormalCanaryPreflightTelemetryV0 = z.infer<
  typeof WriterContextFormalCanaryPreflightTelemetryV0Schema
>;

export const WriterContextLaunchTelemetryV0Schema = z.discriminatedUnion(
  "stage",
  [
    WriterContextLaunchRunTelemetryV0Schema,
    WriterContextShadowPlanTelemetryV0Schema,
    WriterContextShadowCompileTelemetryV0Schema,
    WriterContextFormalCanaryPreflightTelemetryV0Schema,
  ],
);
export type WriterContextLaunchTelemetryV0 = z.infer<
  typeof WriterContextLaunchTelemetryV0Schema
>;
