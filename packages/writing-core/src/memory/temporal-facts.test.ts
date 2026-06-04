import { describe, it, expect } from "vitest";
import { factsValidAt, factsAbout } from "./temporal-facts.js";
import type { TemporalFact } from "@muses/writing-contracts";

const facts: TemporalFact[] = [
  { id: "a", subject: "林秋", predicate: "at", object: "青阳殿", validFrom: 3, validUntil: 6, sourceChapter: 3, provenance: "extracted", confidence: 0.8 },
  { id: "b", subject: "林秋", predicate: "at", object: "客栈", validFrom: 7, validUntil: null, sourceChapter: 7, provenance: "extracted", confidence: 0.8 },
  { id: "c", subject: "陈卫", predicate: "holds", object: "断剑", validFrom: 1, validUntil: null, sourceChapter: 1, provenance: "authored", confidence: 1 },
];

describe("factsValidAt", () => {
  it("includes facts whose interval covers the chapter (closed start, open/closed end)", () => {
    expect(factsValidAt(facts, 5).map((f) => f.id).sort()).toEqual(["a", "c"]);
  });
  it("treats validUntil=null as still valid", () => {
    expect(factsValidAt(facts, 9).map((f) => f.id).sort()).toEqual(["b", "c"]);
  });
  it("excludes facts before validFrom", () => {
    expect(factsValidAt(facts, 2).map((f) => f.id)).toEqual(["c"]);
  });
  it("includes the boundary chapter (validUntil inclusive)", () => {
    expect(factsValidAt(facts, 6).map((f) => f.id).sort()).toEqual(["a", "c"]);
  });
});

describe("factsAbout", () => {
  it("filters by subject", () => {
    expect(factsAbout(facts, "林秋").map((f) => f.id).sort()).toEqual(["a", "b"]);
  });
});
