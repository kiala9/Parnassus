import { describe, it, expect } from "vitest";
import { classify, deriveFactMeta, recencyScore } from "./importance.js";
import type { TemporalFact } from "@muses/writing-contracts";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f", subject: "林烬", predicate: "拥有", object: "黑钥匙",
    validFrom: 3, validUntil: null, sourceChapter: 3,
    provenance: "extracted", confidence: 0.8, status: "canonical", ...over,
  };
}

describe("classify", () => {
  it.each([
    ["拥有", "item_state"], ["拿着", "item_state"], ["失去", "item_state"],
    ["知道", "knowledge_state"], ["误以为", "belief_state"],
    ["承诺", "plot_arc"], ["规则", "world_rule"], ["讨厌", "character_core"],
    ["在场", "scene_detail"],
  ])("classifies %s as %s", (pred, cat) => {
    expect(classify(pred)).toBe(cat);
  });
  it("falls back to default for unknown predicate", () => {
    expect(classify("咕噜咕噜")).toBe("default");
  });
});

describe("recencyScore", () => {
  it("world_rule does not decay over distance", () => {
    const f = fact({ predicate: "规则", sourceChapter: 1 });
    expect(recencyScore(f, 50)).toBeCloseTo(1.0, 5);
  });
  it("scene_detail decays fast", () => {
    const f = fact({ predicate: "在场", sourceChapter: 1 });
    expect(recencyScore(f, 10)).toBeLessThan(0.2);
  });
  it("uses lastEvidenceChapter when present (item_state)", () => {
    const stale = fact({ predicate: "拥有", sourceChapter: 1 });
    const reEvidenced = fact({ predicate: "拥有", sourceChapter: 1, lastEvidenceChapter: 18 });
    expect(recencyScore(reEvidenced, 20)).toBeGreaterThan(recencyScore(stale, 20));
  });
  it("at the source chapter recency is 1", () => {
    expect(recencyScore(fact({ predicate: "拥有", sourceChapter: 7 }), 7)).toBeCloseTo(1.0, 5);
  });
});

describe("deriveFactMeta importance", () => {
  it("authored fact outweighs extracted at same category", () => {
    const a = deriveFactMeta(fact({ predicate: "规则", provenance: "authored" }));
    const b = deriveFactMeta(fact({ predicate: "规则", provenance: "extracted" }));
    expect(a.importancePrior).toBeGreaterThan(b.importancePrior);
  });
  it("structural category outweighs scene detail", () => {
    const core = deriveFactMeta(fact({ predicate: "规则" }));
    const detail = deriveFactMeta(fact({ predicate: "在场" }));
    expect(core.importancePrior).toBeGreaterThan(detail.importancePrior);
  });
});
