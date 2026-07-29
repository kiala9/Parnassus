/**
 * AuditReport — three-tier severity, never auto-fixes.
 *
 * Per the plan §3.3:
 *   - block: must be fixed before next chapter; routes to Writer re-emit,
 *            NOT Reviser patching (because patch-style fixes are the
 *            single biggest source of new AI-tells in the prose).
 *   - warn:  enters the working set; user picks which ones to send to
 *            Reviser.
 *   - info:  logged to audit trail only; feeds Style Comparator and
 *            trend analysis later.
 *
 * Auditor never mutates anything. The report is read-only output.
 */

import { z } from "zod";
import { OpeningContractAssessmentSchema } from "./synopsis.js";
import { AgentRefSchema, PromptRefSchema } from "./agent.js";
import {
  ContinuityAuditEvidenceSchema,
  ContinuityAuditIssueKindSchema,
} from "./continuity-audit.js";

export const SeveritySchema = z.enum(["block", "warn", "info"]);

/**
 * Auditor sub-modules (Subproject F). Each module owns a disjoint slice
 * of the original 37-dimension auditor. The orchestrator stamps the
 * module name on every issue it produces so downstream consumers can
 * filter / group by domain.
 *
 * Module data dependencies:
 *   - `prose-surface`     → chapter text only
 *   - `memo-compliance`   → chapter text + memo
 *   - `continuity`        → chapter text + memo + truth files
 *   - `structural`        → chapter text + chapter position + style baseline
 *   - `fair-play`         → chapter text + truth (secrets ledger)
 */
export const AuditModuleSchema = z.enum([
  "prose-surface",
  "memo-compliance",
  "continuity",
  "structural",
  "fair-play",
]);

export type AuditModule = z.infer<typeof AuditModuleSchema>;

/**
 * P6-3a: where in the chapter prose an audit issue applies, so 3b can inline
 * the comment card at the offending line. Computed deterministically at audit
 * time from the issue's `evidence` quote (see writing-core computeAnchor).
 */
export const AuditAnchorSchema = z.object({
  /** 1-based line number in the chapter prose where the issue applies. */
  line: z.number().int().positive().optional(),
  /** Optional char offsets (into the full prose) for finer placement. */
  charStart: z.number().int().nonnegative().optional(),
  charEnd: z.number().int().nonnegative().optional(),
  /** How confidently the evidence quote was located in the prose. */
  matchQuality: z.enum(["exact", "fuzzy", "none"]),
});
export type AuditAnchor = z.infer<typeof AuditAnchorSchema>;

/**
 * P7-3 Revise Loop 2.0: which repair path an inconsistency takes.
 *   - textual_patch:     surface-level prose fix; Reviser can apply inline.
 *   - continuity_patch:  fact-level fix; requires truth-file update + prose edit.
 *   - replan_required:   structural contradiction; must route back to Writer re-emit.
 */
export const RepairLevelSchema = z.enum([
  "textual_patch",
  "continuity_patch",
  "replan_required",
]);
export type RepairLevel = z.infer<typeof RepairLevelSchema>;

/**
 * P7-3 Revise Loop 2.0: broad issue category for verification escalation.
 * ≥2 distinct major categories in the working set → full regression scan.
 */
export const IssueMajorCategorySchema = z.enum([
  "prose_surface",
  "continuity",
  "structural",
  "memo_compliance",
  "fair_play",
  "word_count_or_format",
]);
export type IssueMajorCategory = z.infer<typeof IssueMajorCategorySchema>;

/**
 * Re-audit Strictness Fix: authoritative module → category map. The
 * auditor parse layer stamps majorCategory from this; writing-core's
 * verification-level counting consumes it as fallback for legacy issues.
 */
export const AUDIT_MODULE_TO_CATEGORY: Record<AuditModule, IssueMajorCategory> = {
  "prose-surface": "prose_surface",
  "memo-compliance": "memo_compliance",
  continuity: "continuity",
  structural: "structural",
  "fair-play": "fair_play",
};

/**
 * Audit Token Economy v1: re-audit scoping (spec §3). Mirrors
 * writing-core's VerificationLevel — the string values must stay identical
 * (core re-exports this type as its VerificationLevel).
 */
export const AuditVerificationLevelSchema = z.enum([
  "targeted",
  "full_regression_scan",
  "full_audit",
]);
export type AuditVerificationLevel = z.infer<typeof AuditVerificationLevelSchema>;

export const AuditScopeSchema = z.object({
  level: AuditVerificationLevelSchema,
  /** Modules to re-run. Empty for "targeted" (no LLM re-audit). */
  modules: z.array(AuditModuleSchema),
});
export type AuditScope = z.infer<typeof AuditScopeSchema>;

export const ReplanTriggerSchema = z.enum([
  "chapter_goal_conflict",
  "transition_invalidates_action",
  "plan_fact_conflict",
]);
export type ReplanTrigger = z.infer<typeof ReplanTriggerSchema>;

export const ContinuityPatchRecalledFactExcerptSchema = z.object({
  id: z.string().optional(),
  chapter: z.number().int().nonnegative(),
  text: z.string(),
});
export type ContinuityPatchRecalledFactExcerpt = z.infer<
  typeof ContinuityPatchRecalledFactExcerptSchema
>;

