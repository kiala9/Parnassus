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

import type { RuntimeState, RuntimeStateDelta } from "@muses/writing-contracts";

export type FactUsageSignal = keyof typeof POSITIVE_WEIGHTS | keyof typeof NEGATIVE_WEIGHTS;

export interface FactUsageEvent {
  factId: string;
  signal: FactUsageSignal;
  purpose: RetrievalPurpose;
  atChapter: number;
  consumer?: "orchestrator" | "planner" | "writer" | "auditor" | "user";
  runId?: string;
}

function emptyStats(): FactUsageStats {
  return { positive: 0, negative: 0, bySignal: {}, byPurpose: {} };
}

/** Fold a single event onto a (copied) stats record. Pure. */
function applyEvent(prev: FactUsageStats | undefined, e: FactUsageEvent): FactUsageStats {
  const s: FactUsageStats = {
    positive: prev?.positive ?? 0,
    negative: prev?.negative ?? 0,
    bySignal: { ...(prev?.bySignal ?? {}) },
    byPurpose: { ...(prev?.byPurpose ?? {}) },
  };
  if (prev?.lastUsedChapter !== undefined) s.lastUsedChapter = prev.lastUsedChapter;
  if (prev?.lastConfirmedChapter !== undefined) s.lastConfirmedChapter = prev.lastConfirmedChapter;
  if (prev?.lastContradictedChapter !== undefined) s.lastContradictedChapter = prev.lastContradictedChapter;
  s.bySignal[e.signal] = (s.bySignal[e.signal] ?? 0) + 1;
  s.byPurpose[e.purpose] = (s.byPurpose[e.purpose] ?? 0) + 1;
  const isNegative = e.signal in NEGATIVE_WEIGHTS;
  if (isNegative) s.negative += 1;
  else s.positive += 1;
  s.lastUsedChapter = e.atChapter;
  if (e.signal === "confirmed_by_user") s.lastConfirmedChapter = e.atChapter;
  if (e.signal === "contradicted_by_user") s.lastContradictedChapter = e.atChapter;
  return s;
}

/** Delta for a single usage event. The full recomputed stats go in the upsert
 *  (applyDelta just sets it — see Ship A3). */
export function recordFactUsage(state: RuntimeState, event: FactUsageEvent): RuntimeStateDelta {
  const next = applyEvent(state.factUsageStats[event.factId], event);
  return {
    chapter: event.atChapter,
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
    factUsageStatsOps: { upsert: { [event.factId]: next } },
  };
}

/**
 * Fold a whole run's usage buffer into ONE delta. Intended to be committed at
 * chapter approve() time so reinforcement shares truth.json snapshot/rewind
 * lifecycle and NEVER trains on rejected/aborted drafts (Codex review guard).
 * Sequential fold so multiple events on the same factId accumulate correctly.
 */
export function foldUsageEvents(state: RuntimeState, events: readonly FactUsageEvent[]): RuntimeStateDelta {
  const working = new Map<string, FactUsageStats>();
  let chapter = state.worldClock.currentChapter;
  for (const e of events) {
    const prev = working.get(e.factId) ?? state.factUsageStats[e.factId];
    working.set(e.factId, applyEvent(prev, e));
    chapter = e.atChapter;
  }
  const upsert: Record<string, FactUsageStats> = {};
  for (const [id, s] of working) upsert[id] = s;
  return {
    chapter,
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
    factUsageStatsOps: { upsert },
  };
}

// silence unused import in builds that tree-shake emptyStats out
void emptyStats;
