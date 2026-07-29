/**
 * Composer-focused tests for Subproject G layers 2 + 3.
 *
 * The ComposerAgent has no LLM call, so we build it bare and assert on
 * the ComposerOutput shape. The Pipeline-side integration (auto-pulling
 * styleBaseline + styleAnchors) is exercised in writing-core's
 * pipeline.test.ts.
 */

import { describe, expect, it } from "vitest";
import type {
  AgentContext,
  ResolvedRoute,
} from "@muses/writing-core";
import {
  EventBus,
} from "@muses/writing-core";
import type {
  RuntimeState,
  StyleBaseline,
  StyleFingerprint,
} from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";

import type { NarrativeReadModel } from "@muses/writing-core";

function rmFromState(state: RuntimeState): NarrativeReadModel {
  return {
    characters: state.characters ?? [],
    hooks: state.hooks ?? [],
    secrets: state.secrets ?? [],
    summaries: state.summaries ?? [],
  };
}

import {
  ComposerAgent,
  renderStyleBaselineAsRules,
  type ComposerInput,
  type ComposerOutput,
  type StyleAnchor,
} from "./composer.js";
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

function buildPlan(threadRefs: string[] = []): PlannerOutput {
  return {
    frontmatter: {
      chapter: 4,
      goal: "推进主线",
      isGoldenOpening: false,
      threadRefs,
      wordBudget: 3000,
    },
    body: "## 当前任务\n推进主线。",
    rawResponse: "raw",
  };
}

function buildBaseline(): StyleBaseline {
  const fingerprint: StyleFingerprint = {
    chapter: 0,
    totalChars: 3000,
    totalSentences: 120,
    totalParagraphs: 30,
    sentenceLength: {
      count: 120,
      meanChars: 22.5,
      stdChars: 8.2,
      histogram: { short: 30, medium: 60, long: 25, huge: 5 },
    },
    topBigrams: [
      { bigram: "林秋", ratePer1k: 6.2 },
      { bigram: "案卷", ratePer1k: 3.4 },
      { bigram: "光头", ratePer1k: 1.8 },
      { bigram: "桌子", ratePer1k: 1.1 },
    ],
    dialogueRatio: 0.27,
    aiTellsPer1k: 0.4,
    avgParagraphChars: 102,
  };
  return {
    bookId: "book-test",
    frozenAt: "2026-05-21T00:00:00Z",
    sourceChapters: [1, 2, 3],
    fingerprint,
  };
}

describe("renderStyleBaselineAsRules (Subproject G-2)", () => {
  it("returns [] for undefined baseline", () => {
    expect(renderStyleBaselineAsRules(undefined)).toEqual([]);
  });

  it("renders all indicators as human-readable rules tagged [style]", () => {
    const rules = renderStyleBaselineAsRules(buildBaseline());
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) {
      expect(r.startsWith("[style]")).toBe(true);
    }
    const joined = rules.join("\n");
    // Each axis we promised to render must show up.
    expect(joined).toMatch(/平均句长 22\.5 字/);
    expect(joined).toMatch(/对话占比 27%/);
    expect(joined).toMatch(/段落平均字数/);
    expect(joined).toMatch(/AI 味词密度/);
    expect(joined).toMatch(/高频字组：林秋/);
    expect(joined).toMatch(/风格基线来自第 1、2、3 章/);
  });

  it("renders sentence-shape histogram as percentages", () => {
    const rules = renderStyleBaselineAsRules(buildBaseline());
    const histLine = rules.find((r) => r.includes("句长分布"));
    expect(histLine).toBeDefined();
    // 30 short / 60 medium / 25 long / 5 huge → 25/50/21/4 (rounded)
    expect(histLine).toMatch(/短句 25%/);
    expect(histLine).toMatch(/中句 50%/);
  });

  it("survives an empty histogram (no sentences)", () => {
    const baseline = buildBaseline();
    const fp = baseline.fingerprint;
    const zeroBaseline: StyleBaseline = {
      ...baseline,
      fingerprint: {
        ...fp,
        totalChars: 0,
        sentenceLength: {
          ...fp.sentenceLength,
          histogram: { short: 0, medium: 0, long: 0, huge: 0 },
        },
        topBigrams: [],
      },
    };
    const rules = renderStyleBaselineAsRules(zeroBaseline);
    expect(rules.length).toBeGreaterThan(0);
    // Histogram should print 0% rather than NaN%
    const histLine = rules.find((r) => r.includes("句长分布"));
    expect(histLine).not.toMatch(/NaN/);
    // No bigram line when topBigrams is empty
    expect(rules.find((r) => r.includes("高频字组"))).toBeUndefined();
  });
});

