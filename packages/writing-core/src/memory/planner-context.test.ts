import { describe, it, expect } from "vitest";
import {
  emptyRuntimeState,
  type ChapterSummary,
  type Hook,
  type RuntimeState,
} from "@muses/writing-contracts";
import { readModelFromState } from "../../test-support/read-model-from-state.js";
import { buildPlannerContext } from "./planner-context.js";

const LEGACY_ROLES = [
  "---ROLE---", "tier: major", "name: 叶一", "---CONTENT---",
  "## 核心标签", "坚毅 · 寡言", "## 当前现状", "十五岁，砍柴，铜牌第7天", "",
].join("\n");

const LEGACY_BOOK_RULES = [
  "protagonist:",
  "  name: 叶一",
  "plannerRule: LEGACY_BOOK_RULE_PROSE_MUST_NOT_LEAK",
].join("\n");

function summary(chapter: number): ChapterSummary {
  return {
    chapter,
    title: `第${chapter}章`,
    characters: [],
    events: `第${chapter}章事件`,
    kind: "chapter",
  };
}

function hook(over: Partial<Hook>): Hook {
  return {
    id: "H1",
    description: "黑伞人身份",
    status: "progressing",
    type: "mystery",
    startChapter: 1,
    lastAdvancedChapter: 4,
    expectedPayoff: "揭示",
    payoffTiming: "mid-arc",
    promoted: false,
    coreHook: false,
    dependsOn: [],
    ...over,
  };
}

function stateWith(over: Partial<RuntimeState> = {}): RuntimeState {
  return { ...emptyRuntimeState(), ...over };
}

describe("buildPlannerContext", () => {
  it("fills planner slots from volume map, read-model state, summaries, and hooks", () => {
    const state = stateWith({
      bookBible: {
        storyFrame: "",
        volumeMap: "第一卷：柴山铜牌与旧矿路",
        roles: LEGACY_ROLES,
        bookRules: LEGACY_BOOK_RULES,
        rawPendingHooks: "",
      },
      characters: [{
        id: "c_proto",
        name: "叶一",
        role: "protagonist",
        tags: [],
        aliases: [],
        currentState: "刚拿到铜牌，谨慎防备",
        currentLocation: "柴山",
        knownInfo: [],
        unknownInfo: [],
      }],
      summaries: [summary(1), summary(2), summary(3), summary(4)],
      hooks: [
        hook({ id: "H-active", description: "旧矿路有人盯梢", status: "progressing", lastAdvancedChapter: 7 }),
        hook({ id: "H-stale", description: "铜牌背面的裂纹", status: "pressured", lastAdvancedChapter: 1 }),
        hook({ id: "H-done", description: "已解决的村口误会", status: "resolved", lastAdvancedChapter: 7 }),
      ],
    });

    const slots = buildPlannerContext(state, 8, undefined, readModelFromState(state));

    expect(slots.arcFocus).toBe(state.bookBible.volumeMap);
    expect(slots.protagonistState).toContain("刚拿到铜牌");
    expect(slots.protagonistState).toContain("位置：柴山");
    expect(slots.protagonistState).not.toContain("铜牌第7天");
    expect(slots.protagonistState).not.toContain("LEGACY_BOOK_RULE_PROSE_MUST_NOT_LEAK");
    expect(slots.recentSummaries).toContain("第4章：第4章事件");
    expect(slots.recentSummaries).toContain("第3章：第3章事件");
    expect(slots.recentSummaries).toContain("第2章：第2章事件");
    expect(slots.recentSummaries).not.toContain("第1章：第1章事件");
    expect(slots.relevantThreads).toContain("H-active（progressing）：旧矿路有人盯梢");
    expect(slots.relevantThreads).toContain("H-stale（pressured）：铜牌背面的裂纹");
    expect(slots.relevantThreads).not.toContain("H-done");
    expect(slots.recyclableHooks).toContain("H-stale：铜牌背面的裂纹");
    expect(slots.recyclableHooks).not.toContain("H-active");
  });

  it("omits empty slots for empty Bible and state", () => {
    const state = emptyRuntimeState();
    expect(buildPlannerContext(state, 1, undefined, readModelFromState(state))).toEqual({});
  });

  it("does not fall back to legacy role or bookRules prose without Codex roles", () => {
    const roleWithoutCurrentState = [
      "---ROLE---", "tier: major", "name: 叶一", "---CONTENT---",
      "## 核心标签", "沉默，记仇", "## 人物小传", "他守着柴山旧屋，不肯离开。",
    ].join("\n");
    const state = stateWith({
      bookBible: {
        storyFrame: "",
        volumeMap: "",
        roles: roleWithoutCurrentState,
        bookRules: LEGACY_BOOK_RULES,
        rawPendingHooks: "",
      },
    });

    const slots = buildPlannerContext(state, 1, undefined, readModelFromState(state));

    expect(slots.protagonistState).toBeUndefined();
    expect(JSON.stringify(slots)).not.toContain("## 核心标签");
    expect(JSON.stringify(slots)).not.toContain("他守着柴山旧屋");
    expect(JSON.stringify(slots)).not.toContain("LEGACY_BOOK_RULE_PROSE_MUST_NOT_LEAK");
  });
});
