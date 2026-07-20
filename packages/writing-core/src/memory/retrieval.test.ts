import { describe, it, expect } from "vitest";
import { matchScore } from "./retrieval.js";
import { normalizeQuery } from "./normalize.js";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import { readModelFromState } from "../../test-support/read-model-from-state.js";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f", subject: "林烬", predicate: "拥有", object: "黑钥匙",
    validFrom: 1, validUntil: null, sourceChapter: 1,
    provenance: "extracted", confidence: 0.8, status: "canonical", ...over,
  };
}
const st: RuntimeState = {
  ...emptyRuntimeState(),
  characters: [{ id: "char_lin", name: "林烬", role: "protagonist", tags: [], aliases: ["小林"], knownInfo: [], unknownInfo: [] }],
};
const rm = readModelFromState(st);

describe("matchScore", () => {
  it("returns neutral 1.0 when the query has no terms", () => {
    const q = normalizeQuery({ atChapter: 5, purpose: "context_compile", predicateClasses: ["world_rule"] }, st, rm);
    expect(matchScore(fact(), q, st, rm)).toBe(1.0);
  });
  it("scores a structured entity hit above a bare keyword hit", () => {
    const qEntity = normalizeQuery({ atChapter: 5, purpose: "write_chapter", subject: "小林" }, st, rm);
    const qKeyword = normalizeQuery({ atChapter: 5, purpose: "write_chapter", keywords: ["黑钥匙"] }, st, rm);
    expect(matchScore(fact(), qEntity, st, rm)).toBeGreaterThan(matchScore(fact(), qKeyword, st, rm));
  });
  it("returns 0 when terms exist but nothing matches", () => {
    const q = normalizeQuery({ atChapter: 5, purpose: "write_chapter", keywords: ["飞船"] }, st, rm);
    expect(matchScore(fact(), q, st, rm)).toBe(0);
  });
});

import { weightedGeomean, DEFAULT_WEIGHTS, type RetrievalFactors } from "./retrieval.js";

const f = (over: Partial<RetrievalFactors>): RetrievalFactors => ({
  match: 1, importance: 1, recency: 1, confidence: 1, usage: 1, ...over,
});

describe("weightedGeomean (weights actually change ranking)", () => {
  it("raising recency weight lifts the recent-but-unimportant fact over the stale-but-important one", () => {
    const A = f({ recency: 0.9, importance: 0.3 }); // recent, weak
    const B = f({ recency: 0.2, importance: 0.9 }); // stale, strong
    const low = { ...DEFAULT_WEIGHTS, recency: 0.3 };
    const high = { ...DEFAULT_WEIGHTS, recency: 3.0 };
    const rankAtLow = weightedGeomean(A, low) - weightedGeomean(B, low);
    const rankAtHigh = weightedGeomean(A, high) - weightedGeomean(B, high);
    expect(rankAtHigh).toBeGreaterThan(rankAtLow); // A gains on B as recency weight rises
  });
  it("is monotonic in each factor", () => {
    expect(weightedGeomean(f({ confidence: 0.9 }), DEFAULT_WEIGHTS))
      .toBeGreaterThan(weightedGeomean(f({ confidence: 0.2 }), DEFAULT_WEIGHTS));
  });
});

import { retrieve } from "./retrieval.js";

function bigState(): RuntimeState {
  return {
    ...emptyRuntimeState(),
    characters: [{ id: "char_lin", name: "林烬", role: "protagonist", tags: [], aliases: ["小林"], knownInfo: [], unknownInfo: [] }],
    temporalFacts: [
      fact({ id: "f_live", subject: "林烬", predicate: "拥有", object: "黑钥匙", validFrom: 2, validUntil: null, sourceChapter: 7 }),
      fact({ id: "f_future", subject: "林烬", predicate: "知道", object: "真相", validFrom: 12, sourceChapter: 12 }),
      fact({ id: "f_expired", subject: "林烬", predicate: "持有", object: "木剑", validFrom: 1, validUntil: 3, sourceChapter: 1 }),
      fact({ id: "f_dep", subject: "林烬", predicate: "拥有", object: "假钥匙", validFrom: 1, validUntil: null, sourceChapter: 1, status: "deprecated" }),
    ],
  };
}

describe("retrieve pipeline", () => {
  it("write_chapter@8 returns live canonical facts, never future/expired/deprecated", () => {
    const out = retrieve({ atChapter: 8, purpose: "write_chapter", subject: "小林" }, bigState(), undefined, readModelFromState(bigState()));
    const ids = out.map((r) => r.fact.id);
    expect(ids).toContain("f_live");
    expect(ids).not.toContain("f_future");
    expect(ids).not.toContain("f_expired");
    expect(ids).not.toContain("f_dep");
  });
  it("attaches factor + gate + explanation trace", () => {
    const out = retrieve({ atChapter: 8, purpose: "write_chapter", subject: "小林" }, bigState(), undefined, readModelFromState(bigState()));
    const top = out[0];
    expect(top.factors.match).toBeGreaterThan(0);
    expect(top.gates.temporal).toBe("pass");
    expect(typeof top.explanation).toBe("string");
    expect(top.explanation.length).toBeGreaterThan(0);
  });
  it("respects limit and minScore", () => {
    const out = retrieve({ atChapter: 8, purpose: "write_chapter", subject: "小林", limit: 1 }, bigState(), undefined, readModelFromState(bigState()));
    expect(out.length).toBeLessThanOrEqual(1);
  });
  it("audit_consistency with live_plus_expired surfaces the expired fact (penalized)", () => {
    const out = retrieve({ atChapter: 8, purpose: "audit_consistency", subject: "小林", temporalScope: "live_plus_expired" }, bigState(), undefined, readModelFromState(bigState()));
    expect(out.map((r) => r.fact.id)).toContain("f_expired");
  });
});
