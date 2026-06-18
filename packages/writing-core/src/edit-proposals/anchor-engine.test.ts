import { describe, expect, it } from "vitest";
import type { EditSegment } from "@muses/writing-contracts";

import {
  composeAnchoredSegments,
  locateAnchoredSegment,
} from "./anchor-engine.js";

function segment(
  id: string,
  before: string,
  oldText: string,
  after: string,
  newText: string,
): EditSegment {
  return {
    id,
    anchor: { before, oldText, after },
    newText,
    status: "pending",
  };
}

describe("locateAnchoredSegment", () => {
  it("locates a unique before/oldText/after anchor", () => {
    const result = locateAnchoredSegment("alpha before old after omega", {
      before: "before ",
      oldText: "old",
      after: " after",
    });

    expect(result).toEqual({
      ok: true,
      range: { start: 13, end: 16 },
    });
  });

  it("uses before and after to disambiguate repeated oldText", () => {
    const result = locateAnchoredSegment("x old y target old z old z", {
      before: "target ",
      oldText: "old",
      after: " z",
    });

    expect(result).toEqual({
      ok: true,
      range: { start: 15, end: 18 },
    });
  });

  it("reports ambiguous anchors when multiple ranges still match", () => {
    const result = locateAnchoredSegment("before old after / before old after", {
      before: "before ",
      oldText: "old",
      after: " after",
    });

    expect(result).toEqual({
      ok: false,
      reason: "ambiguous-anchor",
    });
  });

  it("supports zero-width insertion only at a unique before/after boundary", () => {
    expect(locateAnchoredSegment("a[]b", {
      before: "a[",
      oldText: "",
      after: "]b",
    })).toEqual({
      ok: true,
      range: { start: 2, end: 2 },
    });

    expect(locateAnchoredSegment("ab ab", {
      before: "a",
      oldText: "",
      after: "b",
    })).toEqual({
      ok: false,
      reason: "ambiguous-anchor",
    });

    expect(locateAnchoredSegment("ac", {
      before: "a",
      oldText: "",
      after: "b",
    })).toEqual({
      ok: false,
      reason: "missing-anchor",
    });
  });
});

describe("composeAnchoredSegments", () => {
  it("applies active segments by base order and reports rangeAfter with accumulated delta", () => {
    const result = composeAnchoredSegments({
      baseText: "one old-a two old-b three",
      segments: [
        segment("b", "two ", "old-b", " three", "BETA"),
        segment("a", "one ", "old-a", " two", "ALPHA-LONG"),
      ],
      activeIds: ["b", "a"],
      now: () => "2026-06-19T00:00:00.000Z",
    });

    expect(result.finalText).toBe("one ALPHA-LONG two BETA three");
    expect(result.changed).toBe(true);
    expect(result.items.find((item) => item.id === "a")).toMatchObject({
      status: "applied",
      rangeBefore: { start: 4, end: 9 },
      rangeAfter: { start: 4, end: 14 },
    });
    expect(result.items.find((item) => item.id === "b")).toMatchObject({
      status: "applied",
      rangeBefore: { start: 14, end: 19 },
      rangeAfter: { start: 19, end: 23 },
    });
  });

  it("produces the same final text regardless of activeIds order", () => {
    const segments = [
      segment("a", "", "red", " green", "RED"),
      segment("b", "red ", "green", " blue", "GREEN"),
    ];

    const first = composeAnchoredSegments({
      baseText: "red green blue",
      segments,
      activeIds: ["a", "b"],
    });
    const second = composeAnchoredSegments({
      baseText: "red green blue",
      segments,
      activeIds: ["b", "a"],
    });

    expect(first.finalText).toBe("RED GREEN blue");
    expect(second.finalText).toBe(first.finalText);
  });

  it("marks overlapping active ranges as conflict without corrupting the final text", () => {
    const result = composeAnchoredSegments({
      baseText: "abcde",
      segments: [
        segment("wide", "", "bcd", "e", "BCD"),
        segment("narrow", "ab", "cd", "e", "XX"),
      ],
      activeIds: ["wide", "narrow"],
    });

    expect(result.finalText).toBe("aBCDe");
    expect(result.items.find((item) => item.id === "wide")?.status).toBe("applied");
    expect(result.items.find((item) => item.id === "narrow")).toMatchObject({
      status: "conflict",
      reason: "overlapping-range",
    });
  });

  it("applies independent active segments even when another active segment conflicts", () => {
    const result = composeAnchoredSegments({
      baseText: "first old second keep",
      segments: [
        segment("bad", "", "missing", "", "nope"),
        segment("good", "first ", "old", " second", "new"),
      ],
      activeIds: ["bad", "good"],
    });

    expect(result.finalText).toBe("first new second keep");
    expect(result.changed).toBe(true);
    expect(result.items.find((item) => item.id === "bad")).toMatchObject({
      status: "conflict",
      reason: "missing-anchor",
    });
    expect(result.items.find((item) => item.id === "good")?.status).toBe("applied");
  });

  it("reports unchanged when no active segment can be applied", () => {
    const result = composeAnchoredSegments({
      baseText: "base text",
      segments: [segment("bad", "", "missing", "", "new")],
      activeIds: ["bad"],
    });

    expect(result.finalText).toBe("base text");
    expect(result.changed).toBe(false);
  });

  it("recomposes revert by removing one active id from the frozen base", () => {
    const baseText = "a old-a b old-b c";
    const segments = [
      segment("a", "a ", "old-a", " b", "NEW-A"),
      segment("b", "b ", "old-b", " c", "NEW-B"),
    ];

    const both = composeAnchoredSegments({ baseText, segments, activeIds: ["a", "b"] });
    const onlyB = composeAnchoredSegments({ baseText, segments, activeIds: ["b"] });

    expect(both.finalText).toBe("a NEW-A b NEW-B c");
    expect(onlyB.finalText).toBe("a old-a b NEW-B c");
  });
});
