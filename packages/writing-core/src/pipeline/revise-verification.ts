import {
  computeAnchor,
  type AuditIssue,
  type AuditModule,
  type AuditReport,
  type AuditScope,
  type AuditVerificationLevel,
  type IssueMajorCategory,
} from "@muses/writing-contracts";
import { genId, nowIso } from "../util/id.js";

/** Re-export of the contracts enum — string values are identical to the
 * pre-Token-Economy local union, so existing consumers are unaffected. */
export type VerificationLevel = AuditVerificationLevel;

const ALL_MODULES: ReadonlyArray<AuditModule> = [
  "prose-surface",
  "memo-compliance",
  "continuity",
  "structural",
  "fair-play",
];

/**
 * Audit Token Economy v1 spec §3 mapping table. word_count_or_format is
 * audited by the structural module today.
 */
const CATEGORY_TO_MODULE: Record<IssueMajorCategory, AuditModule> = {
  prose_surface: "prose-surface",
  continuity: "continuity",
  structural: "structural",
  memo_compliance: "memo-compliance",
  fair_play: "fair-play",
  word_count_or_format: "structural",
};

/**
 * Map a verification level + the selected working set to the concrete
 * re-audit scope. full_regression_scan re-runs only the module union of
 * the selected issues; an issue that maps to no module (no `module`, no
 * usable `majorCategory` — e.g. some user-added issues) escalates the
 * round to a full audit: we can't bound its blast radius, so we don't try.
 */
export function resolveAuditScope(
  level: VerificationLevel,
  selectedIssues: ReadonlyArray<AuditIssue>,
): AuditScope {
  if (level === "full_audit") return { level, modules: [...ALL_MODULES] };
  if (level === "targeted") return { level, modules: [] };
  const modules = new Set<AuditModule>();
  for (const issue of selectedIssues) {
    const mapped =
      issue.module
      ?? (issue.majorCategory !== undefined
        ? CATEGORY_TO_MODULE[issue.majorCategory]
        : undefined);
    if (mapped === undefined) {
      return { level: "full_audit", modules: [...ALL_MODULES] };
    }
    modules.add(mapped);
  }
  return { level, modules: [...modules] };
}

const SPAN_PRESERVATION_THRESHOLD = 0.8;

export function determineVerificationLevel(ctx: {
  selectedIssues: ReadonlyArray<AuditIssue>;
  hasBroaderRewrite?: boolean;
  hasRepeatedVerifyFailure?: boolean;
  largeDiffThreshold?: boolean;
  largeDeletionAcknowledged?: boolean;
}): VerificationLevel {
  // Full audit triggers
  if (ctx.hasBroaderRewrite) return "full_audit";
  if (ctx.hasRepeatedVerifyFailure) return "full_audit";
  if (ctx.largeDiffThreshold) return "full_audit";
  if (ctx.selectedIssues.some((i) => i.repairLevel === "replan_required")) {
    return "full_audit";
  }

  if (ctx.largeDeletionAcknowledged) return "full_regression_scan";

  // Cross >= 2 major categories → full regression scan
  const categories = new Set(
    ctx.selectedIssues
      .map((i) => i.majorCategory)
      .filter((c): c is NonNullable<typeof c> => c !== undefined),
  );
  if (categories.size >= 2) return "full_regression_scan";

  return "targeted";
}

export interface TargetedVerificationContext {
  originalIssue: AuditIssue;
  originalSpanHash: string;
  originalParagraphIndex?: number;
  newIssues: ReadonlyArray<AuditIssue & { paragraphIndex?: number }>;
  nearbyRecurrenceWindow: number;
  replacementRatio: number;
}

export interface VerificationResult {
  passed: boolean;
  nearbyRecurrence: boolean;
  spanGuardFired: boolean;
  escalation?: VerificationLevel;
}

