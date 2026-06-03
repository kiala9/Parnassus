import { describe, it, expect } from "vitest";
import { parseRoles, protagonistName, extractSection, selectRelevantRoles } from "./bible.js";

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

  it("normalizes CRLF input so role content contains no carriage returns", () => {
    const roles = parseRoles([
      "---ROLE---",
      "tier: major",
      "name: 叶一",
      "---CONTENT---",
      "## 当前现状",
      "铜牌第7天",
    ].join("\r\n"));

    expect(roles).toHaveLength(1);
    expect(roles[0]!.content).not.toContain("\r");
    expect(roles[0]!.content).toContain("铜牌第7天");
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

describe("selectRelevantRoles", () => {
  const MANY_ROLES = [
    "---ROLE---", "tier: major", "name: 叶一", "---CONTENT---", "叶一完整人设",
    "---ROLE---", "tier: secondary", "name: 阿青", "---CONTENT---", "阿青完整人设",
    "---ROLE---", "tier: secondary", "name: 赵伯", "---CONTENT---", "赵伯完整人设",
    "---ROLE---", "tier: secondary", "name: 钱婆", "---CONTENT---", "钱婆完整人设",
    "---ROLE---", "tier: secondary", "name: 孙铁", "---CONTENT---", "孙铁完整人设",
    "---ROLE---", "tier: secondary", "name: 周二", "---CONTENT---", "周二完整人设",
    "---ROLE---", "tier: secondary", "name: 吴掌柜", "---CONTENT---", "吴掌柜完整人设",
    "---ROLE---", "tier: secondary", "name: 郑叔", "---CONTENT---", "郑叔完整人设",
  ].join("\n");

  it("puts the protagonist first, then mentioned roles by earliest mention, deduped and capped", () => {
    const roles = parseRoles(MANY_ROLES);
    const selected = selectRelevantRoles(
      roles,
      "叶一",
      "阿青先开口，赵伯随后提起钱婆。孙铁和周二也在场，吴掌柜最后才到。阿青又看向叶一。",
      6,
    );

    expect(selected.map((role) => role.name)).toEqual(["叶一", "阿青", "赵伯", "钱婆", "孙铁", "周二"]);
  });

  it("falls back to the first major role when the protagonist name is unavailable", () => {
    const roles = parseRoles(MANY_ROLES);
    const selected = selectRelevantRoles(roles, undefined, "赵伯在旧矿路等着。", 3);

    expect(selected.map((role) => role.name)).toEqual(["叶一", "赵伯"]);
  });

  it("skips one-character names and returns [] for empty role input", () => {
    const roles = parseRoles([
      "---ROLE---", "tier: major", "name: 叶一", "---CONTENT---", "叶一完整人设",
      "---ROLE---", "tier: secondary", "name: 王", "---CONTENT---", "单字名不应被计划正文匹配",
      "---ROLE---", "tier: secondary", "name: 赵伯", "---CONTENT---", "赵伯完整人设",
    ].join("\n"));

    expect(selectRelevantRoles(roles, "叶一", "王和赵伯都出现。", 6).map((role) => role.name))
      .toEqual(["叶一", "赵伯"]);
    expect(selectRelevantRoles([], "叶一", "赵伯", 6)).toEqual([]);
  });
});
