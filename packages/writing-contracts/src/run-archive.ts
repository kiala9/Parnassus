/**
 * Run archive — the on-disk recording of one pipeline run, replayable as a
 * live "theatre" (P6-3a). One run = one chapter launch; same-chapter re-runs
 * are separate runs. Stored as <bookRoot>/.swarm/runs/<runId>/events.jsonl
 * (one event per line) + meta.json.
 *
 * `t` is milliseconds since run start, so replay can reproduce the original
 * cadence. `delta` rows carry THROTTLE-MERGED segments (not raw tokens).
 */
import { z } from "zod";
import { AuditReportSchema } from "./audit.js";
import { Phase1GuardrailSnapshotSchema } from "./phase1-guardrail.js";
import {
  RunArchiveProtocolV0Schema,
  WriterContextLaunchModeV0Schema,
  WriterContextLaunchTelemetryV0Schema,
} from "./writer-context-launch.js";

export const StreamChannelSchema = z.enum(["text", "thinking"]);
export type StreamChannel = z.infer<typeof StreamChannelSchema>;

export const RunSessionStatusSchema = z.enum([
  "running",
  "completed",
  "aborted",
  "errored",
  "staged",
  "purged",
]);
export type RunSessionStatus = z.infer<typeof RunSessionStatusSchema>;

export const StagedReasonSchema = z.enum([
  "user-cancelled",
  "stage-error",
  "contract-violation",
  "manual-pause",
]);
export type StagedReason = z.infer<typeof StagedReasonSchema>;

export const StagedActionSchema = z.enum(["resume", "retry", "release", "purge"]);
export type StagedAction = z.infer<typeof StagedActionSchema>;

/**
 * SP-D Task 5: Formalized gateSurface schema.
 *
 * Replaces `z.unknown().optional()` with a structural discriminated union that
 * validates the 4 gate-surface variants produced by the pipeline:
 *
 * 1. **coexisting-gates** — `{ kind: 'coexisting-gates', reviseGate, continuityGate, continuitySettled }`
 *    Composite surface when revise + continuity gates coexist at awaiting_decisions.
 * 2. **revising-recovery** — `{ kind: 'revising-recovery', reviseInput }`
 *    Recovery surface for the revising phase.
 * 3. **revise-gate** — a revise-gate-pending payload (has `reviseIssues` array, no `kind`).
 *    Pure revise gate at awaiting_decisions.
 * 4. **continuity-gate** — a continuity-audit-gate surface (has `pending` + required `source`, no `kind`).
 *    Continuity gate at awaiting_continuity_acceptance.
 *
 * Variants 3 and 4 are distinguished structurally (no `kind` discriminator);
 * the union tries coexisting-gates/revising-recovery first (discriminated by
 * `kind`), then falls back to the structural shapes. Unknown `kind` values are
 * rejected (not matched by the structural variants).
 */
export const GateSurfaceSchema = z.union([
  // Variant 1: coexisting-gates (discriminated by kind)
  z.object({
    kind: z.literal("coexisting-gates"),
    reviseGate: z.unknown(),
    continuityGate: z.unknown(),
    continuitySettled: z.boolean(),
  }),
  // Variant 2: revising-recovery (discriminated by kind)
  z.object({
    kind: z.literal("revising-recovery"),
    reviseInput: z.unknown(),
  }),
  // Variant 3: revise-gate (structural — has reviseIssues array, no kind field)
  z.object({
    reviseIssues: z.array(z.unknown()),
  }).passthrough(),
  // Variant 4: continuity-gate (structural — has pending + required source, no kind field)
  z.object({
    pending: z.unknown(),
    source: z.enum(["serial-gate", "sidecar"]),
    phase: z.string().optional(),
  }).passthrough(),
]).refine(
  // Reject objects with an unknown `kind` that slipped through variants 3/4
  // (they have no `kind` field; an object with `kind: 'unknown'` + reviseIssues
  // or pending would otherwise be accepted by the structural variants).
  (val) => {
    if (typeof val !== "object" || val === null) return true
    const kind = (val as { kind?: unknown }).kind
    if (kind === undefined) return true
    return kind === "coexisting-gates" || kind === "revising-recovery"
  },
  { message: "unknown gateSurface kind discriminator" },
)
export type GateSurface = z.infer<typeof GateSurfaceSchema>

export const RunStagedInfoSchema = z.object({
  reason: StagedReasonSchema,
  phase: z.string(),
  message: z.string().optional(),
  recoverable: z.boolean(),
  availableActions: z.array(StagedActionSchema),
  gateSurface: GateSurfaceSchema.optional(),
  partialAttemptId: z.string().optional(),
  partialHash: z.string().optional(),
});
export type RunStagedInfo = z.infer<typeof RunStagedInfoSchema>;

