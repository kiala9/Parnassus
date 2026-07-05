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
 *
 * This is the UI-input normalizer. The persistence schema
 * (`ContinuityAuditScheduleConfigSchema`) instead REJECTS out-of-range values,
 * so the UI must run this helper before handing a value to `.parse`. `clamped`
 * is derived from the ORIGINAL input (not the floored value) so a fractional
 * over-max like 20.9 is still flagged rather than silently floored to 20.
 */
export function validateContinuityInterval(input: number): ScheduleValidationResult {
  const { billingWarningBelowChapters, maxIntervalChapters } =
    CONTINUITY_AUDIT_SCHEDULE_BOUNDS;
  const floored = Math.max(1, Math.floor(input));
  const value = Math.min(floored, maxIntervalChapters);
  return {
    value,
    clamped: input > maxIntervalChapters,
    billingWarning: value < billingWarningBelowChapters,
  };
}

export const ContinuityIntervalSuggestionSchema = z.object({
  id: z.string(),
  kind: z.literal("continuity_interval_suggestion"),
  status: z.enum(["pending", "accepted", "dismissed"]).default("pending"),
  triggerPasses: z.number().int().positive(),
  currentIntervalChapters: z
    .number()
    .int()
    .min(1)
    .max(CONTINUITY_AUDIT_SCHEDULE_BOUNDS.maxIntervalChapters),
  suggestedIntervalChapters: z
    .number()
    .int()
    .min(1)
    .max(CONTINUITY_AUDIT_SCHEDULE_BOUNDS.maxIntervalChapters),
  createdAt: z.string(),
  decidedAt: z.string().optional(),
});
export type ContinuityIntervalSuggestion = z.infer<
  typeof ContinuityIntervalSuggestionSchema
>;

// ---------------------------------------------------------------------------
// Candidate token — binds CA attempts and pending audit decisions to a
// specific candidate proposal (P7-3 spec §2).
// ---------------------------------------------------------------------------

export const CandidateTokenSchema = z.object({
  runId: z.string(),
  roundIndex: z.number().int().nonnegative(),
  chapterIndex: z.number().int().nonnegative(),
  proposalId: z.string(),
  candidateHash: z.string(),
});
export type CandidateToken = z.infer<typeof CandidateTokenSchema>;

export function candidateTokensMatch(a: CandidateToken, b: CandidateToken): boolean {
  return (
    a.runId === b.runId
    && a.roundIndex === b.roundIndex
    && a.chapterIndex === b.chapterIndex
    && a.proposalId === b.proposalId
    && a.candidateHash === b.candidateHash
  );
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
]);
export type ContinuityAuditIssueKind = z.infer<typeof ContinuityAuditIssueKindSchema>;

const PREDICATE_KEYWORD_PROPOSAL_FAMILIES = [
  "location",
  "possession",
  "alive_state",
  "relationship_stance",
  "knowledge_state",
  "transition",
  "ignore",
] as const;

const PREDICATE_KEYWORD_PROPOSAL_POLARITIES = [
  "state",
  "transition",
  "exclude",
] as const;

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

/**
 * Whether delegating this issue to the reviser can plausibly fix it.
 * The reviser only edits the CURRENT chapter's draft — an issue whose
 * evidence is anchored entirely upstream (truth facts, summaries,
 * book_rules, or quotes from EARLIER chapters) re-fires on every
 * re-audit no matter how the current draft is edited (遗老 incident
 * 2026-07-05: 5 revise rounds burned on a direct_contradiction between
 * a ch30 truth fact and a volume summary).
 *
 * Revisable when any evidence anchors in the current chapter (any
 * source — the CA may cite the current draft via summary wording) or
 * comes from preflight (preflight compares THIS chapter's new facts
 * against the ledger, so the current draft is always one side).
 * Empty evidence → can't tell → allow.
 */
export function continuityIssueRevisableInChapter(
  // Structural minimum instead of Pick<ContinuityAuditIssue, "evidence">: the
  // renderer's gate card types evidence.source as a plain string (it renders
  // whatever the payload carries), and both shapes must be accepted.
  issue: { readonly evidence?: ReadonlyArray<{ readonly chapter: number; readonly source: string }> },
  currentChapter: number,
): boolean {
  const evidence = issue.evidence ?? [];
  if (evidence.length === 0) return true;
  return evidence.some((e) => e.source === "preflight" || e.chapter === currentChapter);
}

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

export const ContinuityAuditReviewSchema = z
  .object({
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
  })
  .superRefine((review, ctx) => {
    // status must agree with the issue set: any blocking issue (block|warn)
    // means the review blocks progression, so "passed" is contradictory. The
    // continuity auditor derives status from issues, but this guards every
    // other producer (gate, fixtures) against an inconsistent label.
    const hasBlocking = review.issues.some(
      (i) => i.severity === "block" || i.severity === "warn",
    );
    if (hasBlocking && review.status !== "blocked") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["status"],
        message: 'status must be "blocked" when any block/warn issue is present',
      });
    }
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

