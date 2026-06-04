import { describe, it, expect } from "vitest";
import { emptyRuntimeState, type RuntimeState } from "@muses/writing-contracts";
import { buildPlannerInput, parseChapterRange } from "../index.js";

function fixtureStateWithBible(): RuntimeState {
  return {
    ...emptyRuntimeState(),
    bookBible: {
      storyFrame: "",
      volumeMap: "第一卷：柴山铜牌与旧矿路",
      roles: "",
      bookRules: "",
      rawPendingHooks: "",
    },
  };
}

describe("parseChapterRange", () => {
  it("parses spans, singles, invalid input, and the range cap", () => {
    expect(parseChapterRange("2-6")).toEqual([2, 3, 4, 5, 6]);
    expect(parseChapterRange("2–6")).toEqual([2, 3, 4, 5, 6]);
    expect(parseChapterRange("4")).toEqual([4]);
    expect(parseChapterRange("abc")).toEqual([]);
    expect(parseChapterRange("1-999")).toEqual([]);
  });
});

describe("buildPlannerInput", () => {
  it("merges context slots and maps brief to userContext", () => {
    const state = fixtureStateWithBible();
    const input = buildPlannerInput(state, 2, { brief: "do X" });

    expect(input.chapterNumber).toBe(2);
    expect(input.userContext).toBe("do X");
    expect(input.arcFocus).toBeDefined();
  });
});