export const ContinuityPatchContextSchema = z.object({
  reviewId: z.string(),
  sourceIssueId: z.string(),
  bridgeIssueId: z.string(),
  kind: ContinuityAuditIssueKindSchema,
  title: z.string(),
  description: z.string(),
  suggestedAction: z.string(),
  evidence: z.array(ContinuityAuditEvidenceSchema).default([]),
  relatedFactIds: z.array(z.string()).default([]),
  relatedHookIds: z.array(z.string()).default([]),
  recalledFactExcerpts: z.array(ContinuityPatchRecalledFactExcerptSchema).default([]),
  tokenHints: z.array(z.string()).default([]),
});
export type ContinuityPatchContext = z.infer<typeof ContinuityPatchContextSchema>;

export const ContinuityPatchUnresolvedReasonSchema = z.enum([
  "missing_frozen_context",
  "missing_current_chapter_anchor",
  "target_not_touched",
  "token_hint_missing",
  "out_of_window_change",
  "structural_tripwire",
  "timeout",
]);
export type ContinuityPatchUnresolvedReason = z.infer<
  typeof ContinuityPatchUnresolvedReasonSchema
>;

export const ContinuityPatchGuardResultSchema = z.object({
  status: z.enum(["passed", "unresolved"]),
  attempts: z.number().int().nonnegative(),
  passedIssueIds: z.array(z.string()).default([]),
  unresolved: z.array(z.object({
    issueId: z.string(),
    sourceIssueId: z.string().optional(),
    reason: ContinuityPatchUnresolvedReasonSchema,
    detail: z.string(),
  })).default([]),
});
export type ContinuityPatchGuardResult = z.infer<typeof ContinuityPatchGuardResultSchema>;

export const AuditIssueSchema = z.object({
  id: z.string(), // stable per-issue id so UI can track selection
  severity: SeveritySchema,
  dimension: z.string(), // e.g. "OOC Check", "Hook Check", "Pacing"
  description: z.string(),
  suggestion: z.string().optional(),
  evidence: z.string().optional(), // direct quote from chapter
  // For hook-debt issues, allow the auditor to point at a specific hook.
  hookId: z.string().optional(),
  // For prose-surface info issues, allow flagging which Polisher concern
  // (kept in P4 as optional skill) it would feed.
  polisherTag: z.string().optional(),
  // Subproject F: which auditor module produced this issue. Optional for
  // back-compat with legacy single-call auditor output and existing tests;
  // the new orchestrator ALWAYS stamps this on issues it emits.
  module: AuditModuleSchema.optional(),
  // P6-3a: where in the chapter prose this issue applies, so 3b can inline
  // the comment card at the offending line. Optional for back-compat.
  anchor: AuditAnchorSchema.optional(),
  // P7-3 Revise Loop 2.0: routing fields for the inconsistency router and
  // issue picker. All optional for back-compat with pre-P7 audit output.
  repairLevel: RepairLevelSchema.optional(),
  majorCategory: IssueMajorCategorySchema.optional(),
  // Non-block issue shapes that still require planner-level repair.
  replanTrigger: ReplanTriggerSchema.optional(),
  // Stable hash of the source span used by targeted revise verification.
  spanHash: z.string().optional(),
  // Marks issues added freeform by the user; excluded from auditor metrics.
  userAdded: z.boolean().optional(),
  // Re-audit Strictness Fix: count of targeted-synthesis rounds this issue
  // survived (selected but evidence still verbatim). Drives the escalation
  // ladder: >=1 → full_regression_scan, >=2 → full_audit.
  verifyFailures: z.number().int().nonnegative().optional(),
  continuityPatchContext: ContinuityPatchContextSchema.optional(),
});

export const AuditReportSchema = z.object({
  reportId: z.string(),
  generatedAt: z.string(),
  chapter: z.number().int().nonnegative(),
  // passed === true iff there are zero `block`-severity issues.
  passed: z.boolean(),
  overallScore: z.number().int().min(0).max(100).optional(),
  issues: z.array(AuditIssueSchema),
  summary: z.string(),
  generatedBy: z.object({
    agent: AgentRefSchema,
    promptRef: PromptRefSchema,
    model: z.string(),
    provider: z.string(),
  }),
  // Re-audit Strictness Fix: true ⇔ this report was deterministically
  // synthesized (targeted 核销, no auditor LLM call). Absent = real audit.
  synthesized: z.boolean().optional(),
  /** Cumulative opening-contract assessment from memo-compliance. */
  openingContractAssessments: z.array(OpeningContractAssessmentSchema).optional(),
});

export type Severity = z.infer<typeof SeveritySchema>;
export type AuditIssue = z.infer<typeof AuditIssueSchema>;
export type AuditReport = z.infer<typeof AuditReportSchema>;

/** Returns true iff any issue has severity `block`. */
export function hasBlockingIssues(report: AuditReport): boolean {
  return report.issues.some((i) => i.severity === "block");
}

/** Partition issues by severity for UI consumption. */
export function partitionIssues(
  report: AuditReport,
): Record<Severity, ReadonlyArray<AuditIssue>> {
  const buckets: Record<Severity, AuditIssue[]> = {
    block: [],
    warn: [],
    info: [],
  };
  for (const issue of report.issues) {
    buckets[issue.severity].push(issue);
  }
  return buckets;
}
