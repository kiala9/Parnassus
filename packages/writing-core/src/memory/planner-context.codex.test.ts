import { describe, it, expect } from "vitest";
import type { CodexEntry, RuntimeState } from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { buildPlannerContext } from "./planner-context.js";
import { buildNarrativeReadModel } from "./read-model.js";

const LEGACY_ROLES = [
  "---ROLE---",
  "tier: major",
  "name: LEGACY",
  "---CONTENT---",
  "旧角色当前现状",
].join("\n");

function stateWith(overrides: Partial<RuntimeState> = {}): RuntimeState {
  return {
    ...emptyRuntimeState(),
    bookBible: {
      storyFrame: "",
      volumeMap: "",
      roles: LEGACY_ROLES,
      bookRules: "",
      rawPendingHooks: "",
    },
    ...overrides,
  };
}

function character(name: string, contrastDetail: string): CodexEntry {
  return {
    id: `codex:character:${name}`,
    kind: "character",
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data: { role: "protagonist", contrastDetail },
  } as CodexEntry;
}

function worldRule(revealChapter: number): CodexEntry {
  return {
    id: "codex:world_rule:r1",
    kind: "world_rule",
    name: "世界规则",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    revealChapter,
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data: { ruleType: "general", scope: "universal", constraints: ["不得越化境"] },
  } as CodexEntry;
}

function futureHook(): CodexEntry {
  return {
    id: "codex:hook:future",
    kind: "hook",
    name: "未来暗线",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    revealChapter: 99,
    links: [],
    source: "architect",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data: {
      description: "FUTURE_PLANNER_HOOK_MUST_NOT_LEAK",
      type: "mystery",
      startChapter: 1,
      hookStatus: "planted",
      lastAdvancedChapter: 1,
    },
  } as CodexEntry;
}

describe("buildPlannerContext codex integration", () => {
  it("uses legacy roles before codex is seeded", () => {
    const state = stateWith({ codexSeeded: false });
    const codex = [character("林烬", "冷面热心")];
    const slots = buildPlannerContext(
      state,
      5,
      codex,
      buildNarrativeReadModel({ state, codexEntries: codex }),
    );

    expect(slots.protagonistState).toContain("旧角色当前现状");
    expect(slots.protagonistState).not.toContain("冷面热心");
  });

  it("uses codex roles after seeding without legacy double-injection", () => {
    const state = stateWith({ codexSeeded: true });
    const codex = [character("林烬", "冷面热心")];
    const slots = buildPlannerContext(
      state,
      5,
      codex,
      buildNarrativeReadModel({ state, codexEntries: codex }),
    );

    expect(slots.protagonistState).toContain("冷面热心");
    expect(slots.protagonistState).not.toContain("旧角色当前现状");
  });

  it("reveal-gates codex constraints by planned chapter, not worldClock.currentChapter", () => {
    const state = stateWith({ codexSeeded: true, worldClock: { currentChapter: 1 } });
    const codex = [worldRule(5)];
    const slots = buildPlannerContext(
      state,
      5,
      codex,
      buildNarrativeReadModel({ state, codexEntries: codex }),
    );

    expect(slots.codexConstraints).toContain("不得越化境");
  });

  it("reveal-gates projected characters and hooks before Planner memo assembly", () => {
    const futureCharacter = {
      ...character("未来主角", "FUTURE_PLANNER_CHARACTER_MUST_NOT_LEAK"),
      revealChapter: 99,
      data: {
        role: "protagonist",
        contrastDetail: "FUTURE_PLANNER_CHARACTER_MUST_NOT_LEAK",
        currentState: "FUTURE_STATE_MUST_NOT_LEAK",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    } as CodexEntry;
    const state = stateWith({ codexSeeded: true });
    const codex = [futureCharacter, futureHook()];
    const slots = buildPlannerContext(
      state,
      5,
      codex,
      buildNarrativeReadModel({ state, codexEntries: codex }),
    );

    expect(slots.protagonistState).toBeUndefined();
    expect(slots.relevantThreads).toBeUndefined();
    expect(slots.recyclableHooks).toBeUndefined();
    expect(JSON.stringify(slots)).not.toContain("FUTURE_");
  });
});
