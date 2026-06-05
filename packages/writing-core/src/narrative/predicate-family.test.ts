import { describe, expect, it } from "vitest";
import { classifyPredicateFamily, isTransitionPredicate } from "./predicate-family.js";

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
