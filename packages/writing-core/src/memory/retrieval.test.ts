import { describe, it, expect } from "vitest";
import { matchScore } from "./retrieval.js";
import { normalizeQuery } from "./normalize.js";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";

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

describe("matchScore", () => {
  it("returns neutral 1.0 when the query has no terms", () => {
    const q = normalizeQuery({ atChapter: 5, purpose: "context_compile", predicateClasses: ["world_rule"] }, st);
    expect(matchScore(fact(), q, st)).toBe(1.0);
  });
  it("scores a structured entity hit above a bare keyword hit", () => {
    const qEntity = normalizeQuery({ atChapter: 5, purpose: "write_chapter", subject: "小林" }, st);
    const qKeyword = normalizeQuery({ atChapter: 5, purpose: "write_chapter", keywords: ["黑钥匙"] }, st);
    expect(matchScore(fact(), qEntity, st)).toBeGreaterThan(matchScore(fact(), qKeyword, st));
  });
  it("returns 0 when terms exist but nothing matches", () => {
    const q = normalizeQuery({ atChapter: 5, purpose: "write_chapter", keywords: ["飞船"] }, st);
    expect(matchScore(fact(), q, st)).toBe(0);
  });
});