/**
 * Minimal, decoupled projection of a deterministic preflight signal
 * (StoryConflictWarning) preserved in the cache (spec §11). Kept local — NOT
 * imported from proposal.ts — to avoid a state.ts → continuity-audit.ts →
 * proposal.ts → state.ts module cycle, and to keep only the fields the Curator
 * (Ship 5) needs to learn keyword/predicate-family gaps. `kind` stays a string
 * for forward-compat as the preflight signal vocabulary evolves.
 */
export const ContinuityPreflightSignalSchema = z.object({
  id: z.string(),
  kind: z.string(),
  severity: ContinuityAuditSeveritySchema,
  subject: z.string(),
  predicateFamily: z.string(),
  chapters: z.array(z.number().int().nonnegative()).default([]),
  explanation: z.string().optional(),
});
export type ContinuityPreflightSignal = z.infer<
  typeof ContinuityPreflightSignalSchema
>;

// ---------------------------------------------------------------------------
// Keyword proposals — reviewable Curator output, never direct code mutation
// (spec §13).
// ---------------------------------------------------------------------------

export const PredicateKeywordProposalFamilySchema = z.enum(
  PREDICATE_KEYWORD_PROPOSAL_FAMILIES,
);
export type PredicateKeywordProposalFamily = z.infer<
  typeof PredicateKeywordProposalFamilySchema
>;

export const PredicateKeywordProposalMatchModeSchema = z.enum([
  "includes",
  "exact",
  "prefix",
  "regex",
]);
export type PredicateKeywordProposalMatchMode = z.infer<
  typeof PredicateKeywordProposalMatchModeSchema
>;

export const PredicateKeywordProposalPolaritySchema = z.enum(
  PREDICATE_KEYWORD_PROPOSAL_POLARITIES,
);
export type PredicateKeywordProposalPolarity = z.infer<
  typeof PredicateKeywordProposalPolaritySchema
>;

export const PredicateKeywordProposalScopeSchema = z.enum(["global", "genre", "book"]);
export type PredicateKeywordProposalScope = z.infer<
  typeof PredicateKeywordProposalScopeSchema
>;

export const PredicateKeywordProposalStatusSchema = z.enum([
  "proposed",
  "approved",
  "rejected",
  "deprecated",
]);
export type PredicateKeywordProposalStatus = z.infer<
  typeof PredicateKeywordProposalStatusSchema
>;

export const PredicateKeywordProposalExampleSchema = z.object({
  reviewId: z.string(),
  issueId: z.string(),
  chapter: z.number().int().nonnegative(),
  quote: z.string().optional(),
});
export type PredicateKeywordProposalExample = z.infer<
  typeof PredicateKeywordProposalExampleSchema
>;

export const PredicateKeywordProposalSchema = z.object({
  id: z.string(),
  family: PredicateKeywordProposalFamilySchema,
  keyword: z.string(),
  matchMode: PredicateKeywordProposalMatchModeSchema,
  polarity: PredicateKeywordProposalPolaritySchema,
  scope: PredicateKeywordProposalScopeSchema,
  confidence: z.number().min(0).max(1),
  examples: z.array(PredicateKeywordProposalExampleSchema),
  status: PredicateKeywordProposalStatusSchema.default("proposed"),
  curatorNote: z.string().optional(),
  createdAt: z.string(),
});
export type PredicateKeywordProposal = z.infer<
  typeof PredicateKeywordProposalSchema
>;

// ---------------------------------------------------------------------------
// CPF suppression mask — short-lived marker preventing ConflictPreflight from
// re-flagging CA-settled issues (P7-3 spec §5).
// ---------------------------------------------------------------------------

export const CpfSuppressionMaskSchema = z.object({
  maskId: z.string(),
  issueFingerprint: z.object({
    kind: z.string(),
    subject: z.string(),
    predicateFamily: z.string(),
    scope: z.object({
      fromChapter: z.number().int().nonnegative(),
      toChapter: z.number().int().nonnegative(),
    }),
  }),
  sourceReviewId: z.string(),
  sourceIssueId: z.string(),
  settledAt: z.string(),
  chapterAtCreation: z.number().int().nonnegative(),
  writebackRejected: z.boolean().default(false),
  status: z.enum(["active", "expired", "superseded"]).default("active"),
});
export type CpfSuppressionMask = z.infer<typeof CpfSuppressionMaskSchema>;

// ---------------------------------------------------------------------------
// Rule writeback patch — reviewable book-level data-driven rule mutation
// triggered by CPF suppression mask establishment (P7-3 spec §6).
// ---------------------------------------------------------------------------

