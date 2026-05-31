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

const TokensSchema = z.object({
  prompt: z.number().int().nonnegative(),
  completion: z.number().int().nonnegative(),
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
    type: z.literal("run-ended"),
    t: z.number().int().nonnegative(),
    terminated: z.enum(["completed", "aborted", "errored"]),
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
  startedAt: z.number().int().nonnegative(), // epoch ms
  endedAt: z.number().int().nonnegative().optional(),
  status: z.enum(["running", "completed", "aborted", "errored"]),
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
});
export type RunIndexEntry = z.infer<typeof RunIndexEntrySchema>;
