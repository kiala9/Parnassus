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
  it("warns missing_transition when a new exclusive-state fact changes without a bridge", () => {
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
      kind: "missing_transition",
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
    expect(out.warnings[0]?.explanation).toContain("缺少过渡桥段");
    expect(out.warnings[0]?.suggestedAction).toBe(
      "补一段桥段交代该变化，或人工裁决(接受新事实/标旧 superseded/标新 candidate)",
    );
  });

  it("does not warn or mark the new fact candidate when a relationship transition bridges the change", () => {
    const oldFact = fact({
      id: "tf-old",
      predicate: "忠于",
      object: "沈",
      validFrom: 5,
      sourceChapter: 5,
    });
    const transitionFact = fact({
      id: "tf-transition",
      predicate: "背叛",
      object: "沈",
      validFrom: 60,
      sourceChapter: 60,
    });
    const newFact = fact({
      id: "tf-new",
      predicate: "敌视",
      object: "沈",
      validFrom: 98,
      sourceChapter: 98,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact, transitionFact]), 98);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.has("tf-new")).toBe(false);
  });

  it("warns missing_transition and marks the new fact candidate when a relationship change lacks a bridge", () => {
    const oldFact = fact({
      id: "tf-old",
      predicate: "忠于",
      object: "沈",
      validFrom: 5,
      sourceChapter: 5,
    });
    const newFact = fact({
      id: "tf-new",
      predicate: "敌视",
      object: "沈",
      validFrom: 98,
      sourceChapter: 98,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 98);

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      kind: "missing_transition",
      subject: "林烬",
      oldObject: "沈",
      newObject: "沈",
      oldFactIds: ["tf-old"],
      newFactIds: ["tf-new"],
      chapters: [5, 98],
    });
  });

  it("does not warn when a possession transition bridges the object change", () => {
    const oldFact = fact({ id: "tf-old", object: "黑钥匙", validFrom: 10, sourceChapter: 10 });
    const transitionFact = fact({
      id: "tf-transition",
      predicate: "夺走",
      object: "黑钥匙",
      validFrom: 12,
      sourceChapter: 12,
    });
    const newFact = fact({
      id: "tf-new",
      object: "铁匣",
      validFrom: 13,
      sourceChapter: 13,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact, transitionFact]), 13);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });

  it("warns when same-subject transition facts are outside the old-to-new window", () => {
    const oldFact = fact({ id: "tf-old", object: "黑钥匙", validFrom: 10, sourceChapter: 10 });
    const staleTransition = fact({
      id: "tf-transition-stale",
      predicate: "夺走",
      object: "黑钥匙",
      validFrom: 9,
      sourceChapter: 9,
    });
    const futureTransition = fact({
      id: "tf-transition-future",
      predicate: "夺走",
      object: "黑钥匙",
      validFrom: 14,
      sourceChapter: 14,
    });
    const newFact = fact({
      id: "tf-new",
      object: "铁匣",
      validFrom: 13,
      sourceChapter: 13,
    });

    const out = consistencyPreflight(
      [newFact],
      stateWith([oldFact, staleTransition, futureTransition]),
      13,
    );

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      kind: "missing_transition",
      oldFactIds: ["tf-old"],
      newFactIds: ["tf-new"],
    });
  });

  it("warns when the only in-window transition fact is deprecated or superseded", () => {
    const oldFact = fact({ id: "tf-old", object: "黑钥匙", validFrom: 10, sourceChapter: 10 });
    const deprecatedTransition = fact({
      id: "tf-transition-deprecated",
      predicate: "夺走",
      object: "黑钥匙",
      validFrom: 12,
      sourceChapter: 12,
      status: "deprecated",
    });
    const supersededTransition = fact({
      id: "tf-transition-superseded",
      predicate: "交出",
      object: "黑钥匙",
      validFrom: 12,
      sourceChapter: 12,
      status: "superseded",
    });
    const newFact = fact({
      id: "tf-new",
      object: "铁匣",
      validFrom: 13,
      sourceChapter: 13,
    });

    const out = consistencyPreflight(
      [newFact],
      stateWith([oldFact, deprecatedTransition, supersededTransition]),
      13,
    );

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
  });

  it("warns missing_transition when a possession change lacks a bridge", () => {
    const oldFact = fact({ id: "tf-old", object: "黑钥匙", validFrom: 10, sourceChapter: 10 });
    const newFact = fact({
      id: "tf-new",
      object: "铁匣",
      validFrom: 13,
      sourceChapter: 13,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 13);

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      kind: "missing_transition",
      predicateFamily: "possession",
      oldObject: "黑钥匙",
      newObject: "铁匣",
    });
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