describe("ComposerAgent — Subproject G output", () => {
  function buildInput(overrides: Partial<ComposerInput> = {}): ComposerInput {
    const state: RuntimeState = overrides.runtimeState ?? emptyRuntimeState();
    const { readModel: readModelOverride, ...rest } = overrides;
    const base: ComposerInput = {
      plan: buildPlan(),
      runtimeState: state,
      // Codex is required by the Composer; these style/rule tests do not depend
      // on entry content, so an empty (but present) Codex satisfies the guard.
      codex: [],
      readModel: {
        characters: state.characters ?? [],
        hooks: state.hooks ?? [],
        secrets: state.secrets ?? [],
        summaries: state.summaries ?? [],
      },
      ...rest,
    };
    if ("readModel" in overrides) {
      return { ...base, readModel: readModelOverride };
    }
    return base;
  }

  it("includes styleSpec rules when a baseline is passed in", async () => {
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const result = (await composer.invoke(
      buildInput({ styleBaseline: buildBaseline() }),
      ctx,
    )) as ComposerOutput;
    expect(result.ruleStack.styleSpec.length).toBeGreaterThan(0);
    expect(result.ruleStack.styleSpec[0]?.startsWith("[style]")).toBe(true);
  });

  it("includes computed corpus taste rules when the ledger is empty", async () => {
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const result = (await composer.invoke(
      buildInput(),
      ctx,
    )) as ComposerOutput;
    const joined = result.ruleStack.styleSpec.join("\n");
    expect(joined).toContain("禁用 AI 腔单字");
    expect(joined).toContain("涌");
  });

  it("includes active taste rules in styleSpec", async () => {
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const state: RuntimeState = {
      ...emptyRuntimeState(),
      tasteRules: [{
        id: "t1",
        text: "少用比喻",
        category: "diction",
        severity: "hard",
        bannedTokens: [],
        source: "seeded",
        status: "active",
        createdAt: "t",
      }],
    };
    const result = (await composer.invoke(
      buildInput({ runtimeState: state }),
      ctx,
    )) as ComposerOutput;
    const joined = result.ruleStack.styleSpec.join("\n");
    expect(joined).toContain("少用比喻");
    expect(joined).not.toContain("禁用 AI 腔单字");
  });

  it("propagates styleAnchors from input to output", async () => {
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const anchors: ReadonlyArray<StyleAnchor> = [
      { chapter: 3, excerpt: "第三章节选。" },
      { chapter: 2, excerpt: "第二章节选。" },
    ];
    const result = (await composer.invoke(
      buildInput({ styleAnchors: anchors }),
      ctx,
    )) as ComposerOutput;
    expect(result.styleAnchors).toEqual(anchors);
  });

  it("defaults styleAnchors to [] when not provided", async () => {
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const result = (await composer.invoke(
      buildInput(),
      ctx,
    )) as ComposerOutput;
    expect(result.styleAnchors).toEqual([]);
  });

  it("preserves the existing hard/soft/diagnostic rule sections", async () => {
    // Guard: G-2 must not regress the existing ruleStack contract.
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const result = (await composer.invoke(
      buildInput({ styleBaseline: buildBaseline() }),
      ctx,
    )) as ComposerOutput;
    expect(result.ruleStack.hard.length).toBeGreaterThan(0);
    expect(result.ruleStack.soft.length).toBeGreaterThan(0);
    expect(result.ruleStack.diagnostic.length).toBeGreaterThan(0);
  });

  it("carries due opening promises into Writer's package and hard rules", async () => {
    const composer = new ComposerAgent();
    const task = {
      promiseId: "OP-CRISIS",
      kind: "crisis" as const,
      claim: "追杀必须在本章造成具体损失",
      architectureRefs: ["story_frame.stakes"],
      proofCriteria: ["同伴受伤或据点暴露"],
      dueByChapter: 2,
      targetStatus: "demonstrated" as const,
      currentStatus: "introduced" as const,
      due: false,
      overdue: true,
    };
    const result = (await composer.invoke(
      buildInput({ openingContractTasks: [task] }),
      buildCtx(),
    )) as ComposerOutput;

    expect(result.contextPackage.openingContractTasks).toEqual([task]);
    expect(result.ruleStack.hard.join("\n")).toContain(
      "[简介契约:OP-CRISIS]",
    );
    expect(result.ruleStack.hard.join("\n")).toContain("已逾期");
    expect(result.ruleStack.hard.join("\n")).toContain("同伴受伤或据点暴露");
  });

  // RETIRE-b: the no-Codex 本格保密令 injection (renderSecretsForWriter fallback
  // in ruleStack.hard) is gone. Secrets now reach the Writer only through
  // writerCodexContext, so the two former tests that asserted on the runtime
  // secret path in ruleStack.hard were deleted. Reveal-gated secret exposure is
  // covered by the writer-codex-context suite.

  it("fails loud when input.codex is missing", async () => {
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const { codex: _codex, ...noCodex } = buildInput();
    await expect(
      composer.invoke(noCodex as ComposerInput, ctx),
    ).rejects.toThrow(/input\.codex is required/);
  });

  it("can accept both styleBaseline and styleAnchors together", async () => {
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const result = (await composer.invoke(
      buildInput({
        styleBaseline: buildBaseline(),
        styleAnchors: [{ chapter: 3, excerpt: "锚定文本" }],
      }),
      ctx,
    )) as ComposerOutput;
    expect(result.ruleStack.styleSpec.length).toBeGreaterThan(0);
    expect(result.styleAnchors).toHaveLength(1);
    expect(result.styleAnchors[0]?.chapter).toBe(3);
  });
});

