/**
 * AuditorAgent unit tests (Subproject F).
 *
 * Covers the orchestrator's three responsibilities:
 *   1. profile → module list resolution + auto-upgrade rule
 *   2. per-module data-dependency contract (prose-surface must NOT need
 *      memo/truth; structural must NOT need memo etc.)
 *   3. merge: issues concatenated + module tags stamped + score aggregated
 *
 * Each module hits the scripted runtime with its own system-prompt header,
 * so we register one canned response per module.
 */

import { describe, expect, it } from "vitest";
import type { AgentContext } from "@muses/writing-core";
import {
  EventBus,
  type NarrativeReadModel,
} from "@muses/writing-core";
import {
  AUDIT_MODULE_TO_CATEGORY,
  type AuditIssue,
  type AuditModule,
  type ChapterTag,
  type RouteSpec,
  type RuntimeState,
  emptyRuntimeState,
} from "@muses/writing-contracts";
import {
  AUDIT_MODULE_RUNNERS,
  AuditorAgent,
  buildSharedBundle,
  profileToModules,
  type AuditorInput,
  type AuditProfile,
} from "./auditor.js";
import { ScriptedRuntime } from "./test-runtime.js";

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime; bus: EventBus } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.4,
    matched: true,
  };
  const ctx: AgentContext = {
    runtime: provider.runtime,
    bus,
    bookId: "book-test",
    chapter: 1,
    stage: "auditing",
    route,
  };
  return { ctx, provider, bus };
}

function cannedResponse(opts: {
  passed: boolean;
  score?: number;
  issues?: ReadonlyArray<Partial<AuditIssue> & {
    id: string;
    severity: AuditIssue["severity"];
    dimension: string;
    description: string;
  }>;
  summary?: string;
  openingContractAssessments?: readonly Record<string, unknown>[];
}): string {
  return JSON.stringify({
    passed: opts.passed,
    overall_score: opts.score ?? 80,
    issues: opts.issues ?? [],
    summary: opts.summary ?? "",
    ...(opts.openingContractAssessments
      ? { opening_contract_assessments: opts.openingContractAssessments }
      : {}),
  });
}

function wireAllModules(
  provider: ScriptedRuntime,
  perModule: Partial<Record<AuditModule, string>> = {},
): void {
  const fallback = cannedResponse({
    passed: true,
    score: 85,
    issues: [],
    summary: "ok",
  });
  for (const runner of AUDIT_MODULE_RUNNERS) {
    const response = perModule[runner.module] ?? fallback;
    // Audit Token Economy v1: the system prompt is the unified framework
    // (identical across modules) — match on the agent name instead.
    provider.when((req) => req.agent === runner.agentName, response, runner.module);
  }
}

/** Capture helper: the v1 message shape is [system, bundle, tail]. */
function captureModule(
  provider: ScriptedRuntime,
  agentName: string,
  sink: { bundle: string; tail: string; system: string },
  response = cannedResponse({ passed: true, score: 85, issues: [] }),
): void {
  provider.when(
    (req) => req.agent === agentName,
    (req) => {
      const userMessages = req.messages.filter((m) => m.role === "user");
      sink.system = req.messages.find((m) => m.role === "system")?.content ?? "";
      sink.bundle = userMessages[0]?.content ?? "";
      sink.tail = userMessages[1]?.content ?? "";
      return response;
    },
    `capture-${agentName}`,
  );
}

/** Test helper: mirror RuntimeState entity slices into a readModel (not a production fallback). */
function rmFromState(state: RuntimeState): NarrativeReadModel {
  return {
    characters: state.characters ?? [],
    hooks: state.hooks ?? [],
    secrets: state.secrets ?? [],
    summaries: state.summaries ?? [],
  };
}

function buildInput(overrides: Partial<AuditorInput> = {}): AuditorInput {
  const currentTruth = overrides.currentTruth ?? emptyRuntimeState();
  const { readModel: readModelOverride, ...rest } = overrides;
  const base: AuditorInput = {
    chapterNumber: 1,
    chapterTitle: "测试章",
    chapterText: "正文。林秋走进了文书房。",
    memo: "## 当前任务\n林秋夜探文书房。",
    currentTruth,
    readModel: rmFromState(currentTruth),
    ...rest,
  };
  if ("readModel" in overrides) {
    return { ...base, readModel: readModelOverride };
  }
  return base;
}


