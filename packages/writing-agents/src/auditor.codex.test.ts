import { describe, expect, it } from "vitest";
import {
  EventBus,
  type AgentContext,
} from "@muses/writing-core";
import type { CodexEntry, RouteSpec } from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { AuditorAgent, type AuditorInput } from "./auditor.js";
import { ScriptedRuntime } from "./test-runtime.js";

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.4,
    matched: true,
  };
  return {
    provider,
    ctx: {
      runtime: provider.runtime,
      bus,
      bookId: "book-test",
      chapter: 1,
      stage: "auditing",
      route,
    },
  };
}

function cannedResponse(): string {
  return JSON.stringify({ passed: true, overall_score: 85, issues: [], summary: "ok" });
}

function captureModule(
  provider: ScriptedRuntime,
  agentName: string,
  sink: { tail: string },
): void {
  provider.when(
    (req) => req.agent === agentName,
    (req) => {
      const userMessages = req.messages.filter((m) => m.role === "user");
      sink.tail = userMessages[1]?.content ?? "";
      return cannedResponse();
    },
  );
}

function buildInput(overrides: Partial<AuditorInput> = {}): AuditorInput {
  const currentTruth = overrides.currentTruth ?? emptyRuntimeState();
  const { readModel: readModelOverride, ...rest } = overrides;
  const base: AuditorInput = {
    chapterNumber: 4,
    chapterTitle: "测试章",
    chapterText: "正文。",
    memo: "## 当前任务\n测试。",
    currentTruth,
    readModel: {
      characters: currentTruth.characters ?? [],
      hooks: currentTruth.hooks ?? [],
      secrets: currentTruth.secrets ?? [],
      summaries: currentTruth.summaries ?? [],
    },
    ...rest,
  };
  if ("readModel" in overrides) {
    return { ...base, readModel: readModelOverride };
  }
  return base;
}

function ch(name: string, forbiddenWords: string[], revealChapter?: number): CodexEntry {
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
    ...(revealChapter !== undefined ? { revealChapter } : {}),
    data: { role: "protagonist", voice: { forbiddenWords } },
  } as CodexEntry;
}

function wr(constraints: string[], revealChapter?: number): CodexEntry {
  return {
    id: "codex:world_rule:r1",
    kind: "world_rule",
    name: "世界规则",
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
    data: { ruleType: "general", scope: "universal", constraints },
  } as CodexEntry;
}

describe("AuditorAgent codex consumption", () => {
  it("prose-surface tail includes revealed codex forbidden words", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { tail: "" };
    captureModule(provider, "auditor-prose-surface", sink);

    await new AuditorAgent().invoke(
      buildInput({
        profile: "prose-only",
        codex: [ch("林烬", ["卧槽"])],
      } as Partial<AuditorInput>),
      ctx,
    );

    expect(sink.tail).toContain("Codex 语音指纹");
    expect(sink.tail).toContain("卧槽");
  });

  it("structural tail includes revealed codex world-rule constraints", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { tail: "" };
    captureModule(provider, "auditor-structural", sink);

    await new AuditorAgent().invoke(
      buildInput({
        profile: "structural",
        codex: [wr(["不得越化境"])],
      } as Partial<AuditorInput>),
      ctx,
    );

    expect(sink.tail).toContain("Codex 世界规则");
    expect(sink.tail).toContain("不得越化境");
  });

  it("future-reveal codex entries are absent from prose-surface and structural tails", async () => {
    const { ctx, provider } = buildHarness();
    const prose = { tail: "" };
    const structural = { tail: "" };
    captureModule(provider, "auditor-prose-surface", prose);
    captureModule(provider, "auditor-structural", structural);

    await new AuditorAgent().invoke(
      buildInput({
        profile: "quick",
        codex: [ch("剧透角色", ["SPOILER_WORD"], 99), wr(["SPOILER_RULE"], 99)],
      } as Partial<AuditorInput>),
      ctx,
    );

    expect(prose.tail).not.toContain("SPOILER_WORD");
    expect(structural.tail).not.toContain("SPOILER_RULE");
  });
});

/**
 * Book rules reach the SHARED bundle (every module), not just the structural
 * tail. The continuity module's dimensions 2 and 3 are defined against
 * book_rules and its prompt states no other module covers them, so this block
 * must keep carrying rule content — from Codex now instead of bookBible.
 */
describe("AuditorAgent book_rules source", () => {
  /**
   * Capture the SHARED bundle (first user message; the module tail is second)
   * off the continuity module, and answer its sibling modules so the run
   * completes. The `continuity` profile dispatches prose-surface +
   * memo-compliance + continuity.
   */
  function captureShared(provider: ScriptedRuntime, sink: { shared: string }): void {
    provider.when(
      (req) => req.agent === "auditor-continuity",
      (req) => {
        const userMessages = req.messages.filter((m) => m.role === "user");
        sink.shared = userMessages[0]?.content ?? "";
        return cannedResponse();
      },
    );
    provider.when(() => true, () => cannedResponse());
  }

  /** Shape the legacy→Codex migration produces: prose in `raw`, constraints empty. */
  function bookRulesEntry(raw: string, revealChapter?: number): CodexEntry {
    return {
      id: "codex:world_rule:book-rules",
      kind: "world_rule",
      name: "Book Rules",
      version: 1,
      aliases: [],
      tags: [],
      status: "active",
      links: [],
      source: "migrated",
      legacyKeys: ["bookBible/bookRules"],
      sourceChapter: 0,
      createdAt: "t",
      updatedAt: "t",
      ...(revealChapter !== undefined ? { revealChapter } : {}),
      data: { ruleType: "general", scope: "universal", constraints: [], raw },
    } as CodexEntry;
  }

  function truthWithLegacyRules(bookRules: string) {
    const base = emptyRuntimeState();
    return {
      ...base,
      bookBible: { ...base.bookBible, bookRules },
    };
  }

  it("renders book_rules in the shared bundle from the Codex world_rule raw", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { shared: "" };
    captureShared(provider, sink);

    await new AuditorAgent().invoke(
      buildInput({
        profile: "continuity",
        currentTruth: truthWithLegacyRules("LEGACY_MUST_NOT_LEAK"),
        codex: [bookRulesEntry("CODEX_RULE_TEXT")],
      } as Partial<AuditorInput>),
      ctx,
    );

    expect(sink.shared).toContain("book_rules（节选）");
    expect(sink.shared).toContain("CODEX_RULE_TEXT");
    // The legacy field is populated above and must not be the source.
    expect(sink.shared).not.toContain("LEGACY_MUST_NOT_LEAK");
  });

  it("omits the block entirely when Codex carries no world rule", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { shared: "" };
    captureShared(provider, sink);

    await new AuditorAgent().invoke(
      buildInput({
        profile: "continuity",
        currentTruth: truthWithLegacyRules("LEGACY_MUST_NOT_LEAK"),
        codex: [],
      } as Partial<AuditorInput>),
      ctx,
    );

    // No silent fall back to the legacy prose.
    expect(sink.shared).not.toContain("book_rules（节选）");
    expect(sink.shared).not.toContain("LEGACY_MUST_NOT_LEAK");
  });

  it("excludes a not-yet-revealed world rule from the shared bundle", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { shared: "" };
    captureShared(provider, sink);

    await new AuditorAgent().invoke(
      buildInput({
        profile: "continuity",
        codex: [bookRulesEntry("FUTURE_RULE_MUST_NOT_LEAK", 99)],
      } as Partial<AuditorInput>),
      ctx,
    );

    expect(sink.shared).not.toContain("FUTURE_RULE_MUST_NOT_LEAK");
  });
});
