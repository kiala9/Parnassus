/**
 * Continuity Audit Gate (p7-2-ad) contracts.
 *
 * A blocking, scheduled, LLM-driven continuity auditor runs every N chapters
 * (default 10) and owns the periodic long-range safety gate. Deterministic
 * preflight (predicate-family) is only auxiliary signal — it has no release
 * authority. See docs/superpowers/specs/2026-06-06-p7-2-ad-continuity-audit-gate-design.md.
 *
 * Ship 1 defines shapes only; behavior lands in Ships 2-3.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// Schedule config — four thresholds kept deliberately separate (spec §6).
// ---------------------------------------------------------------------------

export const CONTINUITY_AUDIT_SCHEDULE_BOUNDS = {
  /** Default cadence when the user has not configured anything. */
  defaultIntervalChapters: 10,
  /** Recommended lower bound; below this the UI warns about token cost. */
  recommendedMinIntervalChapters: 5,
  /** UI shows a Token bill/cost warning when interval < this. */
  billingWarningBelowChapters: 5,
  /** Hard safety maximum; intervals above this are clamped/rejected. */
  maxIntervalChapters: 20,
} as const;

export const ContinuityAuditScheduleConfigSchema = z.object({
  intervalChapters: z
    .number()
    .int()
    .min(1)
    .max(CONTINUITY_AUDIT_SCHEDULE_BOUNDS.maxIntervalChapters)
    .default(CONTINUITY_AUDIT_SCHEDULE_BOUNDS.defaultIntervalChapters),
});
export type ContinuityAuditScheduleConfig = z.infer<
  typeof ContinuityAuditScheduleConfigSchema
>;

export interface ScheduleValidationResult {
  /** The interval after clamping to [1, max]. */
  readonly value: number;
  /** True iff the requested interval exceeded the hard maximum. */
  readonly clamped: boolean;
  /** True iff value is below the billing-warning threshold. */
  readonly billingWarning: boolean;
}

/**
 * Normalize a user-entered interval. Clamps to [1, max] and reports whether a
 * billing warning should fire. Keeps the three concerns (recommended range,
 * billing warning, hard maximum) from collapsing into one knob.
 */
export function validateContinuityInterval(input: number): ScheduleValidationResult {
  const { billingWarningBelowChapters, maxIntervalChapters } =
    CONTINUITY_AUDIT_SCHEDULE_BOUNDS;
  const floored = Math.max(1, Math.floor(input));
  const value = Math.min(floored, maxIntervalChapters);
  return {
    value,
    clamped: floored > maxIntervalChapters,
    billingWarning: value < billingWarningBelowChapters,
  };
}

// ---------------------------------------------------------------------------
// Issues — what the LLM continuity auditor reports (spec §9).
// ---------------------------------------------------------------------------

export const ContinuityAuditSeveritySchema = z.enum(["block", "warn", "info"]);
export type ContinuityAuditSeverity = z.infer<typeof ContinuityAuditSeveritySchema>;

export const ContinuityAuditIssueKindSchema = z.enum([
  "missing_transition",
  "direct_contradiction",
  "knowledge_boundary",
  "world_rule_violation",
  "hook_debt",
  "retcon_candidate",
  "timeline_drift",
  "predicate_signal_gap",
]);
export type ContinuityAuditIssueKind = z.infer<typeof ContinuityAuditIssueKindSchema>;

export const ContinuityAuditEvidenceSchema = z.object({
  chapter: z.number().int().nonnegative(),
  quote: z.string().optional(),
  source: z.enum(["chapter", "summary", "truth", "book_rules", "preflight"]),
});
export type ContinuityAuditEvidence = z.infer<typeof ContinuityAuditEvidenceSchema>;

export const ContinuityAuditIssueSchema = z.object({
  id: z.string(),
  severity: ContinuityAuditSeveritySchema,
  kind: ContinuityAuditIssueKindSchema,
  title: z.string(),
  description: z.string(),
  evidence: z.array(ContinuityAuditEvidenceSchema).default([]),
  suggestedAction: z.string(),
  relatedFactIds: z.array(z.string()).optional(),
  relatedHookIds: z.array(z.string()).optional(),
});
export type ContinuityAuditIssue = z.infer<typeof ContinuityAuditIssueSchema>;

