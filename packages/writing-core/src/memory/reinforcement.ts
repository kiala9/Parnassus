/**
 * PM-2: reinforcement. usageScore turns a fact's accumulated FactUsageStats
 * into a bounded rerank multiplier [0.65, 1.8] (baseline 1.0). Signal-weighted
 * (not raw count): mere retrieval barely counts; writer-use / plan-citation /
 * user-confirmation count strongly; user-contradiction / audit-failure push
 * below baseline. Per-purpose bucket boosts task-relevant facts. Caps prevent
 * rich-get-richer runaway. recordFactUsage (below) produces the write delta.
 */

import type { FactUsageStats } from "@muses/writing-contracts";
import type { RetrievalPurpose } from "./normalize.js";

const POSITIVE_WEIGHTS: Record<string, number> = {
  retrieved: 0.2,
  included_in_context: 0.5,
  cited_by_plan: 1.0,
  used_in_writer_output: 1.2,
  flagged_by_auditor: 1.5,
  confirmed_by_user: 2.0,
};
const NEGATIVE_WEIGHTS: Record<string, number> = {
  ignored_after_read: 0.5,
  contradicted_by_user: 2.0,
  caused_audit_failure: 2.5,
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function usageScore(
  stats: FactUsageStats | undefined,
  purpose: RetrievalPurpose,
): number {
  if (!stats) return 1.0;
  let positive = 0;
  let negative = 0;
  for (const [sig, w] of Object.entries(POSITIVE_WEIGHTS)) {
    positive += w * (stats.bySignal[sig] ?? 0);
  }
  for (const [sig, w] of Object.entries(NEGATIVE_WEIGHTS)) {
    negative += w * (stats.bySignal[sig] ?? 0);
  }
  const purposeBoost = stats.byPurpose[purpose] ?? 0;
  const raw = 1 + Math.log1p(positive + purposeBoost) * 0.15 - Math.log1p(negative) * 0.25;
  return clamp(raw, 0.65, 1.8);
}
