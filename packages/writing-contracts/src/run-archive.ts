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

export const RunStagedInfoSchema = z.object({
  reason: StagedReasonSchema,
  phase: z.string(),
  message: z.string().optional(),
  recoverable: z.boolean(),
  availableActions: z.array(StagedActionSchema),
  gateSurface: z.unknown().optional(),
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

export const RunArchiveEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("run-started"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    chapter: z.number().int().nonnegative(),
    bookId: z.string(),
  }),
  z.object({
    type: z.literal("stage-entered"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    agent: z.string(),
  }),
  z.object({
    type: z.literal("delta"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    agent: z.string(),
    kind: StreamChannelSchema,
    text: z.string(),
  }),
  z.object({
    type: z.literal("stage-exited"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    model: z.string().optional(),
    tokens: TokensSchema.optional(),
    cost: z.number().optional(),
  }),
  z.object({
    type: z.literal("audit-report"),
    t: z.number().int().nonnegative(),
    report: AuditReportSchema,
  }),
  z.object({
    type: z.literal("run-staged"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    reason: StagedReasonSchema,
    phase: z.string(),
    message: z.string().optional(),
    recoverable: z.boolean(),
    availableActions: z.array(StagedActionSchema),
    gateSurface: z.unknown().optional(),
  }),
  z.object({
    type: z.literal("run-purged"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    chapter: z.number().int().nonnegative(),
    purgedRefs: z.number().int().nonnegative(),
  }),
  z.object({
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
    type: z.literal("stage-retry-started"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.string(),
    previousAttempt: z.number().int().nonnegative(),
    nextAttempt: z.number().int().positive(),
  }),
  z.object({
    type: z.literal("stage-resume-started"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.string(),
    attempt: z.number().int().positive(),
    /** True when no provider session continuity was available. */
    degraded: z.boolean(),
  }),
  z.object({
    type: z.literal("stage-released"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.string(),
    attempt: z.number().int().positive(),
    reason: z.string(),
    productRef: z.string(),
  }),
  z.object({
    type: z.literal("edit-op"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    stage: z.literal("revising"),
    agent: z.literal("reviser"),
    attemptId: z.string(),
    attempt: z.number().int().positive(),
    opId: z.string(),
    seq: z.number().int().nonnegative(),
    state: z.enum(["proposed", "running", "applied", "failed", "skipped"]),
    tool: z.enum(["replace_range", "insert", "delete", "finish_revision"]),
    issueIds: z.array(z.string()).default([]),
    summary: z.string(),
    range: EditOpRangeSchema.optional(),
    oldSnippet: z.string().optional(),
    newSnippet: z.string().optional(),
    stats: EditOpStatsSchema.optional(),
    error: EditOpErrorSchema.optional(),
  }),
  z.object({
    type: z.literal("edit-op-delta"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    opId: z.string(),
    field: z.literal("newSnippet"),
    delta: z.string(),
  }),
  z.object({
    type: z.literal("draft-attempt"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    chapter: z.number().int().nonnegative(),
    attemptId: z.string(),
    parentAttemptId: z.string().optional(),
    revision: z.string().optional(),
    parentRevision: z.string().optional(),
    agent: z.enum(["writer", "reviser", "user", "importer"]),
    stage: z.enum(["writing", "revising", "manual-edit", "import"]),
    status: z.enum(["working", "committed", "failed", "aborted"]),
    issueIds: z.array(z.string()).default([]),
    reason: z.string().optional(),
  }),
  z.object({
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
  chapter: z.number().int().nonnegative(),
  startedAt: z.number().int().nonnegative(),
  status: RunMetaSchema.shape.status,
  staged: RunStagedInfoSchema.optional(),
});
export type RunIndexEntry = z.infer<typeof RunIndexEntrySchema>;