export const CheckpointStatusSchema = z.enum([
  "partial",
  "completed",
  "failed",
  "released",
]);
export type CheckpointStatus = z.infer<typeof CheckpointStatusSchema>;

export const CheckpointProductKindSchema = z.enum([
  "plan",
  "composer-context",
  "chapter-draft",
  "extractor-output",
  "reconciler-proposal",
  "audit-report",
  "revision-draft",
  "continuity-patch-guard",
  "consolidation-proposal",
  "continuity-review",
  "draft-snapshot",
  "revision-attempt",
  "length-validation",
]);
export type CheckpointProductKind = z.infer<typeof CheckpointProductKindSchema>;

export const RunStageCheckpointSchema = z.object({
  runId: z.string(),
  chapter: z.number().int().nonnegative(),
  stage: z.string(),
  agent: z.string(),
  attempt: z.number().int().positive(),
  status: CheckpointStatusSchema,
  productKind: CheckpointProductKindSchema,
  productRef: z.string(),
  sessionId: z.string().optional(),
  parentSessionId: z.string().optional(),
  startedAt: z.number().int().nonnegative(),
  endedAt: z.number().int().nonnegative().optional(),
  errorMessage: z.string().optional(),
});
export type RunStageCheckpoint = z.infer<typeof RunStageCheckpointSchema>;

const TokensSchema = z.object({
  prompt: z.number().int().nonnegative(),
  completion: z.number().int().nonnegative(),
});

const EditOpRangeSchema = z.object({
  baselineRevision: z.string(),
  charStart: z.number().int().nonnegative(),
  charEnd: z.number().int().nonnegative(),
  lineStart: z.number().int().positive().optional(),
  lineEnd: z.number().int().positive().optional(),
});

const EditOpStatsSchema = z.object({
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
});

const EditOpErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
});

const ArchiveSeqField = {
  seq: z.number().int().nonnegative().optional(),
};

const DraftAttemptEventBaseSchema = z.object({
  ...ArchiveSeqField,
  type: z.literal("draft-attempt"),
  t: z.number().int().nonnegative(),
  runId: z.string(),
  chapter: z.number().int().nonnegative(),
  attemptId: z.string(),
  parentAttemptId: z.string().optional(),
  agent: z.enum(["writer", "reviser", "user", "importer"]),
  stage: z.enum(["writing", "revising", "manual-edit", "import"]),
  issueIds: z.array(z.string()).default([]),
  // TBO Ship1 B4 — structured termination cause, additive/optional:
  // archived events without it replay unchanged.
  causeCategory: z.enum(["cancelled", "tool-fail", "provider-error", "stage-error"]).optional(),
});

function isRootDraftAttempt(value: {
  readonly agent: string;
  readonly stage: string;
}): boolean {
  return (
    (value.agent === "writer" && value.stage === "writing") ||
    (value.agent === "importer" && value.stage === "import")
  );
}

const DraftAttemptWorkingEventSchema = DraftAttemptEventBaseSchema.extend({
  status: z.literal("working"),
  parentRevision: z.string().optional(),
  revision: z.string().optional(),
  reason: z.string().optional(),
}).superRefine((value, ctx) => {
  if (!isRootDraftAttempt(value) && value.parentRevision === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["parentRevision"],
      message: "working draft-attempt requires parentRevision unless it is a writer/import root",
    });
  }
});

const DraftAttemptCommittedEventSchema = DraftAttemptEventBaseSchema.extend({
  status: z.literal("committed"),
  revision: z.string(),
  parentRevision: z.string().optional(),
  reason: z.string().optional(),
}).superRefine((value, ctx) => {
  if ((value.agent === "reviser" || value.agent === "user") && value.parentRevision === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["parentRevision"],
      message: "committed reviser/user draft-attempt requires parentRevision",
    });
  }
});

const DraftAttemptFailedEventSchema = DraftAttemptEventBaseSchema.extend({
  status: z.literal("failed"),
  reason: z.string(),
  revision: z.string().optional(),
  parentRevision: z.string().optional(),
});

const DraftAttemptAbortedEventSchema = DraftAttemptEventBaseSchema.extend({
  status: z.literal("aborted"),
  reason: z.string(),
  revision: z.string().optional(),
  parentRevision: z.string().optional(),
});

const DraftAttemptEventSchema = z.discriminatedUnion("status", [
  DraftAttemptWorkingEventSchema,
  DraftAttemptCommittedEventSchema,
  DraftAttemptFailedEventSchema,
  DraftAttemptAbortedEventSchema,
]);

