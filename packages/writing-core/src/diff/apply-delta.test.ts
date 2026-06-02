import { describe, it, expect } from "vitest";
import { applyDelta } from "./apply-delta.js";
import { emptyRuntimeState, type TemporalFact } from "@muses/writing-contracts";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "tf-1",
    subject: "林秋",
    predicate: "at_location",
    object: "青阳殿",
    validFrom: 5,
    validUntil: null,
    sourceChapter: 5,
    provenance: "extracted",
    confidence: 0.8,
    ...over,
  };
}

describe("applyDelta temporalFactOps", () => {
  it("upsert adds a new fact and does not mutate input", () => {
    const before = emptyRuntimeState();
    const next = applyDelta(before, {
      chapter: 5,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [fact()], retract: [], expire: [] },
    });
    expect(next.temporalFacts).toHaveLength(1);
    expect(before.temporalFacts).toHaveLength(0); // immutable
  });

  it("upsert replaces an existing fact by id", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    const next = applyDelta(start, {
      chapter: 6,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: {
        upsert: [fact({ object: "客栈" })],
        retract: [],
        expire: [],
      },
    });
    expect(next.temporalFacts).toHaveLength(1);
    expect(next.temporalFacts[0]?.object).toBe("客栈");
  });

  it("retract closes a fact at the delta chapter", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    const next = applyDelta(start, {
      chapter: 8,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [], retract: ["tf-1"], expire: [] },
    });
    expect(next.temporalFacts[0]?.validUntil).toBe(8);
  });

  it("expire sets validUntil to the given chapter", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    const next = applyDelta(start, {
      chapter: 8,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [], retract: [], expire: [{ id: "tf-1", until: 7 }] },
    });
    expect(next.temporalFacts[0]?.validUntil).toBe(7);
  });

  it("delta without temporalFactOps leaves facts untouched", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    const next = applyDelta(start, {
      chapter: 6,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    });
    expect(next.temporalFacts).toHaveLength(1);
  });
});
