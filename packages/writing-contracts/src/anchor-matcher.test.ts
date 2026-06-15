import { describe, expect, it } from "vitest";
import { computeAnchor, computeStructuredSectionAnchor } from "./anchor-matcher.js";

describe("computeStructuredSectionAnchor", () => {
  it("prefers a roles CONTENT occurrence over the same text in role metadata", () => {
    const evidence = "低信任，观察癖，证据洁癖，冷幽默，抗压型善意";
    const roles = [
      "---ROLE---",
      "name: 米可",
      `traits: ${evidence}`,
      "---CONTENT---",
      `核心标签：${evidence}。`,
    ].join("\n");
    const metaStart = roles.indexOf(evidence);

    const anchor = computeStructuredSectionAnchor(evidence, roles, "roles", {
      matchQuality: "exact",
      charStart: metaStart,
      charEnd: metaStart + evidence.length,
    });

    expect(anchor.matchQuality).toBe("exact");
    expect(anchor.charStart).toBeGreaterThan(roles.indexOf("---CONTENT---"));
    expect(anchor.charStart).not.toBe(metaStart);
    expect(roles.slice(anchor.charStart, anchor.charEnd)).toBe(evidence);
  });

  it("prefers a bookRules markdown body occurrence over the same text in key-value metadata", () => {
    const evidence = "星门只能在午夜开启";
    const bookRules = [
      `constraint: ${evidence}`,
      "tone: mystery",
      "",
      `- ${evidence}，否则会吞噬入门者。`,
    ].join("\n");
    const metaStart = bookRules.indexOf(evidence);

    const anchor = computeStructuredSectionAnchor(evidence, bookRules, "bookRules", {
      matchQuality: "exact",
      charStart: metaStart,
      charEnd: metaStart + evidence.length,
    });

    expect(anchor.matchQuality).toBe("exact");
    expect(anchor.charStart).toBeGreaterThan(bookRules.indexOf("- "));
    expect(anchor.charStart).not.toBe(metaStart);
    expect(bookRules.slice(anchor.charStart, anchor.charEnd)).toBe(evidence);
  });

  it("keeps computeAnchor first-match behavior for unstructured sections", () => {
    const prose = "重复句。中段。重复句。";

    expect(computeStructuredSectionAnchor("重复句。", prose, "storyFrame")).toEqual(
      computeAnchor("重复句。", prose),
    );
  });
});