export const RunArchiveEventSchema = z.discriminatedUnion("type", [
  z.object({
    ...ArchiveSeqField,
    type: z.literal("run-started"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    chapter: z.number().int().nonnegative(),
    bookId: z.string(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("stage-entered"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    agent: z.string(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("delta"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    agent: z.string(),
    kind: StreamChannelSchema,
    text: z.string(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("stage-exited"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    model: z.string().optional(),
    tokens: TokensSchema.optional(),
    cost: z.number().optional(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("audit-report"),
    t: z.number().int().nonnegative(),
    attemptId: z.string().optional(),
    report: AuditReportSchema,
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("run-staged"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    reason: StagedReasonSchema,
    phase: z.string(),
    message: z.string().optional(),
    recoverable: z.boolean(),
    availableActions: z.array(StagedActionSchema),
    gateSurface: GateSurfaceSchema.optional(),
    /** Wall-clock epoch ms of the staging. `t` is useless for display (archive
     *  = run-relative ms, live fold = ipc seq counter — mutually incomparable),
     *  so the incident modal's time column rides this instead (vune v4.1). */
    at: z.number().int().nonnegative().optional(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("run-purged"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    chapter: z.number().int().nonnegative(),
    purgedRefs: z.number().int().nonnegative(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("checkpoint-written"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.string(),
    attempt: z.number().int().positive(),
    productKind: CheckpointProductKindSchema,
    productRef: z.string(),
    status: CheckpointStatusSchema,
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("stage-retry-started"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.string(),
    previousAttempt: z.number().int().nonnegative(),
    nextAttempt: z.number().int().positive(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("stage-resume-started"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.string(),
    attempt: z.number().int().positive(),
    /** True when no provider session continuity was available. */
    degraded: z.boolean(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("stage-released"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.string(),
    attempt: z.number().int().positive(),
    reason: z.string(),
    productRef: z.string(),
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("edit-op"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.literal("revising"),
    agent: z.literal("reviser"),
    attemptId: z.string(),
    attempt: z.number().int().positive(),
    opId: z.string(),
    state: z.enum(["proposed", "running", "applied", "failed", "skipped"]),
    tool: z.enum([
      "replace_range",
      "insert",
      "delete",
      "finish_revision",
      "write_field",
      "insert_list_item",
      "delete_list_item",
    ]),
    issueIds: z.array(z.string()).default([]),
    summary: z.string(),
    range: EditOpRangeSchema.optional(),
    oldSnippet: z.string().optional(),
    newSnippet: z.string().optional(),
    stats: EditOpStatsSchema.optional(),
    error: EditOpErrorSchema.optional(),
  }),
  DraftAttemptEventSchema,
  z.object({
    ...ArchiveSeqField,
    type: z.literal("phase1-guardrail"),
    t: z.number().int().nonnegative(),
    snapshot: Phase1GuardrailSnapshotSchema,
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("writer-context-launch-telemetry"),
    t: z.number().int().nonnegative(),
    telemetry: WriterContextLaunchTelemetryV0Schema,
  }),
  z.object({
    ...ArchiveSeqField,
    type: z.literal("run-ended"),
    t: z.number().int().nonnegative(),
    terminated: z.enum(["completed", "aborted", "errored", "staged", "purged"]),
    totals: z.object({
      tokens: TokensSchema,
      cost: z.number(),
      durationMs: z.number().int().nonnegative(),
    }),
  }),
]);
export type RunArchiveEvent = z.infer<typeof RunArchiveEventSchema>;

export const RunMetaSchema = z.object({
  runId: z.string(),
  chapter: z.number().int().nonnegative(),
  bookId: z.string(),
  tag: z.string().optional(),
  modelOverride: z.string().optional(),
  /**
   * Display/index copy of the run launch mode. Recovery authority is the
   * book-level launch-authority journal (plus matching genesis sidecar cache);
   * a missing field is not itself LEGACY proof.
   */
  writerContextLaunchMode: WriterContextLaunchModeV0Schema.optional(),
  /**
   * Explicit archive protocol. LEGACY recovery for pre-launch archives requires
   * an authorized journal migration stamp; the mutable meta marker alone is
   * insufficient. New runs write `writer-context-launch-v0` with journal-attested
   * genesis.
   */
  runArchiveProtocol: RunArchiveProtocolV0Schema.optional(),
  startedAt: z.number().int().nonnegative(), // epoch ms
  endedAt: z.number().int().nonnegative().optional(),
  status: RunSessionStatusSchema,
  staged: RunStagedInfoSchema.optional(),
  totals: z
    .object({
      tokens: TokensSchema,
      cost: z.number(),
      durationMs: z.number().int().nonnegative(),
    })
    .optional(),
  /** False when a disk write failed mid-run (replay will be partial). */
  recordingComplete: z.boolean(),
});
export type RunMeta = z.infer<typeof RunMetaSchema>;

export const RunIndexEntrySchema = z.object({
  runId: z.string(),
  bookId: z.string(),
  chapter: z.number().int().nonnegative(),
  startedAt: z.number().int().nonnegative(),
  status: RunMetaSchema.shape.status,
  staged: RunStagedInfoSchema.optional(),
});
export type RunIndexEntry = z.infer<typeof RunIndexEntrySchema>;