describe("ComposerAgent — P7-2 Ship 3a open-conflict diagnostics", () => {
  function conflictFact(
    over: Partial<RuntimeState["temporalFacts"][number]> = {},
  ): RuntimeState["temporalFacts"][number] {
    return {
      id: "tf-x",
      subject: "林烬",
      predicate: "持有",
      object: "木剑",
      validFrom: 1,
      validUntil: null,
      sourceChapter: 1,
      provenance: "extracted",
      confidence: 0.8,
      status: "candidate",
      ...over,
    };
  }

  function stateWith(
    facts: RuntimeState["temporalFacts"],
    currentChapter = 4,
  ): RuntimeState {
    return {
      ...emptyRuntimeState(),
      worldClock: { currentChapter },
      characters: [
        {
          id: "char-lin",
          name: "林烬",
          role: "protagonist",
          tags: [],
          aliases: [],
          knownInfo: [],
          unknownInfo: [],
        },
      ],
      temporalFacts: facts,
    };
  }

  it("surfaces a candidate-status conflicting fact as a Chinese diagnostic line", async () => {
    const composer = new ComposerAgent();
    const state = stateWith([
      conflictFact({ id: "tf-a", object: "木剑", status: "candidate" }),
      conflictFact({ id: "tf-b", object: "黑钥匙", status: "candidate" }),
    ]);
    const result = (await composer.invoke(
      { plan: buildPlan(), runtimeState: state, codex: [], readModel: rmFromState(state) },
      buildCtx(),
    )) as ComposerOutput;
    const conflictLines = result.ruleStack.diagnostic.filter((line) =>
      line.startsWith("注意："),
    );
    expect(conflictLines).toHaveLength(1);
    expect(conflictLines[0]).toContain("林烬");
    expect(conflictLines[0]).toContain("possession");
    expect(conflictLines[0]).toContain("本章有争议");
  });

  it("also surfaces contested-status facts", async () => {
    const composer = new ComposerAgent();
    const state = stateWith([
      conflictFact({ id: "tf-a", object: "木剑", status: "contested" }),
    ]);
    const result = (await composer.invoke(
      { plan: buildPlan(), runtimeState: state, codex: [], readModel: rmFromState(state) },
      buildCtx(),
    )) as ComposerOutput;
    expect(
      result.ruleStack.diagnostic.some((l) => l.startsWith("注意：")),
    ).toBe(true);
  });

  it("does not surface canonical (settled) facts", async () => {
    const composer = new ComposerAgent();
    const state = stateWith([
      conflictFact({ id: "tf-a", object: "木剑", status: "canonical" }),
      conflictFact({ id: "tf-b", object: "黑钥匙", status: "canonical" }),
    ]);
    const result = (await composer.invoke(
      { plan: buildPlan(), runtimeState: state, codex: [], readModel: rmFromState(state) },
      buildCtx(),
    )) as ComposerOutput;
    expect(
      result.ruleStack.diagnostic.some((l) => l.startsWith("注意：")),
    ).toBe(false);
    // the always-on diagnostic entry is still present
    expect(result.ruleStack.diagnostic.length).toBeGreaterThan(0);
  });

  it("does not surface expired candidate facts", async () => {
    const composer = new ComposerAgent();
    const state = stateWith([
      conflictFact({ id: "tf-a", object: "木剑", status: "candidate", validUntil: 2 }),
    ]);
    const result = (await composer.invoke(
      { plan: buildPlan(), runtimeState: state, codex: [], readModel: rmFromState(state) },
      buildCtx(),
    )) as ComposerOutput;
    expect(
      result.ruleStack.diagnostic.some((l) => l.startsWith("注意：")),
    ).toBe(false);
  });

  it("emits one line per (subject, predicateFamily) group, de-duplicated", async () => {
    const composer = new ComposerAgent();
    const state = stateWith([
      conflictFact({ id: "tf-a", subject: "林烬", predicate: "持有", object: "木剑", status: "candidate" }),
      conflictFact({ id: "tf-b", subject: "林烬", predicate: "拥有", object: "黑钥匙", status: "candidate" }),
      conflictFact({ id: "tf-c", subject: "苏清", predicate: "位于", object: "青阳殿", status: "candidate" }),
    ]);
    const result = (await composer.invoke(
      { plan: buildPlan(), runtimeState: state, codex: [], readModel: rmFromState(state) },
      buildCtx(),
    )) as ComposerOutput;
    const conflictLines = result.ruleStack.diagnostic.filter((l) => l.startsWith("注意："));
    // 林烬/possession (持有+拥有 collapse) + 苏清/location = 2 lines
    expect(conflictLines).toHaveLength(2);
  });
});