describe("AuditorAgent readModel routing", () => {
  function rm(): NarrativeReadModel {
    return {
      characters: [{ id: "fresh", name: "新人", role: "protagonist", aliases: [], tags: ["new"], knownInfo: [], unknownInfo: [] }],
      hooks: [{
        id: "fresh-hook", description: "新伏笔", status: "progressing", type: "mystery",
        startChapter: 1, lastAdvancedChapter: 1, expectedPayoff: "新", payoffTiming: "near-term",
        promoted: false, coreHook: false, dependsOn: [],
      }],
      secrets: [],
      summaries: [],
    };
  }

  it("buildSharedBundle renders truth snapshot from readModel", () => {
    const currentTruth = emptyRuntimeState();
    currentTruth.characters = [{ id: "stale", name: "旧人", role: "ally", aliases: [], tags: ["old"], knownInfo: [], unknownInfo: [] }];
    currentTruth.hooks = [{
      id: "old-hook", description: "旧伏笔", status: "progressing", type: "mystery",
      startChapter: 1, lastAdvancedChapter: 1, expectedPayoff: "旧", payoffTiming: "near-term",
      promoted: false, coreHook: false, dependsOn: [],
    }];
    const bundle = buildSharedBundle(buildInput({ currentTruth, readModel: rm() }));
    expect(bundle).toContain("新人[new]");
    expect(bundle).toContain("fresh-hook=progressing");
    expect(bundle).not.toContain("旧人[old]");
  });

  it("buildSharedBundle fails loud when readModel is missing", () => {
    const currentTruth = emptyRuntimeState();
    expect(() => buildSharedBundle(buildInput({ currentTruth, readModel: undefined }))).toThrow(
      /readModel not provided/,
    );
  });
});

// ---------------------------------------------------------------------------
// profileToModules / auto-upgrade
// ---------------------------------------------------------------------------

describe("profileToModules", () => {
  it("prose-only → [prose-surface]", () => {
    const r = profileToModules("prose-only");
    expect(r.modules).toEqual(["prose-surface"]);
    expect(r.effectiveProfile).toBe("prose-only");
    expect(r.autoUpgradedFrom).toBeUndefined();
  });

  it("memo-compliance → [prose-surface, memo-compliance]", () => {
    const r = profileToModules("memo-compliance");
    expect(r.modules).toEqual(["prose-surface", "memo-compliance"]);
  });

  it("continuity → [prose-surface, memo-compliance, continuity]", () => {
    const r = profileToModules("continuity");
    expect(r.modules).toEqual([
      "prose-surface",
      "memo-compliance",
      "continuity",
    ]);
  });

  it("structural → [structural] (standalone, rare use)", () => {
    const r = profileToModules("structural");
    expect(r.modules).toEqual(["structural"]);
  });

  it("quick → [prose-surface, structural]", () => {
    const r = profileToModules("quick");
    expect(r.modules).toEqual(["prose-surface", "structural"]);
  });

  it("full → all 5", () => {
    const r = profileToModules("full");
    expect(r.modules).toEqual([
      "prose-surface",
      "memo-compliance",
      "continuity",
      "structural",
      "fair-play",
    ]);
  });

  it.each<[ChapterTag, AuditProfile]>([
    ["climax", "prose-only"],
    ["climax", "quick"],
    ["climax", "memo-compliance"],
    ["opening", "prose-only"],
    ["opening", "quick"],
    ["opening", "structural"],
  ])(
    "chapterTag=%s with profile=%s auto-upgrades to full",
    (tag, profile) => {
      const r = profileToModules(profile, tag);
      expect(r.modules).toEqual([
        "prose-surface",
        "memo-compliance",
        "continuity",
        "structural",
        "fair-play",
      ]);
      expect(r.effectiveProfile).toBe("full");
      expect(r.autoUpgradedFrom).toBe(profile);
    },
  );

  it("chapterTag=climax with profile=full does NOT trigger auto-upgrade noise", () => {
    const r = profileToModules("full", "climax");
    expect(r.modules).toHaveLength(5);
    expect(r.effectiveProfile).toBe("full");
    // No upgrade — full was already requested
    expect(r.autoUpgradedFrom).toBeUndefined();
  });

  it.each<[ChapterTag, AuditProfile]>([
    ["buildup", "prose-only"],
    ["aftermath", "quick"],
    ["transit", "memo-compliance"],
    ["filler", "structural"],
  ])(
    "chapterTag=%s with profile=%s does NOT auto-upgrade",
    (tag, profile) => {
      const r = profileToModules(profile, tag);
      expect(r.effectiveProfile).toBe(profile);
      expect(r.autoUpgradedFrom).toBeUndefined();
    },
  );
});

