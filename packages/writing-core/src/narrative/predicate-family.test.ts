import { describe, expect, it } from "vitest";
import { classifyPredicateFamily, isTransitionPredicate, transitionFamilyOf } from "./predicate-family.js";

describe("classifyPredicateFamily", () => {
  it("classifies v0 exclusive possession predicates by substring", () => {
    expect(classifyPredicateFamily("持有")).toBe("possession");
    expect(classifyPredicateFamily("右手握着")).toBe("possession");
    expect(classifyPredicateFamily("佩戴")).toBe("possession");
  });

  it("classifies v0 exclusive location predicates by substring", () => {
    expect(classifyPredicateFamily("位于")).toBe("location");
    expect(classifyPredicateFamily("身处")).toBe("location");
    expect(classifyPredicateFamily("到达")).toBe("location");
    expect(classifyPredicateFamily("在")).toBeUndefined();
  });

  it("classifies v0 exclusive alive-state predicates by substring", () => {
    expect(classifyPredicateFamily("死亡")).toBe("alive_state");
    expect(classifyPredicateFamily("仍然活着")).toBe("alive_state");
    expect(classifyPredicateFamily("存活")).toBe("alive_state");
    expect(classifyPredicateFamily("死")).toBeUndefined();
  });

  it("returns the first matching family and leaves unknown predicates undefined", () => {
    expect(classifyPredicateFamily("在手中持有")).toBe("possession");
    expect(classifyPredicateFamily("知道")).toBeUndefined();
    expect(classifyPredicateFamily("得知")).toBeUndefined();
  });
});

describe("isTransitionPredicate", () => {
  it("matches transition event predicates by substring", () => {
    expect(isTransitionPredicate("主动背叛")).toBe(true);
    expect(isTransitionPredicate("得知真相")).toBe(true);
    expect(isTransitionPredicate("知道真相")).toBe(true);
    expect(isTransitionPredicate("被夺走")).toBe(true);
    expect(isTransitionPredicate("当众揭露")).toBe(true);
    expect(isTransitionPredicate("重伤倒地")).toBe(true);
  });

  it("keeps transition events separate from exclusive state families", () => {
    expect(classifyPredicateFamily("背叛")).toBeUndefined();
    expect(classifyPredicateFamily("夺走")).toBeUndefined();
    expect(classifyPredicateFamily("知道真相")).toBeUndefined();
    expect(classifyPredicateFamily("得知真相")).toBeUndefined();
    expect(isTransitionPredicate("死")).toBe(true);
    expect(classifyPredicateFamily("死")).toBeUndefined();
    expect(isTransitionPredicate("持有")).toBe(false);
    expect(isTransitionPredicate("位于")).toBe(false);
  });
});

describe("transitionFamilyOf", () => {
  it("tags state-bridging transition predicates by predicate family", () => {
    expect(transitionFamilyOf("离开客栈")).toBe("location");
    expect(transitionFamilyOf("告别山门")).toBe("location");
    expect(transitionFamilyOf("被夺走")).toBe("possession");
    expect(transitionFamilyOf("死")).toBe("alive_state");
    expect(transitionFamilyOf("主动背叛")).toBe("relationship_stance");
    expect(transitionFamilyOf("和解")).toBe("relationship_stance");
  });

  it("keeps abstract transition predicates non-bridging while still classifying them as transitions", () => {
    expect(isTransitionPredicate("得知真相")).toBe(true);
    expect(isTransitionPredicate("重伤倒地")).toBe(true);
    expect(isTransitionPredicate("觉醒血脉")).toBe(true);
    expect(transitionFamilyOf("得知真相")).toBeUndefined();
    expect(transitionFamilyOf("重伤倒地")).toBeUndefined();
    expect(transitionFamilyOf("觉醒血脉")).toBeUndefined();
  });

  it("keeps transition events separate from state family classification", () => {
    expect(classifyPredicateFamily("离开客栈")).toBeUndefined();
    expect(classifyPredicateFamily("夺取虎符")).toBeUndefined();
    expect(classifyPredicateFamily("背叛沈")).toBeUndefined();
  });
});
