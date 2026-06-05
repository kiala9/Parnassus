import { describe, expect, it } from "vitest";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import { consistencyPreflight } from "./consistency-preflight.js";
import { classifyPredicateFamily, transitionFamilyOf } from "./predicate-family.js";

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
    const oldFact = fact({
      id: "tf-old",
      predicate: "位于",
      object: "客栈",
      sourceChapter: 1,
    });
    const newFact = fact({
      id: "tf-new",
      predicate: "位于",
      object: "矿洞",
      validFrom: 3,
      sourceChapter: 3,
      evidenceQuote: "林烬独自站在矿洞深处。",
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 3);

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      kind: "missing_transition",
      severity: "warn",
      subject: "林烬",
      predicateFamily: "location",
      oldFactIds: ["tf-old"],
      newFactIds: ["tf-new"],
      chapters: [1, 3],
      oldObject: "客栈",
      newObject: "矿洞",
      evidence: { new: "林烬独自站在矿洞深处。" },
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

  it("does not warn when a movement transition bridges a location change", () => {
    const oldFact = fact({
      id: "tf-old",
      predicate: "位于",
      object: "客栈",
      validFrom: 10,
      sourceChapter: 10,
    });
    const transitionFact = fact({
      id: "tf-transition",
      predicate: "离开",
      object: "客栈",
      validFrom: 12,
      sourceChapter: 12,
    });
    const newFact = fact({
      id: "tf-new",
      predicate: "位于",
      object: "矿洞",
      validFrom: 13,
      sourceChapter: 13,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact, transitionFact]), 13);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });

  it("warns when same-subject transition facts are outside the old-to-new window", () => {
    const oldFact = fact({
      id: "tf-old",
      predicate: "位于",
      object: "客栈",
      validFrom: 10,
      sourceChapter: 10,
    });
    const staleTransition = fact({
      id: "tf-transition-stale",
      predicate: "离开",
      object: "客栈",
      validFrom: 9,
      sourceChapter: 9,
    });
    const futureTransition = fact({
      id: "tf-transition-future",
      predicate: "离开",
      object: "客栈",
      validFrom: 14,
      sourceChapter: 14,
    });
    const newFact = fact({
      id: "tf-new",
      predicate: "位于",
      object: "矿洞",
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
    const oldFact = fact({
      id: "tf-old",
      predicate: "位于",
      object: "客栈",
      validFrom: 10,
      sourceChapter: 10,
    });
    const deprecatedTransition = fact({
      id: "tf-transition-deprecated",
      predicate: "离开",
      object: "客栈",
      validFrom: 12,
      sourceChapter: 12,
      status: "deprecated",
    });
    const supersededTransition = fact({
      id: "tf-transition-superseded",
      predicate: "离开",
      object: "客栈",
      validFrom: 12,
      sourceChapter: 12,
      status: "superseded",
    });
    const newFact = fact({
      id: "tf-new",
      predicate: "位于",
      object: "矿洞",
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

  it("does not warn when possession changes without a bridge because possession is additive", () => {
    const oldFact = fact({ id: "tf-old", object: "铜钥匙", validFrom: 10, sourceChapter: 10 });
    const newFact = fact({
      id: "tf-new",
      object: "虎符",
      validFrom: 13,
      sourceChapter: 13,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 13);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });

  it("compares only the latest live same-family fact for exclusive families", () => {
    const oldFacts = [
      fact({ id: "tf-loc-5", predicate: "位于", object: "山门", validFrom: 5, sourceChapter: 5 }),
      fact({ id: "tf-loc-6", predicate: "位于", object: "客栈", validFrom: 6, sourceChapter: 6 }),
      fact({ id: "tf-loc-7", predicate: "位于", object: "渡口", validFrom: 7, sourceChapter: 7 }),
    ];
    const newFact = fact({
      id: "tf-new",
      predicate: "位于",
      object: "矿洞",
      validFrom: 9,
      sourceChapter: 9,
    });

    const out = consistencyPreflight([newFact], stateWith(oldFacts), 9);

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      oldFactIds: ["tf-loc-7"],
      newFactIds: ["tf-new"],
      chapters: [7, 9],
      oldObject: "渡口",
      newObject: "矿洞",
    });
  });

  it("does not let a cross-family relationship transition bridge a location change", () => {
    const oldFact = fact({
      id: "tf-old",
      predicate: "位于",
      object: "客栈",
      validFrom: 5,
      sourceChapter: 5,
    });
    const relationshipTransition = fact({
      id: "tf-transition",
      predicate: "背叛",
      object: "沈",
      validFrom: 6,
      sourceChapter: 6,
    });
    const newFact = fact({
      id: "tf-new",
      predicate: "位于",
      object: "矿洞",
      validFrom: 7,
      sourceChapter: 7,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact, relationshipTransition]), 7);

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      predicateFamily: "location",
      oldFactIds: ["tf-old"],
      newFactIds: ["tf-new"],
    });
  });

  it("compares alive_state by predicate-derived state instead of object", () => {
    const oldFact = fact({
      id: "tf-old",
      predicate: "活着",
      object: "状态",
      validFrom: 4,
      sourceChapter: 4,
    });
    const newFact = fact({
      id: "tf-new",
      predicate: "死亡",
      object: "状态",
      validFrom: 8,
      sourceChapter: 8,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 8);

    expect(out.conflictingNewFactIds.has("tf-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      predicateFamily: "alive_state",
      oldFactIds: ["tf-old"],
      newFactIds: ["tf-new"],
      oldObject: "状态",
      newObject: "状态",
    });
  });

  it("keeps relationship stance changes scoped to the same target", () => {
    const oldTowardShen = fact({
      id: "tf-old-shen",
      predicate: "忠于",
      object: "沈",
      validFrom: 5,
      sourceChapter: 5,
    });
    const oldTowardZhou = fact({
      id: "tf-old-zhou",
      predicate: "忠于",
      object: "周",
      validFrom: 6,
      sourceChapter: 6,
    });
    const zhouTransition = fact({
      id: "tf-transition-zhou",
      predicate: "背叛",
      object: "周",
      validFrom: 7,
      sourceChapter: 7,
    });
    const newTowardShen = fact({
      id: "tf-new-shen",
      predicate: "敌视",
      object: "沈",
      validFrom: 8,
      sourceChapter: 8,
    });

    const out = consistencyPreflight(
      [newTowardShen],
      stateWith([oldTowardShen, oldTowardZhou, zhouTransition]),
      8,
    );

    expect(out.conflictingNewFactIds.has("tf-new-shen")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      predicateFamily: "relationship_stance",
      oldFactIds: ["tf-old-shen"],
      newFactIds: ["tf-new-shen"],
      oldObject: "沈",
      newObject: "沈",
    });
  });

  it("emits only one latest-location warning for the ch21 stale-location plus additive-possession repro", () => {
    const oldFacts = [
      fact({ id: "tf-loc-20-a", predicate: "位于", object: "客栈", validFrom: 20, sourceChapter: 20 }),
      fact({ id: "tf-loc-20-b", predicate: "位于", object: "渡口", validFrom: 20, sourceChapter: 20 }),
      fact({ id: "tf-loc-20-c", predicate: "位于", object: "山门", validFrom: 20, sourceChapter: 20 }),
      fact({ id: "tf-loc-20-d", predicate: "位于", object: "地牢", validFrom: 20, sourceChapter: 20 }),
      fact({ id: "tf-pos-20-a", object: "铜钥匙", validFrom: 20, sourceChapter: 20 }),
      fact({ id: "tf-pos-20-b", object: "木剑", validFrom: 20, sourceChapter: 20 }),
      fact({ id: "tf-pos-20-c", object: "旧地图", validFrom: 20, sourceChapter: 20 }),
    ];
    const newLocation = fact({
      id: "tf-loc-21",
      predicate: "位于",
      object: "矿洞",
      validFrom: 21,
      sourceChapter: 21,
    });
    const newPossession = fact({
      id: "tf-pos-21",
      object: "虎符",
      validFrom: 21,
      sourceChapter: 21,
    });

    const out = consistencyPreflight([newLocation, newPossession], stateWith(oldFacts), 21);

    expect(out.conflictingNewFactIds.has("tf-loc-21")).toBe(true);
    expect(out.conflictingNewFactIds.has("tf-pos-21")).toBe(false);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      predicateFamily: "location",
      oldFactIds: ["tf-loc-20-d"],
      newFactIds: ["tf-loc-21"],
      oldObject: "地牢",
      newObject: "矿洞",
    });
  });

  it("does not warn when the old object is the same", () => {
    const oldFact = fact({ id: "tf-old", predicate: "位于", object: "客栈" });
    const newFact = fact({
      id: "tf-new",
      predicate: "位于",
      object: "客栈",
      validFrom: 3,
      sourceChapter: 3,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 3);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });

  it("does not warn when the old fact is expired before the chapter", () => {
    const oldFact = fact({ id: "tf-old", predicate: "位于", object: "客栈", validUntil: 2 });
    const newFact = fact({
      id: "tf-new",
      predicate: "位于",
      object: "矿洞",
      validFrom: 3,
      sourceChapter: 3,
    });

    const out = consistencyPreflight([newFact], stateWith([oldFact]), 3);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });

  it("does not mutate state or write usage sidecar fields", () => {
    const oldFact = fact({ id: "tf-old", predicate: "位于", object: "客栈" });
    const state = stateWith([oldFact]);
    const before = JSON.stringify(state);

    consistencyPreflight(
      [fact({ id: "tf-new", predicate: "位于", object: "矿洞", sourceChapter: 3 })],
      state,
      3,
    );

    expect(JSON.stringify(state)).toBe(before);
    expect(state.factUsageStats).toEqual({});
  });

  it("ignores a same-chapter stale fact (re-run leftover) when finding the prior state", () => {
    // Repro for the "conflict only fires once" bug: an earlier CH-21 run (finished
    // -> committed snapshot, OR in-memory) left 林秋·位于·废柴窑 in the ledger at
    // sourceChapter 21. On a CH-21 re-run, the freshly-extracted 废柴窑 must be
    // compared against the PRIOR chapter's location (七号门外 @ ch20), not the
    // same-chapter leftover — else old==new masks the missing_transition.
    const ch20 = fact({ id: "tf-loc-20", predicate: "位于", object: "七号门外", validFrom: 20, sourceChapter: 20 });
    const ch21Stale = fact({ id: "tf-loc-21-stale", predicate: "位于", object: "废柴窑", validFrom: 21, sourceChapter: 21 });
    const newFact = fact({ id: "tf-loc-21-new", predicate: "位于", object: "废柴窑", validFrom: 21, sourceChapter: 21 });

    const out = consistencyPreflight([newFact], stateWith([ch20, ch21Stale]), 21);

    expect(out.conflictingNewFactIds.has("tf-loc-21-new")).toBe(true);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({
      kind: "missing_transition",
      predicateFamily: "location",
      oldFactIds: ["tf-loc-20"],
      newFactIds: ["tf-loc-21-new"],
      oldObject: "七号门外",
      newObject: "废柴窑",
    });
  });

  it("credits a same-chapter transition from the current batch as a bridge (defect A)", () => {
    // The move is narrated AND extracted THIS chapter, so the transition fact shares
    // the new state fact's sourceChapter and lives in newFacts (not yet in the ledger).
    // It must still bridge. Uses an already-recognized transition verb (赶往) to isolate
    // defect A (batch invisibility) from the vocabulary gap (defect B).
    const ch10 = fact({ id: "tf-loc-10", predicate: "位于", object: "客栈", validFrom: 10, sourceChapter: 10 });
    const newState = fact({ id: "tf-loc-13", predicate: "位于", object: "矿洞", validFrom: 13, sourceChapter: 13 });
    const sameChapterMove = fact({ id: "tf-move-13", predicate: "赶往", object: "矿洞", validFrom: 13, sourceChapter: 13 });

    const out = consistencyPreflight([newState, sameChapterMove], stateWith([ch10]), 13);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });

  it("recognizes entry/arrival verbs as location transitions, not state (defect B)", () => {
    for (const verb of ["跨进", "跨入", "走进", "迈入", "步入", "踏入", "闯入", "进去", "进入", "来到", "前往", "抵达"]) {
      expect(transitionFamilyOf(verb)).toBe("location");
      // an entry verb must never also become a competing 位于-style location STATE
      expect(classifyPredicateFamily(verb)).toBeUndefined();
    }
  });

  it("does not warn for an on-page move narrated this chapter (CH-21 内院 repro: A+B together)", () => {
    // The user's exact false positive: 林秋 at 七号门外 (ch20), text "林秋跟着跨进去" moves
    // into 内院 (ch21). The move is on-page; its bridge (跨进) is a same-chapter transition
    // in the batch. Needs A (credit the batch) AND B (跨进 recognized as a location move).
    const ch20 = fact({ id: "tf-loc-20", predicate: "位于", object: "七号门外", validFrom: 20, sourceChapter: 20 });
    const newState = fact({ id: "tf-loc-21", predicate: "位于", object: "内院", validFrom: 21, sourceChapter: 21 });
    const move = fact({ id: "tf-move-21", predicate: "跨进", object: "内院", validFrom: 21, sourceChapter: 21 });

    const out = consistencyPreflight([newState, move], stateWith([ch20]), 21);

    expect(out.warnings).toEqual([]);
    expect(out.conflictingNewFactIds.size).toBe(0);
  });
});
