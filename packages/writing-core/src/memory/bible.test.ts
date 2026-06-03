import { describe, it, expect } from "vitest";
import { parseRoles, protagonistName, extractSection } from "./bible.js";

const ROLES = [
  "---ROLE---", "tier: major", "name: 叶一", "---CONTENT---",
  "## 核心标签", "坚毅 · 寡言", "## 当前现状", "十五岁，砍柴，铜牌第7天", "",
  "---ROLE---", "tier: secondary", "name: 赵伯", "---CONTENT---",
  "## 人物小传", "村长", "",
].join("\n");

describe("parseRoles", () => {
  it("splits roles by ---ROLE--- with tier/name/content", () => {
    const roles = parseRoles(ROLES);
    expect(roles.map((r) => r.name)).toEqual(["叶一", "赵伯"]);
    expect(roles[0]!.tier).toBe("major");
    expect(roles[0]!.content).toContain("## 当前现状");
  });

  it("returns [] on empty/garbage", () => {
    expect(parseRoles("")).toEqual([]);
    expect(parseRoles("no delimiters here")).toEqual([]);
  });
});

describe("protagonistName", () => {
  it("reads name under protagonist: in bookRules YAML", () => {
    const rules = "---\nversion: \"1.0\"\nprotagonist:\n  name: 叶一\n  personalityLock: [坚毅]\n---";
    expect(protagonistName(rules)).toBe("叶一");
  });

  it("returns undefined when absent", () => {
    expect(protagonistName("genreLock:\n  primary: 玄幻")).toBeUndefined();
  });
});

describe("extractSection", () => {
  it("pulls a ## sub-section body", () => {
    const role = parseRoles(ROLES)[0]!;
    expect(extractSection(role.content, "当前现状")).toContain("铜牌第7天");
  });

  it("returns undefined when the heading is absent", () => {
    expect(extractSection("## 核心标签\nx", "当前现状")).toBeUndefined();
  });
});
