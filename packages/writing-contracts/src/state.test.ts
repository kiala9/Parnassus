import { describe, it, expect } from "vitest";
import {
  TemporalFactSchema,
  RuntimeStateSchema,
  RuntimeStateDeltaSchema,
  emptyRuntimeState,
  deltaSliceKeys,
} from "./state";

describe("TemporalFact schema", () => {
  it("parses a minimal fact and applies defaults", () => {
    const fact = TemporalFactSchema.parse({
      id: "tf-1",
      subject: "林秋",
      predicate: "at_location",
      object: "青阳殿",
      validFrom: 5,
      sourceChapter: 5,
    });
    expect(fact.validUntil).toBeNull();
    expect(fact.provenance).toBe("extracted");
    expect(fact.confidence).toBe(0.8);
  });

  it("RuntimeState defaults temporalFacts to [] (old snapshots load)", () => {
    const state = RuntimeStateSchema.parse({
      worldClock: { currentChapter: 3 },
      characters: [],
      hooks: [],
      summaries: [],
    });
    expect(state.temporalFacts).toEqual([]);
  });

  it("emptyRuntimeState includes temporalFacts: []", () => {
    expect(emptyRuntimeState().temporalFacts).toEqual([]);
  });

  it("RuntimeStateDelta accepts temporalFactOps with defaults", () => {
    const delta = RuntimeStateDeltaSchema.parse({
      chapter: 5,
      temporalFactOps: { upsert: [] },
    });
    expect(delta.temporalFactOps?.retract).toEqual([]);
    expect(delta.temporalFactOps?.expire).toEqual([]);
  });

  it("deltaSliceKeys includes facts/<id> for upserted facts", () => {
    const keys = deltaSliceKeys(
      RuntimeStateDeltaSchema.parse({
        chapter: 5,
        temporalFactOps: {
          upsert: [
            {
              id: "tf-9",
              subject: "a",
              predicate: "b",
              object: "c",
              validFrom: 5,
              sourceChapter: 5,
            },
          ],
        },
      }),
    );
    expect(keys).toContain("facts/tf-9");
  });
});
