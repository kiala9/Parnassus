import { describe, it, expect } from "vitest";
import { temporalGate } from "./gates.js";
import type { TemporalFact } from "@muses/writing-contracts";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f", subject: "林烬", predicate: "拥有", object: "黑钥匙",
    validFrom: 3, validUntil: null, sourceChapter: 3,
    provenance: "extracted", confidence: 0.8, status: "canonical", ...over,
  };
}

describe("temporalGate", () => {
  it("live_only: live passes, future blocked, expired blocked", () => {
    expect(temporalGate(fact({ validFrom: 1, validUntil: null }), { atChapter: 5, temporalScope: "live_only", purpose: "write_chapter" }).verdict).toBe("pass");
    expect(temporalGate(fact({ validFrom: 9 }), { atChapter: 5, temporalScope: "live_only", purpose: "write_chapter" }).verdict).toBe("blocked_future");
    expect(temporalGate(fact({ validFrom: 1, validUntil: 3 }), { atChapter: 5, temporalScope: "live_only", purpose: "write_chapter" }).verdict).toBe("blocked_expired");
  });
  it("validUntil is inclusive (live at the closing chapter)", () => {
    expect(temporalGate(fact({ validFrom: 1, validUntil: 5 }), { atChapter: 5, temporalScope: "live_only", purpose: "audit_consistency" }).verdict).toBe("pass");
  });
  it("live_plus_expired: expired passes with penalty multiplier < 1", () => {
    const g = temporalGate(fact({ validFrom: 1, validUntil: 3 }), { atChapter: 5, temporalScope: "live_plus_expired", purpose: "audit_consistency" });
    expect(g.verdict).toBe("expired_penalty");
    expect(g.multiplier).toBeLessThan(1);
    expect(g.multiplier).toBeGreaterThan(0);
  });
  it("future_plans requires plan_future/debug purpose", () => {
    expect(temporalGate(fact({ validFrom: 9 }), { atChapter: 5, temporalScope: "future_plans", purpose: "plan_future" }).verdict).toBe("future_penalty");
    expect(temporalGate(fact({ validFrom: 9 }), { atChapter: 5, temporalScope: "future_plans", purpose: "write_chapter" }).verdict).toBe("blocked_future");
  });
});

import { statusGate } from "./gates.js";

describe("statusGate", () => {
  it("canonical passes", () => {
    expect(statusGate(fact({ status: "canonical" }), { atChapter: 5, temporalScope: "live_only", purpose: "write_chapter" }).multiplier).toBe(1);
  });
  it("candidate is penalized for writing", () => {
    const g = statusGate(fact({ status: "candidate" }), { atChapter: 5, temporalScope: "live_only", purpose: "write_chapter" });
    expect(g.multiplier).toBeLessThan(1);
    expect(g.multiplier).toBeGreaterThan(0);
  });
  it("deprecated blocked for writing, allowed-with-penalty for debug", () => {
    expect(statusGate(fact({ status: "deprecated" }), { atChapter: 5, temporalScope: "live_only", purpose: "write_chapter" }).multiplier).toBe(0);
    expect(statusGate(fact({ status: "deprecated" }), { atChapter: 5, temporalScope: "all_for_debug", purpose: "debug_memory" }).multiplier).toBeGreaterThan(0);
  });
  it("contested passes for audit, heavily penalized otherwise", () => {
    expect(statusGate(fact({ status: "contested" }), { atChapter: 5, temporalScope: "live_only", purpose: "audit_consistency" }).multiplier).toBeGreaterThan(0.5);
    expect(statusGate(fact({ status: "contested" }), { atChapter: 5, temporalScope: "live_only", purpose: "write_chapter" }).multiplier).toBeLessThan(0.5);
  });
  it("missing status (raw-cast hydrate) treated as canonical", () => {
    const raw = { ...fact() } as Record<string, unknown>;
    delete raw.status;
    expect(statusGate(raw as never, { atChapter: 5, temporalScope: "live_only", purpose: "write_chapter" }).multiplier).toBe(1);
  });
});