// ---------------------------------------------------------------------------
// Per-module data dependency contract
// ---------------------------------------------------------------------------

describe("AUDIT_MODULE_RUNNERS — v1 shared-bundle shape", () => {
  it("only the structural module carries a module-specific data block flag", () => {
    // Audit Token Economy v1: memo/truth ride the shared bundle for every
    // module; needsMemo/needsTruth are gone by design.
    for (const r of AUDIT_MODULE_RUNNERS) {
      expect(r.needsStyleBaseline).toBe(r.module === "structural");
    }
  });

  it("each runner has a unique on-disk file basename + agent name", () => {
    const fileNames = AUDIT_MODULE_RUNNERS.map((r) => r.promptFileName);
    expect(new Set(fileNames).size).toBe(fileNames.length);
    const agents = AUDIT_MODULE_RUNNERS.map((r) => r.agentName);
    expect(new Set(agents).size).toBe(agents.length);
  });
});

// ---------------------------------------------------------------------------
// AuditorAgent.invoke — orchestrator dispatch + merge
// ---------------------------------------------------------------------------

describe("AuditorAgent.invoke — profile-driven dispatch", () => {
  it("default profile is 'full' — fires all 5 module sub-calls", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    const report = await agent.invoke(buildInput(), ctx);
    expect(report.passed).toBe(true);
    const calls = bus.historyOf("llm.call");
    expect(calls).toHaveLength(5);
    const agents = new Set(calls.map((e) => e.agent));
    expect(agents).toEqual(
      new Set([
        "auditor-prose-surface",
        "auditor-memo-compliance",
        "auditor-continuity",
        "auditor-structural",
        "auditor-fair-play",
      ]),
    );
  });

  it("profile=prose-only fires exactly 1 module sub-call (prose-surface)", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    const report = await agent.invoke(
      buildInput({ profile: "prose-only" }),
      ctx,
    );
    expect(report.passed).toBe(true);
    const calls = bus.historyOf("llm.call");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.agent).toBe("auditor-prose-surface");
  });

  it("profile=quick fires 2 module sub-calls (prose-surface + structural)", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "quick" }), ctx);
    const agents = new Set(bus.historyOf("llm.call").map((e) => e.agent));
    expect(agents).toEqual(
      new Set(["auditor-prose-surface", "auditor-structural"]),
    );
  });

  it("chapterTag=climax auto-upgrades non-full profile to full", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    // Caller asked for prose-only, but climax should upgrade to full.
    const report = await agent.invoke(
      buildInput({ profile: "prose-only", chapterTag: "climax" }),
      ctx,
    );
    const calls = bus.historyOf("llm.call");
    expect(calls).toHaveLength(5);
    expect(report.summary).toContain("auto-upgraded");
    expect(report.summary).toContain("full");
  });

  it("chapterTag=opening auto-upgrades non-full profile to full", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({ profile: "structural", chapterTag: "opening" }),
      ctx,
    );
    expect(bus.historyOf("llm.call")).toHaveLength(5);
  });

  it("chapterTag=buildup does NOT auto-upgrade", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    const report = await agent.invoke(
      buildInput({ profile: "prose-only", chapterTag: "buildup" }),
      ctx,
    );
    expect(bus.historyOf("llm.call")).toHaveLength(1);
    expect(report.summary).not.toContain("auto-upgraded");
  });
});

// ---------------------------------------------------------------------------
// Merge: issues concatenated, module stamped, scores aggregated
// ---------------------------------------------------------------------------

