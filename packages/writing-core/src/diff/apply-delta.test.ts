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

describe("applyDelta temporalFacts — robustness (review fixes)", () => {
  // MAJOR (Codex review): FileSystemSnapshotStore.hydrate() raw-casts
  // truth.json to RuntimeState without RuntimeStateSchema.parse, so a
  // pre-PM-1 snapshot yields `temporalFacts: undefined`. applyDelta must not
  // throw on `[...undefined]` when an existing book is upgraded.
  it("tolerates legacy state missing temporalFacts (raw-cast hydration)", () => {
    const legacy = { ...emptyRuntimeState() };
    delete (legacy as { temporalFacts?: unknown }).temporalFacts;
    const next = applyDelta(legacy, {
      chapter: 5,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    });
    expect(next.temporalFacts).toEqual([]);
  });

  // Opus review NIT: lock in the deeper aliasing guarantee — retract writes a
  // NEW object into the NEW array; the original fact object stays untouched.
  it("retract does not mutate the original fact object", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    applyDelta(start, {
      chapter: 8,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [], retract: ["tf-1"], expire: [] },
    });
    expect(start.temporalFacts[0]?.validUntil).toBeNull();
  });
});

describe("PM-2 factUsageStats apply + hydrate guard", () => {
  it("upserts usage stats", () => {
    const before = emptyRuntimeState();
    const after = applyDelta(before, {
      chapter: 4,
      summaryAppends: [], summaryConsolidations: [], notes: [],
      factUsageStatsOps: {
        upsert: { "f1": { positive: 2, negative: 0, bySignal: { retrieved: 2 }, byPurpose: { write_chapter: 2 }, lastUsedChapter: 4 } },
      },
    });
    expect(after.factUsageStats["f1"]?.positive).toBe(2);
    expect(before.factUsageStats).toEqual({}); // immutability
  });

  it("does not throw on raw-cast hydrated state missing factUsageStats", () => {
    const raw = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete raw.factUsageStats; // simulate pre-PM-2 truth.json JSON.parse cast
    const after = applyDelta(raw as never, {
      chapter: 1, summaryAppends: [], summaryConsolidations: [], notes: [],
      factUsageStatsOps: { upsert: { "f1": { positive: 1, negative: 0, bySignal: {}, byPurpose: {} } } },
    });
    expect(after.factUsageStats["f1"]?.positive).toBe(1);
  });
});