export function targetedVerification(
  ctx: TargetedVerificationContext,
): VerificationResult {
  const { originalIssue, newIssues, replacementRatio } = ctx;

  // Span-preservation guard: > threshold replacement
  const spanGuardFired = replacementRatio > SPAN_PRESERVATION_THRESHOLD;

  // Nearby recurrence: same majorCategory issue in the vicinity
  const nearbyRecurrence = newIssues.some((ni) => {
    if (ni.id === originalIssue.id) return false;
    if (!sameVerificationCategory(ni, originalIssue)) return false;
    if (!sameSeverity(ni, originalIssue)) return false;
    // If we have paragraph indices, check locality
    if (ctx.originalParagraphIndex !== undefined && ni.paragraphIndex !== undefined) {
      return Math.abs(ni.paragraphIndex - ctx.originalParagraphIndex) <= ctx.nearbyRecurrenceWindow;
    }
    // Fallback: if no paragraph info, treat as nearby (conservative)
    return true;
  });

  // Also check: did the original fingerprint recur?
  const fingerprintRecurred = newIssues.some((ni) => {
    if (ni.id === originalIssue.id) return true;
    // Fingerprint match: same type + category + span hash
    return (
      sameVerificationCategory(ni, originalIssue)
      && ni.dimension === originalIssue.dimension
      && ctx.originalSpanHash !== ""
      && ni.spanHash === ctx.originalSpanHash
    );
  });

  const passed = !nearbyRecurrence && !fingerprintRecurred && !spanGuardFired;

  return {
    passed,
    nearbyRecurrence,
    spanGuardFired,
    ...(spanGuardFired ? { escalation: "full_regression_scan" as const } : {}),
  };
}

function sameVerificationCategory(left: AuditIssue, right: AuditIssue): boolean {
  const leftCategory = verificationCategory(left);
  const rightCategory = verificationCategory(right);
  return leftCategory !== undefined && leftCategory === rightCategory;
}

function verificationCategory(issue: AuditIssue): string | undefined {
  return issue.majorCategory ?? issue.dimension ?? issue.module;
}

function sameSeverity(left: AuditIssue, right: AuditIssue): boolean {
  return left.severity === right.severity;
}

/**
 * Audit Token Economy v1 spec §3: a "targeted" round makes no LLM re-audit
 * call. Deterministic verdict per selected issue: it counts as fixed iff
 * its evidence quote no longer appears verbatim in the revised text.
 * Issues without evidence are fixed-on-trust (the user explicitly selected
 * them for revision). Unselected issues are carried over untouched, so the
 * gate keeps showing them. Unfixed issues stay in the report — the next
 * round's selection flow then sees the repeat and escalates via
 * determineVerificationLevel (hasRepeatedVerifyFailure).
 *
 * Anchors are re-stamped against the revised text so line anchors don't
 * point at stale offsets; `passed` is recomputed from the surviving set.
 */
export function synthesizeTargetedAudit(
  previous: AuditReport,
  selectedIssues: ReadonlyArray<AuditIssue>,
  revisedText: string,
): AuditReport {
  const selectedIds = new Set(selectedIssues.map((issue) => issue.id));
  const survivors = previous.issues.filter((issue) => {
    if (!selectedIds.has(issue.id)) return true; // untouched → keep
    if (issue.evidence === undefined || issue.evidence === "") return false; // fixed on trust
    return revisedText.includes(issue.evidence); // still present → unfixed, keep
  });
  const issues = survivors.map((issue) => ({
    ...issue,
    anchor: computeAnchor(issue.evidence, revisedText),
  }));
  const fixedCount = previous.issues.length - issues.length;
  return {
    ...previous,
    reportId: genId("audit"),
    generatedAt: nowIso(),
    passed: !issues.some((issue) => issue.severity === "block"),
    issues,
    summary: `定向核销（无 LLM 重审）：已核销 ${fixedCount} 条，剩余 ${issues.length} 条。`,
  };
}
