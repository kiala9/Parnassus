import {
  AUDIT_MODULE_TO_CATEGORY,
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

export const SPAN_PRESERVATION_THRESHOLD = 0.8;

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
  // verifyFailures ladder (strictness fix §5.2): two survived 核销 rounds
  // → the deterministic check has failed twice on this issue, go full.
  if (ctx.selectedIssues.some((i) => (i.verifyFailures ?? 0) >= 2)) {
    return "full_audit";
  }

  if (ctx.largeDeletionAcknowledged) return "full_regression_scan";
  if (ctx.selectedIssues.some((i) => (i.verifyFailures ?? 0) >= 1)) {
    return "full_regression_scan";
  }
  // Strictness fix §5.3: an unmappable issue must not slip into the
  // zero-LLM tier — resolveAuditScope then escalates that round to full.
  if (
    ctx.selectedIssues.some(
      (i) => i.module === undefined && i.majorCategory === undefined,
    )
  ) {
    return "full_regression_scan";
  }

  // Cross >= 2 major categories → full regression scan. Fall back to the
  // module-derived category for legacy issues predating the parse stamp.
  const categories = new Set(
    ctx.selectedIssues
      .map(
        (i) =>
          i.majorCategory
          ?? (i.module !== undefined ? AUDIT_MODULE_TO_CATEGORY[i.module] : undefined),
      )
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
 * Audit Token Economy v1 spec §3 + Re-audit Strictness Fix: a "targeted"
 * round makes no LLM re-audit call. Deterministic verdict per selected
 * issue: fixed iff its evidence quote no longer appears verbatim in the
 * revised text; issues without evidence are fixed-on-trust (the user
 * explicitly selected them for revision). Survivors (selected but evidence
 * intact) get verifyFailures+1, which the NEXT round's
 * determineVerificationLevel escalates (>=1 regression, >=2 full). The
 * report is flagged `synthesized` so downstream consumers can tell a 核销
 * from a real audit. Anchors re-stamp against the revised text and
 * `passed` is recomputed from the surviving set.
 */
export function synthesizeTargetedAudit(
  previous: AuditReport,
  selectedIssues: ReadonlyArray<AuditIssue>,
  revisedText: string,
): AuditReport {
  const selectedIds = new Set(selectedIssues.map((issue) => issue.id));
  let fixedCount = 0;
  const issues = previous.issues.flatMap((issue): AuditIssue[] => {
    const anchored = { ...issue, anchor: computeAnchor(issue.evidence, revisedText) };
    if (!selectedIds.has(issue.id)) return [anchored]; // untouched → carry
    if (issue.evidence === undefined || issue.evidence === "") {
      fixedCount += 1;
      return []; // fixed on trust (explicitly selected, nothing checkable)
    }
    if (!revisedText.includes(issue.evidence)) {
      fixedCount += 1;
      return []; // evidence gone → fixed
    }
    return [{ ...anchored, verifyFailures: (issue.verifyFailures ?? 0) + 1 }];
  });
  return {
    ...previous,
    reportId: genId("audit"),
    generatedAt: nowIso(),
    passed: !issues.some((issue) => issue.severity === "block"),
    issues,
    synthesized: true,
    summary: `定向核销（无 LLM 重审）：已核销 ${fixedCount} 条，剩余 ${issues.length} 条。`,
  };
}

/**
 * Re-audit Strictness Fix spec §4: a scoped (subset) re-audit must not
 * erase what it didn't look at. Issues from modules outside `modulesRun`
 * (or with no module at all — conservative) carry over with re-stamped
 * anchors; `passed` is recomputed over the union.
 */
export function mergeScopedReaudit(
  previous: AuditReport,
  fresh: AuditReport,
  modulesRun: ReadonlyArray<AuditModule>,
  revisedText: string,
): AuditReport {
  const run = new Set(modulesRun);
  const carried = previous.issues
    .filter((issue) => issue.module === undefined || !run.has(issue.module))
    .map((issue) => ({ ...issue, anchor: computeAnchor(issue.evidence, revisedText) }));
  const issues = [...fresh.issues, ...carried];
  const carriedModules = [...new Set(carried.map((i) => i.module ?? "unknown"))];
  return {
    ...fresh,
    passed: !issues.some((issue) => issue.severity === "block"),
    issues,
    summary: `${fresh.summary}\nscoped merge: carried ${carried.length} issue(s) from unrun modules [${carriedModules.join(", ")}]`,
  };
}

/**
 * Re-audit Strictness Fix spec §5.1: deterministic paragraph-survival
 * replacement ratio. 1 - (old paragraphs still verbatim in the revised
 * text / old paragraph count). Empty previous text → 0 (no guard signal).
 */
export function computeReplacementRatio(previousText: string, revisedText: string): number {
  const paragraphs = previousText
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (paragraphs.length === 0) return 0;
  const surviving = paragraphs.filter((p) => revisedText.includes(p)).length;
  return 1 - surviving / paragraphs.length;
}
