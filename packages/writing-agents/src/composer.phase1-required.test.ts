import { describe, expect, it } from "vitest";
import {
  buildNarrativeReadModel,
  EventBus,
  type AgentContext,
  type AgentRuntime,
} from "@muses/writing-core";
import {
  CodexEntrySchema,
  emptyRuntimeState,
  type CodexEntry,
} from "@muses/writing-contracts";
import { ComposerAgent, type ComposerInput } from "./composer.js";
import type { PlannerOutput } from "./planner.js";
import { WriterAgent } from "./writer.js";

function entry(
  id: string,
  name: string,
  options: { revealChapter?: number; state?: string } = {},
): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "character",
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    ...(options.revealChapter !== undefined ? { revealChapter: options.revealChapter } : {}),
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: {
      role: "ally",
      currentState: options.state ?? "正在城门等待",
      knownInfo: [],
      unknownInfo: [],
      behavioralConstraints: [],
    },
  });
}

function hookEntry(id: string): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "hook",
    name: "断剑回响",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: {
      description: "断剑在雨夜发出回响",
      type: "mystery",
      startChapter: 1,
      expectedPayoff: "REQUIRED_HOOK_FUTURE_PAYOFF_MUST_NOT_DUPLICATE",
      hookStatus: "planted",
      lastAdvancedChapter: 1,
    },
  });
}

function plan(): PlannerOutput {
  return {
    frontmatter: {
      chapter: 4,
      goal: "推进主线",
      isGoldenOpening: false,
      threadRefs: [],
      wordBudget: 3_000,
    },
    body: "按显式节点引用推进。",
  };
}

function context(runtime?: AgentRuntime): AgentContext {
  return {
    runtime: runtime ?? ({
      async execute() { throw new Error("Composer must not call runtime"); },
      async stream() { throw new Error("Composer must not stream runtime"); },
    } as AgentRuntime),
    bus: new EventBus(),
    bookId: "phase-1-book",
    chapter: 4,
    stage: "composing",
    route: {
      matched: true,
      provider: "mock",
      model: "mock-model",
      temperature: 0.5,
    },
  };
}

function composerInput(
  codex: readonly CodexEntry[],
  overrides: Partial<ComposerInput> = {},
): ComposerInput {
  const state = emptyRuntimeState();
  return {
    plan: plan(),
    runtimeState: state,
    codex,
    readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
    totalContextBudgetTokens: 6_000,
    ...overrides,
  };
}