describe("AuditorAgent.invoke — merge", () => {
  it("concatenates issues from every module and stamps `module` on each", async () => {
    const { ctx, provider } = buildHarness();
    wireAllModules(provider, {
      "prose-surface": cannedResponse({
        passed: true,
        score: 90,
        issues: [
          {
            id: "ps-1",
            severity: "info",
            dimension: "AI 味",
            description: "info from prose-surface",
            evidence: "片段",
          },
        ],
      }),
      "memo-compliance": cannedResponse({
        passed: true,
        score: 85,
        issues: [
          {
            id: "mc-1",
            severity: "warn",
            dimension: "hook",
            description: "warn from memo-compliance",
          },
        ],
      }),
      "continuity": cannedResponse({
        passed: true,
        score: 88,
        issues: [
          {
            id: "co-1",
            severity: "warn",
            dimension: "OOC",
            description: "warn from continuity",
          },
        ],
      }),
      "structural": cannedResponse({
        passed: true,
        score: 80,
        issues: [
          {
            id: "st-1",
            severity: "info",
            dimension: "节奏",
            description: "info from structural",
          },
        ],
      }),
    });
    const agent = new AuditorAgent();
    const report = await agent.invoke(buildInput(), ctx);

    expect(report.issues).toHaveLength(4);
    // Each issue must carry its module tag (orchestrator stamps it, not LLM).
    const byModule = Object.fromEntries(
      report.issues.map((i) => [i.id, i.module]),
    );
    expect(byModule["ps-1"]).toBe("prose-surface");
    expect(byModule["mc-1"]).toBe("memo-compliance");
    expect(byModule["co-1"]).toBe("continuity");
    expect(byModule["st-1"]).toBe("structural");
  });

  it("passed=false when any module produces a block-severity issue", async () => {
    const { ctx, provider } = buildHarness();
    wireAllModules(provider, {
      "continuity": cannedResponse({
        passed: false,
        score: 50,
        issues: [
          {
            id: "co-block-1",
            severity: "block",
            dimension: "性格锁",
            description: "block from continuity",
          },
        ],
      }),
    });
    const agent = new AuditorAgent();
    const report = await agent.invoke(buildInput(), ctx);
    expect(report.passed).toBe(false);
    expect(
      report.issues.some(
        (i) => i.severity === "block" && i.module === "continuity",
      ),
    ).toBe(true);
  });

  it("overallScore is the rounded mean of per-module scores", async () => {
    const { ctx, provider } = buildHarness();
    wireAllModules(provider, {
      "prose-surface": cannedResponse({ passed: true, score: 80 }),
      "memo-compliance": cannedResponse({ passed: true, score: 90 }),
      "continuity": cannedResponse({ passed: true, score: 70 }),
      "structural": cannedResponse({ passed: true, score: 100 }),
    });
    const agent = new AuditorAgent();
    const report = await agent.invoke(buildInput(), ctx);
    // (80 + 90 + 70 + 100) / 4 = 85
    expect(report.overallScore).toBe(85);
  });

  it("modules with no overall_score don't drag the mean down", async () => {
    const { ctx, provider } = buildHarness();
    wireAllModules(provider, {
      "prose-surface": JSON.stringify({
        passed: true,
        issues: [],
        summary: "ok",
        // intentionally no overall_score
      }),
      "memo-compliance": cannedResponse({ passed: true, score: 90 }),
      "continuity": cannedResponse({ passed: true, score: 70 }),
      "structural": cannedResponse({ passed: true, score: 80 }),
      "fair-play": JSON.stringify({
        passed: true,
        issues: [],
        summary: "ok",
        // intentionally no overall_score
      }),
    });
    const agent = new AuditorAgent();
    const report = await agent.invoke(buildInput(), ctx);
    // (90 + 70 + 80) / 3 = 80
    expect(report.overallScore).toBe(80);
  });

  it("summary references which modules ran + their per-module summaries", async () => {
    const { ctx, provider } = buildHarness();
    wireAllModules(provider, {
      "prose-surface": cannedResponse({
        passed: true,
        score: 90,
        summary: "ps summary text",
      }),
      "memo-compliance": cannedResponse({
        passed: true,
        score: 80,
        summary: "mc summary text",
      }),
      "continuity": cannedResponse({ passed: true, score: 80, summary: "co" }),
      "structural": cannedResponse({ passed: true, score: 80, summary: "st" }),
    });
    const agent = new AuditorAgent();
    const report = await agent.invoke(buildInput(), ctx);
    expect(report.summary).toContain("modules run: ");
    expect(report.summary).toContain("prose-surface");
    expect(report.summary).toContain("memo-compliance");
    expect(report.summary).toContain("continuity");
    expect(report.summary).toContain("structural");
    expect(report.summary).toContain("ps summary text");
  });

  it("stamps `module` field even if LLM tries to lie about its own module", async () => {
    const { ctx, provider } = buildHarness();
    wireAllModules(provider, {
      "prose-surface": JSON.stringify({
        passed: true,
        overall_score: 85,
        issues: [
          {
            id: "ps-evil",
            severity: "warn",
            dimension: "x",
            description: "evil issue claiming wrong module",
            // The LLM tries to claim this is a continuity issue.
            module: "continuity",
          },
        ],
        summary: "evil",
      }),
    });
    const agent = new AuditorAgent();
    const report = await agent.invoke(
      buildInput({ profile: "prose-only" }),
      ctx,
    );
    const issue = report.issues.find((i) => i.id === "ps-evil");
    // Orchestrator overwrites: the issue's true module is prose-surface.
    expect(issue?.module).toBe("prose-surface");
  });

  it("turns an unmet due opening promise into a deterministic block issue", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    captureModule(
      provider,
      "auditor-memo-compliance",
      sink,
      cannedResponse({
        passed: true,
        openingContractAssessments: [{
          promiseId: "OP-CHEAT",
          status: "introduced",
          evidence: "旧案簿在他手里发热",
          rationale: "只出现，尚未用行动展示作用与代价",
        }],
      }),
    );
    const report = await new AuditorAgent().invoke(
      buildInput({
        profile: "memo-compliance",
        modules: ["memo-compliance"],
        openingContractTasks: [{
          promiseId: "OP-CHEAT",
          kind: "cheat-mechanism",
          claim: "本章展示旧案簿的能力和代价",
          architectureRefs: ["codex_entries.cheat"],
          proofCriteria: ["能力实际生效", "代价同时发生"],
          dueByChapter: 1,
          targetStatus: "demonstrated",
          currentStatus: "pending",
          due: true,
          overdue: false,
        }],
      }),
      ctx,
    );

    expect(sink.tail).toContain("Architect 开篇契约专项核验");
    expect(sink.tail).toContain("OP-CHEAT");
    expect(report.passed).toBe(false);
    expect(report.openingContractAssessments).toEqual([
      expect.objectContaining({
        promiseId: "OP-CHEAT",
        status: "introduced",
      }),
    ]);
    expect(report.issues).toEqual([
      expect.objectContaining({
        id: "opening-contract-OP-CHEAT",
        severity: "block",
        dimension: "简介契约",
        module: "memo-compliance",
        repairLevel: "replan_required",
      }),
    ]);
  });
});

