import { describe, expect, it } from "vitest";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import { consistencyPreflight } from "./consistency-preflight.js";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "tf",
    subject: "林烬",
    predicate: "持有",
    object: "木剑",
    validFrom: 1,
    validUntil: null,
    sourceChapter: 1,
    provenance: "extracted",
    confidence: 0.8,
    status: "canonical",
    ...over,
  };
}

function stateWith(facts: TemporalFact[]): RuntimeState {
  return {
    ...emptyRuntimeState(),
    characters: [
      {
        id: "char-lin",
        name: "林烬",
        role: "protagonist",
        tags: [],
        aliases: [],
        knownInfo: [],
        unknownInfo: [],
      },
    ],
    temporalFacts: facts,
  };
}

describe("consistencyPreflight", () => {
  it("warns when a new exclusive-state fact overlaps a live old fact with a different object", () => {
    const oldFact = fact({ id: "tf-old", object: "木剑", sourceChapter: 1 });
    const newFact = fact({
      id: "tf-new",
      object: "黑钥匙",
      validFrom: 3,
      sourceChapter: 3,
      evidenceQuote: "林烬把黑钥匙攥在掌心。",
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 3);

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      kind: "exclusive_state_overlap",
      severity: "warn",
      subject: "林烬",
      predicateFamily: "possession",
      oldFactIds: ["tf-old"],
      newFactIds: ["tf-new"],
      chapters: [1, 3],
      oldObject: "木剑",
      newObject: "黑钥匙",
      evidence: { new: "林烬把黑钥匙攥在掌心。" },
    });
    expect(out.warnings[0]?.explanation).toContain("状态冲突");
  });

  it("does not warn when the old object is the same", () => {
    const oldFact = fact({ id: "tf-old", object: "黑钥匙" });
    const newFact = fact({ id: "tf-new", object: "黑钥匙", validFrom: 3, sourceChapter: 3 });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 3);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });

  it("does not warn when the old fact is expired before the chapter", () => {
    const oldFact = fact({ id: "tf-old", object: "木剑", validUntil: 2 });
    const newFact = fact({ id: "tf-new", object: "黑钥匙", validFrom: 3, sourceChapter: 3 });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 3);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });

  it("does not mutate state or write usage sidecar fields", () => {
    const oldFact = fact({ id: "tf-old", object: "木剑" });
    const state = stateWith([oldFact]);
    const before = JSON.stringify(state);

    consistencyPreflight([fact({ id: "tf-new", object: "黑钥匙", sourceChapter: 3 })], state, 3);

    expect(JSON.stringify(state)).toBe(before);
    expect(state.factUsageStats).toEqual({});
  });
});
