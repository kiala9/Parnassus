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
    /** recordHash of the SHADOW LAUNCH this plan belongs to. */
    parentLaunchRecordHash: Sha256Schema,
    frozenInputHash: Sha256Schema,
    candidateHash: Sha256Schema.nullable(),
    compileHash: Sha256Schema.nullable(),
    /**
     * Digest of the legacy *compile* chain, distinct from `legacyOutputHash`
     * (which digests the planner output). The gate binds it to the dual-run
     * `legacyPromptHash`, so a spliced legacy result cannot ride along.
     */
    legacyCompileHash: Sha256Schema.nullable(),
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
/**
 * Whether one side of the dual run produced a result the other side can be
 * compared against. `UNAVAILABLE` means the run never happened — it is not a
 * weaker form of "ran and was blocked" and must never be read as one.
 */
export const WriterContextShadowComparabilityV0Schema = z.enum([
  "COMPARED",
  "UNAVAILABLE",
]);
export type WriterContextShadowComparabilityV0 = z.infer<
  typeof WriterContextShadowComparabilityV0Schema
>;

export const WriterContextShadowRoutePlanDiffV0Schema = z
  .object({
    unexplainedDivergenceCodes: z.array(NonBlankStringSchema),
    postPlanConsistentWithSignals: z.boolean(),
    legacyRequiredRefSetHash: Sha256Schema.nullable(),
    v2RequiredRefSetHash: Sha256Schema.nullable(),
    legacyBlocked: z.boolean(),
    v2Blocked: z.boolean(),
    legacyComparability: WriterContextShadowComparabilityV0Schema,
    v2Comparability: WriterContextShadowComparabilityV0Schema,
    /** Null whenever no real legacy routing decision was captured. */
    legacyRouteFingerprint: Sha256Schema.nullable(),
    v2RouteFingerprint: Sha256Schema.nullable(),
    /** True only when both fingerprints exist and were actually diffed. */
    routeFingerprintCompared: z.boolean(),
  })
  .strict();
export type WriterContextShadowRoutePlanDiffV0 = z.infer<
  typeof WriterContextShadowRoutePlanDiffV0Schema
>;

/**
 * One measured isolation boundary. `UNOBSERVED` is the only honest value for a
 * boundary nothing instrumented: absence of evidence is never evidence of
 * absence, so the gate must treat it exactly as harshly as an observed write.
 */
export const WriterContextShadowIsolationObservationV0Schema = z.enum([
  "NO_WRITE_OBSERVED",
  "WRITE_OBSERVED",
  "UNOBSERVED",
]);
export type WriterContextShadowIsolationObservationV0 = z.infer<
  typeof WriterContextShadowIsolationObservationV0Schema
>;

/** The five authority boundaries a SHADOW dual-run is forbidden to cross. */
export const WRITER_CONTEXT_SHADOW_ISOLATION_BOUNDARIES_V0 = [
  "CHAPTER_SPEC_ACCEPTANCE",
  "READY_MANIFEST",
  "ARCHIVE",
  "AUTHORITY_MINT",
  "RUN_STATE",
] as const;
export type WriterContextShadowIsolationBoundaryV0 =
  (typeof WRITER_CONTEXT_SHADOW_ISOLATION_BOUNDARIES_V0)[number];

/**
 * Which boundary has to have been instrumented for each observation field to
 * mean anything. Single source of truth for the schema, the harness probe and
 * the gate, so the three cannot drift into disagreeing about what is measured.
 */
export const WRITER_CONTEXT_SHADOW_ISOLATION_FIELD_BOUNDARIES_V0 = Object.freeze([
  Object.freeze(["chapterSpecAcceptance", "CHAPTER_SPEC_ACCEPTANCE"]),
  Object.freeze(["readyManifestWrite", "READY_MANIFEST"]),
  Object.freeze(["archiveWrite", "ARCHIVE"]),
  Object.freeze(["authorityMint", "AUTHORITY_MINT"]),
  Object.freeze(["runStateMutation", "RUN_STATE"]),
]) as readonly (readonly [
  (
    | "chapterSpecAcceptance"
    | "readyManifestWrite"
    | "archiveWrite"
    | "authorityMint"
    | "runStateMutation"
  ),
  WriterContextShadowIsolationBoundaryV0,
])[];

