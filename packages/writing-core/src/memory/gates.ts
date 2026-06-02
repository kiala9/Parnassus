/**
 * PM-2: hard gates run before scoring. temporalGate enforces "no spoiler /
 * no continuity break" by default (future + expired blocked), with explicit
 * scope/purpose openings for audit / planner / debug. statusGate keeps
 * deprecated facts out of writing context. Pure.
 *
 * validUntil is INCLUSIVE (matches PM-1 factsValidAt): a fact with
 * validUntil = N is still live AT chapter N. expired ⇔ validUntil < atChapter.
 */

import type { TemporalFact } from "@muses/writing-contracts";
import type { RetrievalPurpose, TemporalScope } from "./normalize.js";

export interface GateContext {
  atChapter: number;
  temporalScope: TemporalScope;
  purpose: RetrievalPurpose;
}

export type TemporalVerdict =
  | "pass"
  | "expired_penalty"
  | "future_penalty"
  | "blocked_future"
  | "blocked_expired";

export interface TemporalGateResult {
  verdict: TemporalVerdict;
  multiplier: number; // 0 = blocked (drop), (0,1] = keep with this factor
}

function isLive(f: TemporalFact, ch: number): boolean {
  return f.validFrom <= ch && (f.validUntil === null || f.validUntil >= ch);
}
function isFuture(f: TemporalFact, ch: number): boolean {
  return f.validFrom > ch;
}
function isExpired(f: TemporalFact, ch: number): boolean {
  return f.validUntil !== null && f.validUntil < ch;
}

const pass = (): TemporalGateResult => ({ verdict: "pass", multiplier: 1 });
const block = (v: "blocked_future" | "blocked_expired"): TemporalGateResult => ({ verdict: v, multiplier: 0 });

export function temporalGate(fact: TemporalFact, ctx: GateContext): TemporalGateResult {
  const ch = ctx.atChapter;
  switch (ctx.temporalScope) {
    case "live_only":
      if (isLive(fact, ch)) return pass();
      return isFuture(fact, ch) ? block("blocked_future") : block("blocked_expired");
    case "live_plus_expired":
      if (isLive(fact, ch)) return pass();
      if (isExpired(fact, ch)) return { verdict: "expired_penalty", multiplier: 0.35 };
      return block("blocked_future");
    case "expired_only":
      return isExpired(fact, ch) ? { verdict: "expired_penalty", multiplier: 0.7 } : block("blocked_expired");
    case "future_plans":
      if (isLive(fact, ch)) return pass();
      if (isFuture(fact, ch)) {
        return ctx.purpose === "plan_future" || ctx.purpose === "debug_memory"
          ? { verdict: "future_penalty", multiplier: 0.5 }
          : block("blocked_future");
      }
      return block("blocked_expired");
    case "all_for_debug":
      return ctx.purpose === "debug_memory" ? pass() : block("blocked_future");
  }
}

export type StatusVerdict =
  | "pass"
  | "candidate_penalty"
  | "contested_penalty"
  | "blocked_deprecated";

export interface StatusGateResult {
  verdict: StatusVerdict;
  multiplier: number;
}

export function statusGate(fact: TemporalFact, ctx: GateContext): StatusGateResult {
  // `?? "canonical"` tolerates raw-cast hydrated facts with no status field.
  const status = fact.status ?? "canonical";
  const isAudit = ctx.purpose === "audit_consistency" || ctx.purpose === "audit_knowledge";
  const isDebug = ctx.purpose === "debug_memory";
  switch (status) {
    case "canonical":
      return { verdict: "pass", multiplier: 1 };
    case "candidate":
      return { verdict: "candidate_penalty", multiplier: isDebug ? 0.5 : 0.75 };
    case "contested":
      return isAudit
        ? { verdict: "pass", multiplier: 0.8 }
        : { verdict: "contested_penalty", multiplier: 0.3 };
    case "deprecated":
    case "superseded":
      return ctx.temporalScope === "all_for_debug"
        ? { verdict: "contested_penalty", multiplier: 0.2 }
        : { verdict: "blocked_deprecated", multiplier: 0 };
  }
}