export const RuleWritebackPatchStatusSchema = z.enum([
  "pending", "applied", "rejected", "stale", "superseded",
]);
export type RuleWritebackPatchStatus = z.infer<typeof RuleWritebackPatchStatusSchema>;

export const RuleWritebackPatchSchema = z.object({
  id: z.string(),
  targetStore: z.string(),
  scope: z.literal("book"),
  entityId: z.string(),
  ruleFamily: z.string(),
  baseVersion: z.number().int().nonnegative(),
  expectedEntityHash: z.string(),
  operations: z.array(z.unknown()),
  sourceMaskIds: z.array(z.string()),
  rationale: z.string(),
  supersedesPatchIds: z.array(z.string()).optional(),
  status: RuleWritebackPatchStatusSchema.default("pending"),
  createdAt: z.string(),
});
export type RuleWritebackPatch = z.infer<typeof RuleWritebackPatchSchema>;

/**
 * Bounded long-range packet handed to the LLM continuity auditor (spec §9).
 * Assembled in writing-core (the gate) and consumed in writing-agents (the
 * auditor) — so it lives here, the shared contract layer, not in either side.
 * Not persisted / not validated at a boundary, hence a plain interface.
 */
export interface ContinuityAuditorInput {
  readonly chapterRange: { readonly from: number; readonly to: number };
  /**
   * One entry per in-window summary. A plain chapter summary is
   * `{ chapter, text }`. A Consolidator entry additionally carries
   * `kind: "consolidated"` + `coversRange` (inclusive {start,end}) so the
   * auditor renders it as a chapter RANGE, not a single chapter — otherwise a
   * 10-chapter volume summary reads as one chapter's synopsis and the model
   * (correctly) infers a false timeline drift. Fields kept inline (not imported
   * from state.ts) to avoid the documented state.ts↔continuity-audit.ts cycle.
   */
  readonly summaries: ReadonlyArray<{
    readonly chapter: number;
    readonly text: string;
    readonly kind?: "chapter" | "consolidated";
    readonly coversRange?: { readonly start: number; readonly end: number };
  }>;
  /** Pre-rendered bounded truth slice (current + recent). */
  readonly truthExcerpt: string;
  /** Attention-recalled long-range facts relevant to active characters/hooks. */
  readonly recalledFacts: ReadonlyArray<{ readonly chapter: number; readonly text: string }>;
  readonly bookRules: string;
  readonly priorUnresolvedIssues: ReadonlyArray<ContinuityAuditIssue>;
}

export const ContinuityAuditCacheEntrySchema = z
  .object({
    cacheId: z.string(),
    /** Required when outcome === "valid" (enforced below). */
    reviewId: z.string().optional(),
    chapterRange: z.object({
      from: z.number().int().nonnegative(),
      to: z.number().int().nonnegative(),
    }),
    outcome: z.enum(["valid", "failed", "skipped"]),
    /** Required for outcome "failed" and "skipped" (spec §8 fail classes). */
    failureClass: ContinuityAuditFailureClassSchema.optional(),
    /** Required for skip-once (spec §8). */
    reason: z.string().optional(),
    modelTrace: ContinuityModelTraceSchema.optional(),
    /**
     * Deterministic-preflight signals covering this range, preserved verbatim
     * so the Curator can inspect false-positives/gaps later without rerunning
     * the audit (spec §11). Count is `.length`.
     */
    preflightSignals: z.array(ContinuityPreflightSignalSchema).default([]),
    /** Curator progress over this entry (Ship 5). */
    curatorParseStatus: z
      .enum(["unparsed", "parsed", "skipped"])
      .default("unparsed"),
    /** Keyword-proposal ids generated from this entry (Ship 5). */
    proposalIds: z.array(z.string()).default([]),
    createdAt: z.string(), // ISO 8601
  })
  .superRefine((entry, ctx) => {
    // The cache is the durable audit trail; enforce per-outcome integrity so a
    // failed/skipped run can never be recorded without its provenance (spec §8),
    // and a "valid" entry always points at its review.
    if (entry.outcome === "valid" && entry.reviewId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reviewId"],
        message: 'cache entry with outcome "valid" requires reviewId',
      });
    }
    if (entry.outcome === "failed" && entry.failureClass === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["failureClass"],
        message: 'cache entry with outcome "failed" requires failureClass',
      });
    }
    if (entry.outcome === "skipped") {
      if (entry.failureClass === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["failureClass"],
          message: 'skip-once entry requires the failureClass it skipped',
        });
      }
      if (entry.reason === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["reason"],
          message: "skip-once entry requires a reason",
        });
      }
    }
  });
export type ContinuityAuditCacheEntry = z.infer<
  typeof ContinuityAuditCacheEntrySchema
>;