/**
 * `<BOUNDARY>:<evidence id>`, where the boundary is one of the five and the
 * evidence id names the seam that produced the observation. A free-form string
 * is not evidence of anything, so the contract will not carry one.
 */
const WriterContextShadowBoundaryEvidenceV0Schema = z
  .string()
  .refine((value) => {
    const separator = value.indexOf(":");
    if (separator <= 0) return false;
    const boundary = value.slice(0, separator);
    const evidenceId = value.slice(separator + 1);
    return (WRITER_CONTEXT_SHADOW_ISOLATION_BOUNDARIES_V0 as readonly string[]).includes(boundary)
      && evidenceId.trim().length > 0;
  }, "boundary evidence must read <BOUNDARY>:<evidence id> for one of the five isolation boundaries");

/**
 * Measured authority-isolation evidence for one SHADOW dual-run, bound to the
 * same identity hashes as the plan record. Every field is an observation from
 * an instrumented boundary — never a claim asserted by the code under test.
 *
 * A field may only report a measurement (`NO_WRITE_OBSERVED` /
 * `WRITE_OBSERVED`) when `observedBoundaries` carries an entry for its
 * boundary, and may only report `UNOBSERVED` when it does not. That
 * biconditional is what stops a record from claiming clean isolation it never
 * instrumented.
 */
export const WriterContextShadowAuthorityIsolationV0Schema = z
  .object({
    schemaVersion: z.literal("shadow-authority-isolation-v0"),
    bookId: NonBlankStringSchema,
    runId: NonBlankStringSchema,
    chapter: z.number().int().nonnegative(),
    frozenInputHash: Sha256Schema,
    candidateHash: Sha256Schema.nullable(),
    /** Identifiers of the boundaries that were actually instrumented. */
    observedBoundaries: z.array(WriterContextShadowBoundaryEvidenceV0Schema),
    chapterSpecAcceptance: WriterContextShadowIsolationObservationV0Schema,
    readyManifestWrite: WriterContextShadowIsolationObservationV0Schema,
    archiveWrite: WriterContextShadowIsolationObservationV0Schema,
    authorityMint: WriterContextShadowIsolationObservationV0Schema,
    runStateMutation: WriterContextShadowIsolationObservationV0Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const instrumented = new Set(
      value.observedBoundaries.map((entry) => entry.slice(0, entry.indexOf(":"))),
    );
    for (const [field, boundary] of WRITER_CONTEXT_SHADOW_ISOLATION_FIELD_BOUNDARIES_V0) {
      const hasEvidence = instrumented.has(boundary);
      if (value[field] === "UNOBSERVED" && hasEvidence) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `${field} reports UNOBSERVED while ${boundary} boundary evidence is present`,
        });
      }
      if (value[field] !== "UNOBSERVED" && !hasEvidence) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `${field} claims a measurement with no ${boundary} boundary evidence`,
        });
      }
    }
  });
export type WriterContextShadowAuthorityIsolationV0 = z.infer<
  typeof WriterContextShadowAuthorityIsolationV0Schema
>;

export const WriterContextShadowCompileTelemetryV0Schema =
  WriterContextLaunchTelemetryCommonV0Schema.extend({
    stage: z.literal("SHADOW_COMPILE"),
    mode: z.literal("SHADOW"),
    /** recordHash of the SHADOW LAUNCH this dual run belongs to. */
    parentLaunchRecordHash: Sha256Schema,
    /** recordHash of the SHADOW_PLAN this dual run compiled from. */
    parentPlanRecordHash: Sha256Schema,
    legacyPromptHash: Sha256Schema.nullable(),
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