describe("Composer Phase -1 required Codex lane", () => {
  it("puts explicit Outline refs only in the required lane", async () => {
    const required = entry("codex:character:required", "明昭", {
      state: "REQUIRED_LANE_ONLY",
    });
    const output = await new ComposerAgent().invoke(
      composerInput([required], { outlineCodexEntryIds: [required.id] }),
      context(),
    );

    expect(output.phase1RequiredContext?.requiredProjections.map((item) => item.refId))
      .toEqual([required.id]);
    expect(JSON.stringify(output.phase1RequiredContext)).toContain("REQUIRED_LANE_ONLY");
    expect(JSON.stringify(output.writerCodexContext)).not.toContain("REQUIRED_LANE_ONLY");
    expect(output.writerCodexContext?.selectedCharacters).toEqual([]);
    expect(output.phase1RequiredContext?.tokenStats.requiredTokens).toBeGreaterThan(0);
  });

  it("removes a required hook from projected/legacy prompt channels", async () => {
    const required = hookEntry("codex:hook:blade");
    const output = await new ComposerAgent().invoke(
      composerInput([required], { outlineCodexEntryIds: [required.id] }),
      context(),
    );

    expect(output.phase1RequiredContext?.requiredProjections.map((item) => item.refId))
      .toEqual([required.id]);
    expect(output.contextPackage.relevantHooks).toEqual([]);
    expect(JSON.stringify(output.compiled)).not.toContain("断剑在雨夜发出回响");
    expect(JSON.stringify(output)).not.toContain(
      "REQUIRED_HOOK_FUTURE_PAYOFF_MUST_NOT_DUPLICATE",
    );
    expect(JSON.stringify(output.phase1RequiredContext)).toContain("断剑在雨夜发出回响");
  });

  it("keeps codexSelectIds as optional enrichment rather than required refs", async () => {
    const optional = entry("codex:character:optional", "阿九", {
      state: "OPTIONAL_LEGACY_LANE",
    });
    const output = await new ComposerAgent().invoke(
      composerInput([optional], { codexSelectIds: [optional.id] }),
      context(),
    );

    expect(output.phase1RequiredContext?.requiredProjections).toEqual([]);
    expect(output.writerCodexContext?.selectedCharacters.map((item) => item.id))
      .toEqual([optional.id]);
    expect(JSON.stringify(output.writerCodexContext)).not.toContain("OPTIONAL_LEGACY_LANE");
  });

  it("projects optional selected characters through a surface-style allowlist", async () => {
    const optional = CodexEntrySchema.parse({
      id: "codex:character:optional-secret",
      kind: "character",
      name: "阿九",
      version: 1,
      aliases: [],
      tags: [],
      status: "active",
      links: [],
      source: "manual",
      legacyKeys: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      data: {
        role: "ally",
        motivation: {
          surface: "表面协助",
          hidden: "FUTURE_SECRET_HIDDEN_MOTIVATION",
        },
        weaknesses: ["AUTHOR_ONLY_WEAKNESS"],
        blindSpots: ["AUTHOR_ONLY_BLIND_SPOT"],
        growthArc: {
          initialFlaw: "FUTURE_GROWTH_FLAW",
          currentStage: "FUTURE_GROWTH_STAGE",
          milestoneChapters: [99],
          milestones: [{ chapter: 99, promise: "FUTURE_MILESTONE_PROMISE" }],
        },
        legacyRoleContent: "FREEFORM_LEGACY_SECRET",
        currentLocation: "UNKNOWN_POV_LOCATION",
        currentState: "UNKNOWN_POV_STATE",
        knownInfo: ["POV_KNOWN_MARKER"],
        unknownInfo: ["POV_UNKNOWN_MARKER"],
        voice: {
          catchphrases: ["SURFACE_STYLE_CATCHPHRASE"],
          forbiddenWords: ["SURFACE_STYLE_FORBIDDEN"],
          sentenceLength: "short",
        },
        signatureTics: ["SURFACE_STYLE_TIC"],
        behavioralConstraints: ["SURFACE_STYLE_BEHAVIOR"],
      },
    });
    const composed = await new ComposerAgent().invoke(
      composerInput([optional], { codexSelectIds: [optional.id] }),
      context(),
    );
    const writerPrompt = (
      new WriterAgent() as unknown as {
        buildUserMessage(input: Parameters<WriterAgent["invoke"]>[0]): string;
      }
    ).buildUserMessage({ context: composed, memo: "阿九同行", targetWords: 3_000 });
    const visible = `${JSON.stringify(composed.writerCodexContext)}\n${writerPrompt}`;

    for (const marker of [
      "FUTURE_SECRET_HIDDEN_MOTIVATION",
      "AUTHOR_ONLY_WEAKNESS",
      "AUTHOR_ONLY_BLIND_SPOT",
      "FUTURE_GROWTH_FLAW",
      "FUTURE_GROWTH_STAGE",
      "FUTURE_MILESTONE_PROMISE",
      "FREEFORM_LEGACY_SECRET",
      "UNKNOWN_POV_LOCATION",
      "UNKNOWN_POV_STATE",
      "POV_KNOWN_MARKER",
      "POV_UNKNOWN_MARKER",
    ]) {
      expect(visible).not.toContain(marker);
    }
    expect(visible).toContain("SURFACE_STYLE_CATCHPHRASE");
    expect(visible).toContain("SURFACE_STYLE_FORBIDDEN");
    expect(visible).toContain("SURFACE_STYLE_TIC");
    expect(visible).toContain("SURFACE_STYLE_BEHAVIOR");
    expect(composed.phase1RequiredContext?.requiredProjections).toEqual([]);
  });

  it("rejects a blocked exact required ref with standard code/reason/refId", async () => {
    await expect(new ComposerAgent().invoke(
      composerInput([], { outlineCodexEntryIds: ["codex:missing"] }),
      context(),
    )).rejects.toMatchObject({
      code: "UNRESOLVED_REF",
      refId: "codex:missing",
      reason: expect.stringContaining("does not resolve"),
    });
  });

  it.each([
    {
      label: "unresolved",
      codex: [] as CodexEntry[],
      refId: "codex:missing",
      cap: 6_000,
      code: "UNRESOLVED_REF",
    },
    {
      label: "filtered",
      codex: [entry("codex:future", "未来人", { revealChapter: 99 })],
      refId: "codex:future",
      cap: 6_000,
      code: "EMERGENCY_SCOPE_BLOCKED",
    },
    {
      label: "over-budget",
      codex: [entry("codex:large", "巨量", { state: "大".repeat(3_000) })],
      refId: "codex:large",
      cap: 1,
      code: "EMERGENCY_CORE_OVER_BUDGET",
    },
  ])("keeps Writer runtime invocation count zero for $label required refs", async ({ codex, refId, cap, code }) => {
    let runtimeInvocations = 0;
    const runtime: AgentRuntime = {
      async execute() {
        runtimeInvocations += 1;
        return {
          content: "=== CHAPTER_TITLE ===\n不应调用\n=== CHAPTER_CONTENT ===\n不应调用。\n=== CHAPTER_END ===",
          sessionId: "unexpected",
          tokens: { prompt: 1, completion: 1 },
        };
      },
      async stream() {
        runtimeInvocations += 1;
        throw new Error("unexpected stream");
      },
    };

    const composeThenWrite = async (): Promise<void> => {
      const composed = await new ComposerAgent().invoke(
        composerInput(codex, {
          outlineCodexEntryIds: [refId],
          totalContextBudgetTokens: cap,
        }),
        context(runtime),
      );
      await new WriterAgent().invoke(
        { context: composed, memo: "不应到达", targetWords: 10 },
        { ...context(runtime), stage: "writing" },
      );
    };

    await expect(composeThenWrite()).rejects.toMatchObject({ code });
    expect(runtimeInvocations).toBe(0);
  });
});
