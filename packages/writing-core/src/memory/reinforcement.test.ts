import { describe, it, expect } from "vitest";
import { usageScore } from "./reinforcement.js";
import type { FactUsageStats } from "@muses/writing-contracts";

function stats(over: Partial<FactUsageStats> = {}): FactUsageStats {
  return { positive: 0, negative: 0, bySignal: {}, byPurpose: {}, ...over };
}

describe("usageScore", () => {
  it("returns baseline 1.0 for missing/empty stats", () => {
    expect(usageScore(undefined, "write_chapter")).toBe(1.0);
    expect(usageScore(stats(), "write_chapter")).toBeCloseTo(1.0, 5);
  });
  it("strong positive usage lifts above baseline, bounded <= 1.8", () => {
    const s = stats({ bySignal: { used_in_writer_output: 5, confirmed_by_user: 3 } });
    const v = usageScore(s, "write_chapter");
    expect(v).toBeGreaterThan(1.0);
    expect(v).toBeLessThanOrEqual(1.8);
  });
  it("negative signal drives score below baseline, bounded >= 0.65", () => {
    const s = stats({ bySignal: { contradicted_by_user: 4, caused_audit_failure: 2 } });
    const v = usageScore(s, "write_chapter");
    expect(v).toBeLessThan(1.0);
    expect(v).toBeGreaterThanOrEqual(0.65);
  });
  it("mere retrieval barely moves the score (anti rich-get-richer)", () => {
    const s = stats({ bySignal: { retrieved: 10 } });
    // retrieved weight 0.2 (GPT-Pro-reviewed) + log1p compression: 10 retrievals
    // → 1 + log1p(2)*0.15 ≈ 1.165. Bound is 1.2 (still catches a cranked weight:
    // 0.5 would give ≈1.27 and fail). retrieval can never reach the 1.8 ceiling.
    expect(usageScore(s, "write_chapter")).toBeLessThan(1.2);
  });
  it("per-purpose bucket boosts the matching purpose", () => {
    const s = stats({ byPurpose: { audit_consistency: 6 } });
    expect(usageScore(s, "audit_consistency")).toBeGreaterThan(usageScore(s, "write_chapter"));
  });
});

import { recordFactUsage, foldUsageEvents, type FactUsageEvent } from "./reinforcement.js";
import { applyDelta } from "../diff/apply-delta.js";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import { readModelFromState } from "../../test-support/read-model-from-state.js";
import { retrieve } from "./retrieval.js";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f", subject: "林烬", predicate: "拥有", object: "黑钥匙",
    validFrom: 1, validUntil: null, sourceChapter: 1,
    provenance: "extracted", confidence: 0.8, status: "canonical", ...over,
  };
}
const evt = (over: Partial<FactUsageEvent> = {}): FactUsageEvent => ({
  factId: "f1", signal: "used_in_writer_output", purpose: "write_chapter", atChapter: 4, ...over,
});

describe("recordFactUsage", () => {
  it("produces a delta that increments positive + bySignal + byPurpose", () => {
    const base = emptyRuntimeState();
    const delta = recordFactUsage(base, evt());
    const after = applyDelta(base, delta);
    const s = after.factUsageStats["f1"];
    expect(s?.bySignal["used_in_writer_output"]).toBe(1);
    expect(s?.byPurpose["write_chapter"]).toBe(1);
    expect(s?.positive).toBeGreaterThan(0);
    expect(s?.lastUsedChapter).toBe(4);
  });
  it("accumulates onto prior stats (idempotent reducer, monotonic counts)", () => {
    let st = emptyRuntimeState();
    st = applyDelta(st, recordFactUsage(st, evt()));
    st = applyDelta(st, recordFactUsage(st, evt()));
    expect(st.factUsageStats["f1"]?.bySignal["used_in_writer_output"]).toBe(2);
  });
  it("a contradiction increments negative + lastContradictedChapter", () => {
    const base = emptyRuntimeState();
    const after = applyDelta(base, recordFactUsage(base, evt({ signal: "contradicted_by_user", atChapter: 6 })));
    expect(after.factUsageStats["f1"]?.negative).toBeGreaterThan(0);
    expect(after.factUsageStats["f1"]?.lastContradictedChapter).toBe(6);
  });
});

describe("foldUsageEvents (approve-time batch) + reinforcement raises rank", () => {
  it("folds a run buffer into one delta; reinforced fact outranks an equal peer", () => {
    let st: RuntimeState = {
      ...emptyRuntimeState(),
      characters: [{ id: "char_lin", name: "林烬", role: "protagonist", tags: [], aliases: [], knownInfo: [], unknownInfo: [] }],
      temporalFacts: [
        fact({ id: "f1", object: "黑钥匙" }),
        fact({ id: "f2", object: "黑钥匙" }),
      ],
    };
    const before = retrieve({ atChapter: 5, purpose: "write_chapter", keywords: ["黑钥匙"] }, st, undefined, readModelFromState(st));
    expect(before.map((r) => r.fact.id)).toEqual(["f1", "f2"]); // deterministic tie-break by id

    const buffer: FactUsageEvent[] = [
      evt({ factId: "f2", signal: "confirmed_by_user", atChapter: 5 }),
      evt({ factId: "f2", signal: "used_in_writer_output", atChapter: 5 }),
    ];
    st = applyDelta(st, foldUsageEvents(st, buffer));

    const after = retrieve({ atChapter: 5, purpose: "write_chapter", keywords: ["黑钥匙"] }, st, undefined, readModelFromState(st));
    expect(after[0].fact.id).toBe("f2"); // reinforced fact now leads
    expect(before[0].fact.id).toBe("f1"); // sanity: order really changed
  });
});
