import { describe, expect, it } from "vitest";
import {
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
  it("injects revealed codex writer lines and exposes world rules", async () => {
    const codex: CodexEntry[] = [
      worldRule("codex:world_rule:r1", ["不得越化境"]),
      character("codex:character:spoiler", "SPOILER", {
        role: "antagonist",
        motivation: { surface: "露面", hidden: "剧透" },
      }, 99),
    ];

    const out = await new ComposerAgent().invoke(
      {
        plan: buildPlan(),
        runtimeState: buildState(),
        codex,
        codexSelectIds: ["codex:character:spoiler"],
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.ruleStack.hard.join("\n")).toContain("不得越化境");
    expect(out.contextPackage.relevantWorldRules.map((e) => e.id)).toContain("codex:world_rule:r1");
    expect(out.ruleStack.hard.join("\n")).not.toContain("SPOILER");
  });

  it("uses codex roles after seeding while preserving runtime characters", async () => {
    const codex: CodexEntry[] = [
      character("codex:character:lin", "林烬", {
        role: "protagonist",
        contrastDetail: "冷面热心",
      }),
    ];
    const state = buildState({
      codexSeeded: true,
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
        // P8-5 D1: codexSeeded=true requires the read model (Pipeline.compose
        // supplies it in production; this direct invoke mirrors that).
        readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
      } as ComposerInput,
      buildCtx(),
    );

    expect(out.contextPackage.relevantRoles.some((r) => r.name === "LEGACY")).toBe(false);
    expect(out.contextPackage.relevantRoles.some((r) => r.name === "林烬")).toBe(true);
    expect(out.contextPackage.relevantCharacters.some((c) => c.id === "reconciler-only")).toBe(true);
  });
});
