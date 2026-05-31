import { describe, it, expect } from "vitest";
import { computeAnchor } from "./anchor-matcher.js";

const prose = [
  "第一行没问题。", // line 1
  "第二行也还好。", // line 2
  "第三行平淡。", // line 3
  "他笑着说：“走吧。”", // line 4
  "第五行收尾。", // line 5
].join("\n");

describe("computeAnchor", () => {
  it("exact substring → exact, correct 1-based line", () => {
    const a = computeAnchor("他笑着说：“走吧。”", prose);
    expect(a.matchQuality).toBe("exact");
    expect(a.line).toBe(4);
    expect(a.charStart).toBeGreaterThanOrEqual(0);
  });

  it("whitespace-insensitive paraphrase → fuzzy", () => {
    const a = computeAnchor("他笑着说： “走吧。”", prose); // extra space
    expect(a.matchQuality).toBe("fuzzy");
    expect(a.line).toBe(4);
  });

  it("duplicate evidence → first occurrence", () => {
    const dup = "重复句。\n重复句。";
    const a = computeAnchor("重复句。", dup);
    expect(a.line).toBe(1);
  });

  it("no match → none, no line", () => {
    const a = computeAnchor("完全不存在的句子", prose);
    expect(a.matchQuality).toBe("none");
    expect(a.line).toBeUndefined();
  });

  it("empty/undefined evidence → none", () => {
    expect(computeAnchor(undefined, prose).matchQuality).toBe("none");
    expect(computeAnchor("", prose).matchQuality).toBe("none");
  });
});
