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
  "LEGACY_ROLE_PROSE_MUST_NOT_LEAK",
].join("\n");

const LEGACY_BOOK_RULES = [
  "protagonist:",
  "  name: LEGACY_RULE_TARGET",
  "plannerRule: LEGACY_RULE_PROSE_MUST_NOT_LEAK",
].join("\n");

function stateWith(overrides: Partial<RuntimeState> = {}): RuntimeState {
  return {
    ...emptyRuntimeState(),
    bookBible: {
      storyFrame: "",
      volumeMap: "",
      roles: LEGACY_ROLES,
      bookRules: LEGACY_BOOK_RULES,
      rawPendingHooks: "",
    },
    ...overrides,
  };
}

function character(
  name: string,
  contrastDetail: string,
  role: "protagonist" | "antagonist" = "protagonist",
): CodexEntry {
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
    data: { role, contrastDetail },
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
  it("uses identical Codex role context regardless of codexSeeded", () => {
    const codex = [
      character("林烬", "冷面热心"),
      character("LEGACY_RULE_TARGET", "LEGACY_RULE_TARGET_MUST_NOT_WIN", "antagonist"),
    ];
    const buildSlots = (codexSeeded: boolean) => {
      const state = stateWith({ codexSeeded });
      return buildPlannerContext(
        state,
        5,
        codex,
        buildNarrativeReadModel({ state, codexEntries: codex }),
      );
    };
    const beforeSeed = buildSlots(false);
    const afterSeed = buildSlots(true);

    expect(beforeSeed.protagonistState).toBe(afterSeed.protagonistState);
    expect(beforeSeed.protagonistState).toContain("冷面热心");
    for (const slots of [beforeSeed, afterSeed]) {
      expect(slots.protagonistState).not.toContain("LEGACY_ROLE_PROSE_MUST_NOT_LEAK");
      expect(slots.protagonistState).not.toContain("LEGACY_RULE_PROSE_MUST_NOT_LEAK");
      expect(slots.protagonistState).not.toContain("LEGACY_RULE_TARGET_MUST_NOT_WIN");
    }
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
