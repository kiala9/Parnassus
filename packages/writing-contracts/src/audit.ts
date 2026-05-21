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
import { AgentRefSchema, PromptRefSchema } from "./agent.js";

export const SeveritySchema = z.enum(["block", "warn", "info"]);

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
