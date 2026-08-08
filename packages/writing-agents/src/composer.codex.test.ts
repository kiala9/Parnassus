import { describe, expect, it } from "vitest";
import {
  buildArchitectV1DesiredEntries,
  buildNarrativeReadModel,
  EventBus,
  type AgentContext,
  type ResolvedRoute,
} from "@muses/writing-core";
import type { CodexEntry, RuntimeState } from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { ComposerAgent, type ComposerInput } from "./composer.js";
import type { PlannerOutput } from "./planner.js";
import { ScriptedRuntime } from "./test-runtime.js";
import { WriterAgent, type WriterInput } from "./writer.js";

function buildCtx(): AgentContext {
  const bus = new EventBus();
  const scripted = new ScriptedRuntime(bus);
  const route: ResolvedRoute = {
    provider: "mock",
    model: "mock-sonnet",
    temperature: 0.5,
    matched: true,
  };
  return {
    runtime: scripted.runtime,
    bus,
    bookId: "book-test",
    chapter: 4,
    stage: "composing",
    route,
  };
}

function buildPlan(): PlannerOutput {
  return {
    frontmatter: {
      chapter: 4,
      goal: "推进主线",
      isGoldenOpening: false,
      threadRefs: [],
      wordBudget: 3000,
    },
    body: "林烬与临时同伴一起行动。",
  };
}

function character(id: string, name: string, data: unknown, revealChapter?: number): CodexEntry {
  return {
    id,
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
    ...(revealChapter !== undefined ? { revealChapter } : {}),
    data,
  } as CodexEntry;
}

function worldRule(id: string, constraints: string[]): CodexEntry {
  return {
    id,
    kind: "world_rule",
    name: "境界上限",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data: { ruleType: "general", scope: "universal", constraints },
  } as CodexEntry;
}

function hook(id: string, description: string): CodexEntry {
  return {
    id,
    kind: "hook",
    name: "断剑",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "architect",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    data: {
      description,
      type: "mystery",
      startChapter: 1,
      hookStatus: "planted",
      lastAdvancedChapter: 1,
    },
  } as CodexEntry;
}

function buildState(overrides: Partial<RuntimeState> = {}): RuntimeState {
  const state = emptyRuntimeState();
  state.characters = [
    {
      id: "reconciler-only",
      name: "临时同伴",
      role: "ally",
      tags: [],
      aliases: [],
      knownInfo: [],
      unknownInfo: [],
    },
  ];
  return { ...state, ...overrides };
}

