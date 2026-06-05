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
