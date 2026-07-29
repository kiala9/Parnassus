import { describe, expect, it } from "vitest";
import {
  SECTION_BY_TOOL_NAME,
  TOOL_NAME_BY_SECTION,
  architectTools,
  foundationAssemblyToValidationResult,
  validateFoundationAssembly,
} from "./foundation-assembly.js";
import {
  canonicalHooks,
  canonicalStoryFrame,
  canonicalVolumeMap,
  major,
} from "./test-fixtures.js";

const complete = {
  story_frame: canonicalStoryFrame(),
  volume_map: canonicalVolumeMap(),
  codex_entries: [
    major("codex:character:shen", "沈砚", "protagonist"),
    major("codex:character:wang", "王长老", "antagonist"),
    major("codex:character:li", "李捕头", "ally"),
  ],
  pending_hooks: canonicalHooks(),
  opening_contract: {
    schemaVersion: 1 as const,
    startChapter: 1 as const,
    endChapter: 3,
    promises: [
      {
        id: "OP-TITLE",
        kind: "title-explanation" as const,
        claim: "书名所指的旧案会在开篇成为行动原因",
        architectureRefs: ["story_frame.cards.conflict_stakes.coreConflict"],
        proofCriteria: ["主角因旧案采取行动"],
        dueByChapter: 1,
        targetStatus: "introduced" as const,
      },
      {
        id: "OP-CRISIS",
        kind: "crisis" as const,
        claim: "追查旧案会危及同门",
        architectureRefs: ["story_frame.cards.conflict_stakes.stakes"],
        proofCriteria: ["威胁落到具体人物"],
        dueByChapter: 2,
        targetStatus: "demonstrated" as const,
      },
      {
        id: "OP-CHEAT",
        kind: "cheat-mechanism" as const,
        claim: "破局能力有清楚的作用和代价",
        architectureRefs: ["codex_entries.codex:character:shen"],
        proofCriteria: ["能力生效", "限制同时出现"],
        dueByChapter: 2,
        targetStatus: "demonstrated" as const,
      },
      {
        id: "OP-HOOK",
        kind: "serial-hook" as const,
        claim: "真凶身份构成持续追读问题",
        architectureRefs: ["pending_hooks.H001"],
        proofCriteria: ["给出线索但不揭晓答案"],
        dueByChapter: 3,
        targetStatus: "established" as const,
      },
    ],
  },
};

describe("validateFoundationAssembly", () => {
  it("四段与开篇契约齐全且引用完整 → ok", () => {
    expect(validateFoundationAssembly(complete).ok).toBe(true);
  });

  it("缺段时点名缺哪段，并告诉模型调哪个 tool", () => {
    const { codex_entries: _dropped, ...missing } = complete;
    const outcome = validateFoundationAssembly(missing);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("codex_entries");
    expect(outcome.errors[0]!.fix).toContain("submit_codex_entries");
  });

  it("protagonistEntryId 在 codex 里不存在 → 点名到该字段", () => {
    const outcome = validateFoundationAssembly({
      ...complete,
      codex_entries: [
        major("codex:character:wang", "王长老", "antagonist"),
        major("codex:character:li", "李捕头", "ally"),
      ],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(
      outcome.errors.some((error) => error.path === "story_frame.protagonistEntryId"),
    ).toBe(true);
  });

  it("opponentEntryIds 里有悬空 id → 点名到具体下标", () => {
    const outcome = validateFoundationAssembly({
      ...complete,
      codex_entries: [
        major("codex:character:shen", "沈砚", "protagonist"),
        major("codex:character:wang", "王长老", "antagonist"),
      ],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(
      outcome.errors.some((error) => error.path === "story_frame.opponentEntryIds[1]"),
    ).toBe(true);
  });
});

describe("section ↔ tool name 映射", () => {
  it("双向一致", () => {
    for (const [section, toolName] of Object.entries(TOOL_NAME_BY_SECTION)) {
      expect(SECTION_BY_TOOL_NAME[toolName]).toBe(section);
    }
  });

  it("tool 名与实际注册的 tool 对得上", () => {
    const registered = new Set(architectTools.map((tool) => tool.name));
    for (const toolName of Object.values(TOOL_NAME_BY_SECTION)) {
      expect(registered.has(toolName)).toBe(true);
    }
  });
});

describe("foundationAssemblyToValidationResult", () => {
  it("缺段时返回 nudge，并告诉模型调用缺段 tool", () => {
    const { codex_entries: _dropped, ...missing } = complete;
    const result = foundationAssemblyToValidationResult(missing);
    expect(result.status).toBe("nudge");
    if (result.status !== "nudge") return;
    expect(result.message).toContain("submit_codex_entries");
  });

  it("四段与开篇契约齐全且引用完整时返回 pass", () => {
    expect(foundationAssemblyToValidationResult(complete)).toEqual({ status: "pass" });
  });

  it("story_frame 损坏时返回 nudge，不抛出 parser 异常", () => {
    const result = foundationAssemblyToValidationResult({
      ...complete,
      story_frame: "invalid",
    });
    expect(result.status).toBe("nudge");
    if (result.status !== "nudge") return;
    expect(result.message).toContain("story_frame");
    expect(result.message).toContain("submit_story_frame");
  });

  it("volume_map 损坏时返回 nudge，不抛出 parser 异常", () => {
    const result = foundationAssemblyToValidationResult({
      ...complete,
      volume_map: "invalid",
    });
    expect(result.status).toBe("nudge");
    if (result.status !== "nudge") return;
    expect(result.message).toContain("volume_map");
    expect(result.message).toContain("submit_volume_map");
  });

  it("pending_hooks 损坏时返回 nudge，不抛出 parser 异常", () => {
    const result = foundationAssemblyToValidationResult({
      ...complete,
      pending_hooks: "invalid",
    });
    expect(result.status).toBe("nudge");
    if (result.status !== "nudge") return;
    expect(result.message).toContain("pending_hooks");
    expect(result.message).toContain("submit_pending_hooks");
  });

  it("codex_entries 损坏时返回 nudge，不在交叉引用读取时抛异常", () => {
    const result = foundationAssemblyToValidationResult({
      ...complete,
      codex_entries: [null],
    });
    expect(result.status).toBe("nudge");
    if (result.status !== "nudge") return;
    expect(result.message).toContain("codex_entries");
    expect(result.message).toContain("submit_codex_entries");
  });
});