// ---------------------------------------------------------------------------
// User acceptance — recorded when the author chooses to continue with risk.
// Accept does NOT prove the issue false (spec §10); it is an authorial call.
// ---------------------------------------------------------------------------

export const ContinuityAcceptanceSchema = z.object({
  issueId: z.string(),
  decision: z.enum(["accepted", "resolved"]),
  userNote: z.string().optional(),
  /** worldClock.currentChapter when the decision was made. */
  acceptedAtChapter: z.number().int().nonnegative(),
  createdAt: z.string(), // ISO 8601
});
export type ContinuityAcceptance = z.infer<typeof ContinuityAcceptanceSchema>;

// ---------------------------------------------------------------------------
// Review — one valid auditor result over a bounded chapter range (spec §9).
// status is passed|blocked ONLY. A failed *attempt* is not a review; it is a
// ContinuityAuditCacheEntry with outcome "failed" (see below).
// ---------------------------------------------------------------------------

export const ContinuityModelTraceSchema = z.object({
  provider: z.string(),
  model: z.string(),
  promptVersion: z.string(),
  generatedAt: z.string(), // ISO 8601
});
export type ContinuityModelTrace = z.infer<typeof ContinuityModelTraceSchema>;

export const ContinuityAuditReviewSchema = z.object({
  reviewId: z.string(),
  chapterRange: z.object({
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
  }),
  status: z.enum(["passed", "blocked"]),
  issues: z.array(ContinuityAuditIssueSchema).default([]),
  summary: z.string(),
  modelTrace: ContinuityModelTraceSchema,
  acceptances: z.array(ContinuityAcceptanceSchema).default([]),
});
export type ContinuityAuditReview = z.infer<typeof ContinuityAuditReviewSchema>;

/** Issues that block progression until settled: block + warn (info never blocks). */
export function continuityBlockingIssues(
  review: ContinuityAuditReview,
): ReadonlyArray<ContinuityAuditIssue> {
  return review.issues.filter((i) => i.severity === "block" || i.severity === "warn");
}

/** True iff every block+warn issue has a recorded acceptance/resolution. */
export function isContinuitySettled(review: ContinuityAuditReview): boolean {
  const accepted = new Set(review.acceptances.map((a) => a.issueId));
  return continuityBlockingIssues(review).every((i) => accepted.has(i.id));
}

// ---------------------------------------------------------------------------
// Cache entry — durable audit trail of every gate run (spec §11). Lightweight:
// it links to a review (when valid) or records a failure/skip. Full reviews
// live in continuityAuditReviews; this bucket is the queryable history.
// ---------------------------------------------------------------------------

export const ContinuityAuditFailureClassSchema = z.enum([
  "provider_failure",
  "timeout",
  "aborted",
  "invalid_json",
  "empty_review",
  "parse_error",
]);
export type ContinuityAuditFailureClass = z.infer<
  typeof ContinuityAuditFailureClassSchema
>;

export const ContinuityAuditCacheEntrySchema = z.object({
  cacheId: z.string(),
  /** Present iff outcome === "valid". */
  reviewId: z.string().optional(),
  chapterRange: z.object({
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
  }),
  outcome: z.enum(["valid", "failed", "skipped"]),
  /** Present for outcome "failed" (spec §8 fail classes). */
  failureClass: ContinuityAuditFailureClassSchema.optional(),
  /** Free-text reason — required in practice for skip-once. */
  reason: z.string().optional(),
  modelTrace: ContinuityModelTraceSchema.optional(),
  /** How many deterministic-preflight signals covered the same range. */
  preflightSignalCount: z.number().int().nonnegative().default(0),
  /** Curator progress over this entry (Ship 5). */
  curatorParseStatus: z.enum(["unparsed", "parsed", "skipped"]).default("unparsed"),
  /** Keyword-proposal ids generated from this entry (Ship 5). */
  proposalIds: z.array(z.string()).default([]),
  createdAt: z.string(), // ISO 8601
});
export type ContinuityAuditCacheEntry = z.infer<
  typeof ContinuityAuditCacheEntrySchema
>;