describe("ComposerAgent codex consumption", () => {
  it("compiles revealed Codex once into WriterCodexContext", async () => {
    const codex: CodexEntry[] = [
      worldRule("codex:world_rule:r1", ["不得越化境"]),
      character("codex:character:spoiler", "SPOILER", {
        role: "antagonist",
        motivation: { surface: "露面", hidden: "剧透" },
      }, 99),
    ];

    const state = buildState();
    const out = await new ComposerAgent().invoke(
      {
        plan: buildPlan(),
        runtimeState: state,
        codex,
        codexSelectIds: ["codex:character:spoiler"],
        readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.writerCodexContext?.hardRules.join("\n")).toContain("不得越化境");
    expect(out.ruleStack.hard.join("\n")).not.toContain("不得越化境");
    expect(out.contextPackage.relevantWorldRules).toEqual([]);
    expect(out.contextPackage.relevantCheats).toEqual([]);
    expect(out.compiled.longTerm.some((item) => item.sourceKind === "codex")).toBe(false);
    expect(JSON.stringify(out.writerCodexContext)).not.toContain("SPOILER");
  });

  it("uses the canonical character package without legacy/runtime duplicates", async () => {
    const codex: CodexEntry[] = [
      character("codex:character:lin", "林烬", {
        role: "protagonist",
        contrastDetail: "冷面热心",
      }),
    ];
    const state = buildState({
      bookBible: {
        storyFrame: "",
        volumeMap: "",
        roles: [
          "---ROLE---",
          "tier: major",
          "name: LEGACY",
          "---CONTENT---",
          "旧角色内容",
        ].join("\n"),
        bookRules: "",
        rawPendingHooks: "",
      },
    });

    const out = await new ComposerAgent().invoke(
      {
        plan: buildPlan(),
        runtimeState: state,
        codex,
        codexSelectIds: ["codex:character:lin"],
        // P8-5 D1: composing requires the read model (Pipeline.compose
        // supplies it in production; this direct invoke mirrors that).
        readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.contextPackage.relevantRoles).toEqual([]);
    expect(out.contextPackage.relevantCharacters).toEqual([]);
    expect(out.writerCodexContext?.selectedCharacters.map((entry) => entry.name)).toEqual([
      "林烬",
    ]);
    expect(JSON.stringify(out)).not.toContain("旧角色内容");
    expect(JSON.stringify(out.writerCodexContext)).not.toContain("临时同伴");
  });

  it("honors codexSelectIds for in-cast allies not named in the plan", async () => {
    const codex: CodexEntry[] = [
      character("codex:character:protag", "林烬", {
        role: "protagonist",
        motivation: { surface: "求生", hidden: "复仇" },
        weaknesses: ["心急"],
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      }),
      character("codex:character:ally", "柳如烟", {
        role: "ally",
        motivation: { surface: "护人", hidden: "旧债" },
        weaknesses: ["心软"],
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: ["不弃同伴"],
      }),
    ];
    const state = buildState();
    const out = await new ComposerAgent().invoke(
      {
        plan: {
          ...buildPlan(),
          // Plan text deliberately omits 柳如烟 — selection must come from cast ids.
          frontmatter: { ...buildPlan().frontmatter, goal: "推进主线" },
          body: "林烬独自入夜",
        },
        runtimeState: state,
        codex,
        codexSelectIds: ["codex:character:ally"],
        readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.writerCodexContext?.selectedCharacters.map((c) => c.id).sort()).toEqual(
      ["codex:character:ally", "codex:character:protag"].sort(),
    );
    const ally = out.writerCodexContext?.selectedCharacters.find(
      (c) => c.id === "codex:character:ally",
    );
    expect(ally?.weaknesses).toEqual([]);
    expect(ally?.behavioralConstraints).toEqual(["不弃同伴"]);
    expect(out.compiled.longTerm.some((item) => item.sourceKind === "codex")).toBe(false);
  });

  it("fails loud at Composer boundary when readModel is missing (even if unseeded)", async () => {
    const state = buildState();
    await expect(
      new ComposerAgent().invoke(
        {
          plan: buildPlan(),
          runtimeState: state,
          codex: [],
        } as ComposerInput,
        buildCtx(),
      ),
    ).rejects.toThrow(/input\.readModel is required/);
  });

  it("empty CodexStore projection wins over stale RuntimeState secrets for unseeded books", async () => {
    const state = buildState({
      secrets: [
        {
          id: "legacy-secret",
          text: "只有旧链路保存的真相",
          revealChapter: 9,
          status: "hidden",
          clues: [],
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      bookBible: {
        storyFrame: "",
        volumeMap: "",
        roles: [
          "---ROLE---",
          "tier: major",
          "name: LEGACY",
          "---CONTENT---",
          "旧角色内容",
        ].join("\n"),
        bookRules: "主角: LEGACY",
        rawPendingHooks: "",
      },
    });

    const out = await new ComposerAgent().invoke(
      {
        plan: buildPlan(),
        runtimeState: state,
        // BookManager always installs a CodexStore, even before migration.
        codex: [],
        readModel: buildNarrativeReadModel({ state, codexEntries: [] }),
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.writerCodexContext).toBeDefined();
    expect(out.writerCodexContext?.selectedCharacters).toEqual([]);
    // Unseeded + Codex gets canonical package and must NOT walk legacy runtime roles.
    expect(out.contextPackage.relevantRoles).toEqual([]);
    // Empty Codex projection → no character entities in compile path.
    expect(out.contextPackage.relevantCharacters).toEqual([]);
    // Secrets are Codex-projected: empty store → no RuntimeState secret leak.
    expect(out.ruleStack.hard.join("\n")).not.toContain("只有旧链路保存的真相");
    expect(JSON.stringify(out)).not.toContain("只有旧链路保存的真相");
  });

  it("rejects mismatched plan chapter when codex is supplied", async () => {
    const state = buildState();
    await expect(
      new ComposerAgent().invoke(
        {
          plan: {
            ...buildPlan(),
            frontmatter: { ...buildPlan().frontmatter, chapter: 99 },
          },
          runtimeState: state,
          codex: [],
          readModel: buildNarrativeReadModel({ state, codexEntries: [] }),
        } as ComposerInput,
        buildCtx(),
      ),
    ).rejects.toThrow(/ComposerAgent: plan chapter 99 does not match runtime chapter /);
  });

  it("materializes Codex-native hooks from the read model", async () => {
    const codex = [hook("codex:hook:blade", "断剑会在雨夜发出回响")];
    const state = buildState({ hooks: [] });

    const out = await new ComposerAgent().invoke(
      {
        plan: buildPlan(),
        runtimeState: state,
        codex,
        readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.contextPackage.relevantHooks).toEqual([
      expect.objectContaining({
        id: "codex:hook:blade",
        description: "断剑会在雨夜发出回响",
      }),
    ]);
  });

  it("does not bypass the Codex budget through canonical runtime projections", async () => {
    const codex = [
      character(
        "codex:character:oversized",
        `超长主角${"名".repeat(80)}`,
        {
          role: "protagonist",
          currentState: "CANONICAL_STATE_MUST_STAY_BUDGETED",
          knownInfo: [],
          unknownInfo: [],
          behavioralConstraints: [],
        },
      ),
    ];
    const state = buildState();

    const out = await new ComposerAgent().invoke(
      {
        plan: buildPlan(),
        runtimeState: state,
        codex,
        readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
        totalContextBudgetTokens: 30,
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.writerCodexContext?.selectedCharacters).toEqual([]);
    expect(out.contextPackage.relevantCharacters).toEqual([]);
    expect(JSON.stringify(out.contextPackage.relevantCharacters)).not.toContain(
      "CANONICAL_STATE_MUST_STAY_BUDGETED",
    );
  });

  it("filters future canonical hooks before they reach compiled context even when unseeded", async () => {
    const futureHook = {
      ...hook("codex:hook:future", "FUTURE_HOOK_MUST_NOT_LEAK"),
      revealChapter: 99,
    } as CodexEntry;
    const state = buildState({ hooks: [] });

    const out = await new ComposerAgent().invoke(
      {
        plan: buildPlan(),
        runtimeState: state,
        codex: [futureHook],
        readModel: buildNarrativeReadModel({
          state,
          codexEntries: [futureHook],
        }),
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.contextPackage.relevantHooks).toEqual([]);
    expect(JSON.stringify(out.compiled)).not.toContain("FUTURE_HOOK_MUST_NOT_LEAK");
  });

  it("rejects a plan chapter that could widen the trusted reveal boundary", async () => {
    const future = character(
      "codex:character:future-mismatch",
      "FUTURE_CHARACTER_MUST_NOT_LEAK",
      {
        role: "protagonist",
        currentState: "future state",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
      99,
    );
    const state = buildState();
    const mismatchedPlan = {
      ...buildPlan(),
      frontmatter: { ...buildPlan().frontmatter, chapter: 99 },
    };

    await expect(new ComposerAgent().invoke(
      {
        plan: mismatchedPlan,
        runtimeState: state,
        codex: [future],
        readModel: buildNarrativeReadModel({ state, codexEntries: [future] }),
      } as ComposerInput,
      buildCtx(),
    )).rejects.toThrow(/plan chapter 99.*runtime chapter 4/);
  });

  it("does not carry freeform Architect V1 roles or raw rules into optional Writer context", async () => {
    const desired = buildArchitectV1DesiredEntries({
      storyFrame: "旧 Story Frame",
      volumeMap: "旧卷纲",
      roles: [
        "---ROLE---",
        "name: 沈砚",
        "tier: major",
        "---CONTENT---",
        "V1_ROLE_REQUEST_MARKER：冷面书生，绝不背弃同伴。",
      ].join("\n"),
      bookRules: [
        "protagonist:",
        "  name: 沈砚",
        "  personalityLock: [冷, 执]",
        "genreLock:",
        "  primary: 仙侠",
        "V1_RAW_RULE_REQUEST_MARKER: 必须遵循",
      ].join("\n"),
      pendingHooks: [
        "| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| H001 | 断剑回响 | mystery | planted | 1 | 1 | 揭开来历 | slow-burn | false |  |",
      ].join("\n"),
    });
    const codex = desired.map((entry) => ({
      version: 1,
      aliases: entry.aliases ?? [],
      tags: entry.tags ?? [],
      status: entry.status ?? "active",
      links: entry.links ?? [],
      createdAt: "t",
      updatedAt: "t",
      ...entry,
      legacyKeys: entry.legacyKeys ?? [],
    })) as CodexEntry[];
    const state = buildState();
    const composed = await new ComposerAgent().invoke(
      {
        plan: buildPlan(),
        runtimeState: state,
        codex,
        readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
      } as ComposerInput,
      buildCtx(),
    );
    const request = (
      new WriterAgent() as unknown as {
        buildUserMessage(input: WriterInput): string;
      }
    ).buildUserMessage({
      context: composed,
      memo: "沈砚入城",
      targetWords: 3000,
    });

    expect(request).not.toContain("V1_ROLE_REQUEST_MARKER");
    expect(request).not.toContain("V1_RAW_RULE_REQUEST_MARKER");
    expect(request).toContain("沈砚");
    expect(request).not.toContain("旧角色内容");
  });

  it("golden: Composer→Writer prompt reflects Codex voice.forbiddenWords changes (no legacy role duplicate)", async () => {
    const state = buildState({
      bookBible: {
        storyFrame: "",
        volumeMap: "",
        roles: [
          "---ROLE---",
          "tier: major",
          "name: LEGACY",
          "---CONTENT---",
          "旧角色内容_MUST_NOT_APPEAR",
        ].join("\n"),
        bookRules: "",
        rawPendingHooks: "",
      },
    });

    const baseCharData = {
      role: "protagonist" as const,
      motivation: { surface: "守城", hidden: "寻亲" },
      voice: {
        catchphrases: ["罢了"],
        dialectHints: [],
        forbiddenWords: ["旧禁用词_OLD_FORBIDDEN"],
        sentenceLength: "short" as const,
        formalityLevel: 3,
      },
    };

    async function promptForForbiddenWords(
      forbiddenWords: string[],
    ): Promise<string> {
      const codex: CodexEntry[] = [
        character("codex:character:lin", "林烬", {
          ...baseCharData,
          voice: { ...baseCharData.voice, forbiddenWords },
        }),
      ];
      const composed = await new ComposerAgent().invoke(
        {
          plan: buildPlan(),
          runtimeState: state,
          codex,
          readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
          totalContextBudgetTokens: 6000,
        } as ComposerInput,
        buildCtx(),
      );
      expect(composed.contextPackage.relevantRoles).toEqual([]);
      expect(composed.contextPackage.relevantCharacters).toEqual([]);
      return (
        new WriterAgent() as unknown as {
          buildUserMessage(input: WriterInput): string;
        }
      ).buildUserMessage({
        context: composed,
        memo: "林烬入城",
        targetWords: 3000,
      });
    }

    const before = await promptForForbiddenWords(["旧禁用词_OLD_FORBIDDEN"]);
    expect(before).toContain("旧禁用词_OLD_FORBIDDEN");
    expect(before).toContain("禁用词");
    expect(before).not.toContain("新禁用词_NEW_FORBIDDEN");
    expect(before).not.toContain("旧角色内容_MUST_NOT_APPEAR");

    const after = await promptForForbiddenWords(["新禁用词_NEW_FORBIDDEN"]);
    expect(after).toContain("新禁用词_NEW_FORBIDDEN");
    expect(after).not.toContain("旧禁用词_OLD_FORBIDDEN");
    expect(after).not.toContain("旧角色内容_MUST_NOT_APPEAR");
  });
});