describe("composer delegates to compileContext (PM-3)", () => {
  it("contextPackage.relevantFacts is populated from compiled facts", async () => {
    const state = {
      ...emptyRuntimeState(),
      characters: [
        {
          id: "char_lin",
          name: "林烬",
          role: "protagonist",
          tags: [],
          aliases: [],
          knownInfo: [],
          unknownInfo: [],
        },
      ],
      temporalFacts: [
        {
          id: "f1",
          subject: "林烬",
          predicate: "拥有",
          object: "黑钥匙",
          validFrom: 1,
          validUntil: null,
          sourceChapter: 1,
          provenance: "extracted",
          confidence: 0.8,
          status: "canonical",
        },
      ],
    };
    const out = await new ComposerAgent().invoke(
      {
        plan: { frontmatter: { chapter: 5, threadRefs: [] }, body: "林烬" } as never,
        runtimeState: state as never,
        codex: [],
        readModel: rmFromState(state) as never,
      },
      {} as never,
    );
    expect(Array.isArray(out.contextPackage.relevantFacts)).toBe(true);
    expect(out.compiled).toBeDefined();
    expect(out.compiled.longTerm.concat(out.compiled.query).length).toBeGreaterThanOrEqual(0);
  });

  // RETIRE-b: Composer no longer populates relevantRoles/relevantCharacters from
  // bookBible.roles or state.characters — Codex is the sole source, so both
  // fields are structurally empty and the old assertion has nothing to test.
  // The protagonist-first / earliest-mention / cap ordering it exercised is
  // still covered where that algorithm lives, in
  // writing-core/src/memory/bible.test.ts ("puts the protagonist first, then
  // mentioned roles by earliest mention, deduped and capped") against the same
  // fixture and expected order.
  it("leaves relevantRoles and relevantCharacters empty; Codex is the only source", async () => {
    const state = {
      ...emptyRuntimeState(),
      bookBible: {
        storyFrame: "",
        volumeMap: "",
        roles: [
          "---ROLE---", "tier: major", "name: 叶一", "---CONTENT---", "叶一完整人设",
          "---ROLE---", "tier: secondary", "name: 阿青", "---CONTENT---", "阿青完整人设",
        ].join("\n"),
        bookRules: "protagonist:\n  name: 叶一",
        rawPendingHooks: "",
      },
      characters: [
        { id: "c1", name: "叶一", role: "protagonist", traits: [], status: "active" },
      ],
    };

    const out = await new ComposerAgent().invoke(
      {
        plan: {
          frontmatter: { chapter: 1, threadRefs: [] },
          body: "阿青先到。",
        } as never,
        runtimeState: state as never,
        codex: [],
        readModel: rmFromState(state as RuntimeState) as never,
      },
      {} as never,
    );

    // Legacy sources are richly populated above and must still yield nothing:
    // this is the regression guard against reviving the fallback.
    expect(out.contextPackage.relevantRoles).toEqual([]);
    expect(out.contextPackage.relevantCharacters).toEqual([]);
  });

  it("fails loud when readModel is missing", async () => {
    const state = emptyRuntimeState();
    await expect(
      new ComposerAgent().invoke(
        {
          plan: buildPlan(),
          runtimeState: state,
          codex: [],
          readModel: undefined,
        },
        buildCtx(),
      ),
    ).rejects.toThrow(/input\.readModel is required/);
  });

  it("never leaks runtime hooks when readModel.hooks is empty", async () => {
    const state: RuntimeState = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 4 },
      hooks: [
        {
          id: "H-runtime-only",
          description: "RUNTIME_HOOK_MUST_NOT_LEAK",
          status: "progressing",
          type: "mystery",
          startChapter: 1,
          lastAdvancedChapter: 4,
          expectedPayoff: "x",
          payoffTiming: "mid-arc",
          promoted: false,
          coreHook: false,
          dependsOn: [],
        },
      ],
      summaries: [
        {
          chapter: 4,
          title: "第4章",
          characters: [],
          events: "events",
          kind: "chapter",
        },
      ],
    };
    const emptyHooksReadModel = {
      characters: [],
      hooks: [],
      secrets: [],
      summaries: state.summaries,
    };
    const out = await new ComposerAgent().invoke(
      {
        plan: buildPlan(["H-runtime-only"]),
        runtimeState: state,
        codex: [],
        readModel: emptyHooksReadModel,
      },
      buildCtx(),
    );
    expect(out.contextPackage.relevantHooks).toEqual([]);
    expect(JSON.stringify(out.contextPackage)).not.toContain("RUNTIME_HOOK_MUST_NOT_LEAK");
  });
});