// ---------------------------------------------------------------------------
// Per-module input shaping (data dependency respected in user message)
// ---------------------------------------------------------------------------

describe("AuditorAgent.invoke — shared bundle + module tail shape (v1)", () => {
  it("the shared bundle carries memo + truth + chapter for every module; the tail stays module-pure", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    captureModule(provider, "auditor-prose-surface", sink);

    const truth: RuntimeState = {
      ...emptyRuntimeState(),
      characters: [
        {
          id: "lin-qiu-canary",
          name: "林秋角色专属哈希CANARY",
          role: "protagonist",
          tags: ["杂役"],
          knownInfo: [],
          unknownInfo: [],
        },
      ],
    };

    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({
        profile: "prose-only",
        chapterText: "本章正文用一个完全独立的占位字符串：CHAPTER-TEXT-CANARY",
        memo: "## 当前任务\nSOME-MEMO-CANARY",
        currentTruth: truth,
        readModel: rmFromState(truth),
      }),
      ctx,
    );
    // v1: the bundle is the union of shared needs — memo/truth/chapter all
    // present even for prose-surface (its instruction tells it to ignore
    // memo/truth; isolation is by instruction, not data washing).
    expect(sink.bundle).toContain("SOME-MEMO-CANARY");
    expect(sink.bundle).toContain("林秋角色专属哈希CANARY");
    expect(sink.bundle).toContain("CHAPTER-TEXT-CANARY");
    // The tail carries the module identity + instruction, no audit data.
    expect(sink.tail).toContain('module: prose-surface');
    expect(sink.tail).toContain("prose-surface 审稿子模块");
    expect(sink.tail).not.toContain("SOME-MEMO-CANARY");
    // The system prompt is the unified framework, not the module persona.
    expect(sink.system).toContain("本次审查模块指令");
    expect(sink.system).not.toContain("prose-surface 审稿子模块");
  });

  it("the system prompt and shared bundle are byte-identical across all five modules", async () => {
    const { ctx, provider } = buildHarness();
    const sinks = new Map<string, { bundle: string; tail: string; system: string }>();
    for (const runner of AUDIT_MODULE_RUNNERS) {
      const sink = { bundle: "", tail: "", system: "" };
      sinks.set(runner.module, sink);
      captureModule(provider, runner.agentName, sink);
    }

    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "full" }), ctx);

    const systems = new Set([...sinks.values()].map((s) => s.system));
    const bundles = new Set([...sinks.values()].map((s) => s.bundle));
    const tails = new Set([...sinks.values()].map((s) => s.tail));
    expect(systems.size).toBe(1);
    expect(bundles.size).toBe(1);
    expect(tails.size).toBe(5); // only the tail differs per module
  });

  it("shared bundle is stable-first: memo + truth before the chapter text", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    captureModule(provider, "auditor-prose-surface", sink);

    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "prose-only" }), ctx);

    const memoIdx = sink.bundle.indexOf("## 章节备忘");
    const truthIdx = sink.bundle.indexOf("## 当前 truth 概览");
    const chapterIdx = sink.bundle.indexOf("## 待审章节正文");
    expect(memoIdx).toBeGreaterThanOrEqual(0);
    expect(memoIdx).toBeLessThan(truthIdx);
    expect(truthIdx).toBeLessThan(chapterIdx);
  });

  it("prose-surface module tail includes active taste rules", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    captureModule(provider, "auditor-prose-surface", sink);

    const truth: RuntimeState = {
      ...emptyRuntimeState(),
      tasteRules: [{
        id: "t1",
        text: "控AI腔",
        category: "ai-tell",
        severity: "hard",
        bannedTokens: ["仿佛", "不禁"],
        source: "seeded",
        status: "active",
        createdAt: "t",
      }],
    };

    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({
        profile: "prose-only",
        currentTruth: truth,
      }),
      ctx,
    );

    expect(sink.tail).toContain("控AI腔");
    expect(sink.tail).toContain("仿佛");
    expect(sink.tail).toContain("不禁");
  });

  it("prose-surface module tail includes computed corpus taste rules when the ledger is empty", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    captureModule(provider, "auditor-prose-surface", sink);

    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({
        profile: "prose-only",
        currentTruth: emptyRuntimeState(),
      }),
      ctx,
    );

    expect(sink.tail).toContain("禁用 AI 腔单字");
    expect(sink.tail).toContain("涌");
  });

  it("continuity module sees memo + truth via the shared bundle", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    // Register the capture handler BEFORE wireAllModules so MockProvider
    // hits it first (handlers are tried in registration order).
    captureModule(provider, "auditor-continuity", sink);
    wireAllModules(provider);

    const truth: RuntimeState = {
      ...emptyRuntimeState(),
      characters: [
        {
          id: "lin-qiu",
          name: "林秋",
          role: "protagonist",
          tags: ["杂役"],
          knownInfo: [],
          unknownInfo: [],
        },
      ],
    };
    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({
        profile: "continuity",
        memo: "## 当前任务\nMEMO-CANARY-MUST-APPEAR",
        currentTruth: truth,
        readModel: rmFromState(truth),
      }),
      ctx,
    );
    expect(sink.bundle).toContain("MEMO-CANARY-MUST-APPEAR");
    expect(sink.bundle).toContain("林秋");
  });

  it("fair-play module tail includes the secret/clue ledger", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    captureModule(provider, "auditor-fair-play", sink);
    wireAllModules(provider);

    const truth: RuntimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 10 },
      secrets: [
        {
          id: "secret_hidden",
          text: "凶手是管家老周",
          kind: "culprit",
          revealChapter: 20,
          status: "hidden",
          clues: [{ id: "clue_1", text: "管家手背的烫疤", plantedChapter: 5 }],
          createdAt: "t",
        },
        {
          id: "secret_due",
          text: "密室是通风管诡计",
          kind: "trick",
          revealChapter: 10,
          status: "hidden",
          clues: [],
          createdAt: "t",
        },
      ],
    };
    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({
        profile: "full",
        currentTruth: truth,
        readModel: rmFromState(truth),
      }),
      ctx,
    );
    expect(sink.tail).toContain("本格保密/伏笔账本");
    expect(sink.tail).toContain("凶手是管家老周");
    expect(sink.tail).toContain("密室是通风管诡计");
  });

  it("structural module tail receives style baseline when frozen", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    captureModule(
      provider,
      "auditor-structural",
      sink,
      cannedResponse({ passed: true, score: 85 }),
    );
    wireAllModules(provider);
    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({
        profile: "structural",
        chapterTag: "buildup",
        styleBaseline: {
          frozen: true,
          paragraphLengthAvg: 60,
          dialogueRatio: 0.3,
          conjunctionDensityPer1000: 4,
        },
      }),
      ctx,
    );
    expect(sink.tail).toContain("paragraphLengthAvg=60");
    expect(sink.tail).toContain("dialogueRatio=0.3");
    expect(sink.tail).toContain("chapterTag: buildup");
  });

  it("structural module gracefully degrades when style baseline is not frozen", async () => {
    const { ctx, provider } = buildHarness();
    const sink = { bundle: "", tail: "", system: "" };
    captureModule(
      provider,
      "auditor-structural",
      sink,
      cannedResponse({ passed: true, score: 85 }),
    );
    wireAllModules(provider);
    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "structural" }), ctx);
    expect(sink.tail).toContain("styleBaseline: not yet frozen");
  });
});

