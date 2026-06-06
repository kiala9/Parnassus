import type { AuditIssue } from "@muses/writing-contracts";

export type VerificationLevel = "targeted" | "full_regression_scan" | "full_audit";

const SPAN_PRESERVATION_THRESHOLD = 0.8;

export function determineVerificationLevel(ctx: {
  selectedIssues: ReadonlyArray<AuditIssue>;
  hasBroaderRewrite?: boolean;
  hasRepeatedVerifyFailure?: boolean;
  largeDiffThreshold?: boolean;
}): VerificationLevel {
  // Full audit triggers
  if (ctx.hasBroaderRewrite) return "full_audit";
  if (ctx.hasRepeatedVerifyFailure) return "full_audit";
  if (ctx.largeDiffThreshold) return "full_audit";
  if (ctx.selectedIssues.some((i) => i.repairLevel === "replan_required")) {
    return "full_audit";
  }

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
    if (ni.majorCategory === undefined || ni.majorCategory !== originalIssue.majorCategory) return false;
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
      ni.majorCategory === originalIssue.majorCategory
      && ni.dimension === originalIssue.dimension
      && ctx.originalSpanHash !== ""
      && (ni as { spanHash?: string }).spanHash === ctx.originalSpanHash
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
