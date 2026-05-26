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
  InstrumentedLLMClient,
  MockProvider,
  StandaloneSubagentClient,
  MockAgentRuntime,
} from "@muses/writing-core";
import type {
  RuntimeState,
  StyleBaseline,
  StyleFingerprint,
} from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import {
  ComposerAgent,
  renderStyleBaselineAsRules,
  type ComposerInput,
  type ComposerOutput,
  type StyleAnchor,
} from "./composer.js";
import type { PlannerOutput } from "./planner.js";

function buildCtx(): AgentContext {
  const bus = new EventBus();
  const provider = new MockProvider();
  const llm = new InstrumentedLLMClient(provider, bus);
  const subagent = new StandaloneSubagentClient(llm);
  const route: ResolvedRoute = {
    provider: "mock",
    model: "mock-sonnet",
    temperature: 0.5,
    matched: true,
  };
  // Bridge runtime through InstrumentedLLMClient so the llm.call + degradation
  // bus events still fire for tests that assert on bus history.
  const runtime = new MockAgentRuntime().setDefault(async (req) => {
    const messages = req.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const response = await llm.chat({
      agent: req.agent as any,
      stage: req.stage as any,
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      messages,
      route: req.route,
      ...(req.signal ? { signal: req.signal } : {}),
    });
    return {
      content: response.content,
      sessionId: req.sessionId ?? "session-mock",
      ...(response.usage
        ? { tokens: { prompt: response.usage.prompt, completion: response.usage.completion } }
        : {}),
    };
  });
  return {
    subagent,
    runtime,
    llm,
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
    const state: RuntimeState = emptyRuntimeState();
    return {
      plan: buildPlan(),
      runtimeState: state,
      ...overrides,
    };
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

  it("returns empty styleSpec when no baseline is passed (back-compat)", async () => {
    const composer = new ComposerAgent();
    const ctx = buildCtx();
    const result = (await composer.invoke(
      buildInput(),
      ctx,
    )) as ComposerOutput;
    expect(result.ruleStack.styleSpec).toEqual([]);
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