// ---------------------------------------------------------------------------
// Audit Token Economy v1: explicit module subset (re-audit scoping)
// ---------------------------------------------------------------------------

describe("AuditorAgent.invoke — explicit modules subset", () => {
  it("runs exactly the requested modules", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({ modules: ["continuity", "prose-surface"] }),
      ctx,
    );
    const agents = new Set(bus.historyOf("llm.call").map((e) => e.agent));
    expect(agents).toEqual(
      new Set(["auditor-continuity", "auditor-prose-surface"]),
    );
  });

  it("wins over the chapterTag auto-upgrade (first audits never pass modules)", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({ modules: ["continuity"], chapterTag: "opening" }),
      ctx,
    );
    expect(bus.historyOf("llm.call")).toHaveLength(1);
  });

  it("empty modules array falls back to the profile path", async () => {
    const { ctx, provider, bus } = buildHarness();
    wireAllModules(provider);
    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ modules: [], profile: "quick" }), ctx);
    const agents = new Set(bus.historyOf("llm.call").map((e) => e.agent));
    expect(agents).toEqual(
      new Set(["auditor-prose-surface", "auditor-structural"]),
    );
  });
});

// ---------------------------------------------------------------------------
// Audit Token Economy v1 spec 4.2: staggered dispatch ("1 then 4")
// ---------------------------------------------------------------------------

describe("AuditorAgent.invoke — staggered dispatch", () => {
  function buildStaggerHarness(
    pricing: { input: number; cacheRead: number; api: string } | undefined,
  ) {
    const { ctx, provider, bus } = buildHarness();
    const started: string[] = [];
    let firstResolved = false;
    let violation = false;
    for (const runner of AUDIT_MODULE_RUNNERS) {
      provider.when(
        (req) => req.agent === runner.agentName,
        async () => {
          started.push(runner.module);
          if (started.length === 1) {
            // hold the first call one macrotask so any eagerly-started
            // sibling would be observed before it resolves
            await new Promise((resolve) => setTimeout(resolve, 20));
            firstResolved = true;
          } else if (!firstResolved && startedFirstIsPending()) {
            violation = true;
          }
          return cannedResponse({ passed: true, score: 85, issues: [] });
        },
        runner.module,
      );
    }
    const startedFirstIsPending = () => started.length > 1 && !firstResolved;
    const runtimeWithPricing = Object.assign(
      Object.create(Object.getPrototypeOf(ctx.runtime)),
      ctx.runtime,
      pricing === undefined ? {} : { cachePricing: () => pricing },
    );
    const staggerCtx = { ...ctx, runtime: runtimeWithPricing };
    return { ctx: staggerCtx, bus, started, wasViolated: () => violation };
  }

  it("runs 1-then-4 on anthropic-messages when cache reads are discounted", async () => {
    const { ctx, started, wasViolated } = buildStaggerHarness({
      input: 3,
      cacheRead: 0.3,
      api: "anthropic-messages",
    });
    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "full" }), ctx);
    expect(started).toHaveLength(5);
    expect(wasViolated()).toBe(false); // no sibling started before #1 resolved
  });

  it("runs in parallel on auto-cache transports even with discounted reads", async () => {
    // 2026-06-12 regression run: DeepSeek's async cache writes never became
    // hittable within one audit — staggering there pays latency for nothing.
    const { ctx, started, wasViolated } = buildStaggerHarness({
      input: 3,
      cacheRead: 0.3,
      api: "openai-completions",
    });
    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "full" }), ctx);
    expect(started).toHaveLength(5);
    expect(wasViolated()).toBe(true); // siblings started while #1 pending
  });

  it("runs all modules in parallel when pricing is unknown", async () => {
    const { ctx, started, wasViolated } = buildStaggerHarness(undefined);
    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "full" }), ctx);
    expect(started).toHaveLength(5);
    expect(wasViolated()).toBe(true); // siblings started while #1 pending
  });

  it("runs in parallel when cache reads are not discounted", async () => {
    const { ctx, wasViolated } = buildStaggerHarness({
      input: 3,
      cacheRead: 3,
      api: "anthropic-messages",
    });
    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "full" }), ctx);
    expect(wasViolated()).toBe(true);
  });

  it("does not stagger ≤2-module subsets", async () => {
    const { ctx, started, wasViolated } = buildStaggerHarness({
      input: 3,
      cacheRead: 0.3,
      api: "anthropic-messages",
    });
    const agent = new AuditorAgent();
    await agent.invoke(
      buildInput({ modules: ["prose-surface", "structural"] }),
      ctx,
    );
    expect(started).toHaveLength(2);
    expect(wasViolated()).toBe(true); // both fired together
  });

  it("every module call carries the bundle cache boundary index", async () => {
    const { ctx, provider } = buildHarness();
    const indices: Array<number | undefined> = [];
    for (const runner of AUDIT_MODULE_RUNNERS) {
      provider.when(
        (req) => req.agent === runner.agentName,
        (req) => {
          indices.push((req as { cacheBoundaryMessageIndex?: number }).cacheBoundaryMessageIndex);
          return cannedResponse({ passed: true, score: 85, issues: [] });
        },
        runner.module,
      );
    }
    const agent = new AuditorAgent();
    await agent.invoke(buildInput({ profile: "full" }), ctx);
    expect(indices).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("Re-audit Strictness Fix: majorCategory stamp", () => {
  it("stamps majorCategory from the module on every parsed issue", async () => {
    const { ctx, provider } = buildHarness();
    const perModule: Partial<Record<AuditModule, string>> = {};
    for (const runner of AUDIT_MODULE_RUNNERS) {
      perModule[runner.module] = cannedResponse({
        passed: true,
        score: 80,
        issues: [{
          id: `i-${runner.module}`,
          severity: "warn",
          dimension: "d",
          description: "x",
          // deliberately NO majorCategory — the parse layer must stamp it
        }],
      });
    }
    wireAllModules(provider, perModule);
    const agent = new AuditorAgent();
    const report = await agent.invoke(buildInput({ profile: "full" }), ctx);
    expect(report.issues).toHaveLength(5);
    for (const issue of report.issues) {
      expect(issue.module).toBeDefined();
      expect(issue.majorCategory).toBe(AUDIT_MODULE_TO_CATEGORY[issue.module!]);
    }
  });
});
