/**
 * End-to-end smoke test for the P0 chain.
 *
 * Wires the real agent classes (consuming the real writing-prompts) into
 * a Pipeline backed by a scripted runtime. Asserts:
 *   - chain runs idle → planning → composing → writing → awaiting_review
 *   - explicit invoke advances through extract → reconcile → audit
 *   - approve() applies the proposal, commits a snapshot, lands on completed
 *   - all expected event types emit at least once
 *   - degradation events fire when a route doesn't match
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentRegistry,
  CodexStore,
  EventBus,
  InMemorySnapshotStore,
  Pipeline,
  Router,
} from "@muses/writing-core";
import {
  type Character,
  type Hook,
  type RouterConfig,
  type RuntimeState,
  emptyRuntimeState,
} from "@muses/writing-contracts";
import {
  ComposerAgent,
  ExtractorAgent,
  PlannerAgent,
  ReconcilerAgent,
  WriterAgent,
  AuditorAgent,
  type PlannerOutput,
  type ComposerOutput,
} from "./index.js";
import { ScriptedRuntime } from "./test-runtime.js";

// ---------------------------------------------------------------------------
// Canned LLM responses shaped to match each agent's parser
// ---------------------------------------------------------------------------

const PLANNER_CANNED = `---
chapter: 1
goal: 让林秋从杂役院偷出第一份父亲案卷线索
isGoldenOpening: true
chapterTag: opening
threadRefs:
  - H001
---

## 当前任务
林秋夜探杂役院文书房，从落灰名册里翻出父亲名字旁的红点标记。

## 读者此刻在等什么
读者想看主角到底是不是杂役。本章给一个"被压住但暗藏锋芒"的反差。

## 该兑现的 / 暂不掀的
- 该兑现：H001 父亲名字红点 → 第一次落地，但还不解释
- 暂不掀：H002 守门师兄的真实身份 → 留到第 3 章

## 日常/过渡承担什么任务
不适用 - 本章是夜探高压章。

## 关键抉择过三连问
- 主角本章最关键的选择：进文书房还是退回。
  - 为什么这么做？查父亲案卷是他的核心驱动
  - 符合当前利益吗？符合，被发现的风险可控
  - 符合他的人设吗？符合，他从不轻易认命

## 章尾必须发生的改变
- 信息改变：林秋知道父亲名字旁有红点
- 关系改变：未触发
- 物理改变：偷出一页残纸

## 本章 hook 账
open:
- [new] 文书房落灰角落里红点的含义 || 理由：种下后等到第 5 章揭

advance:
- H001 父亲名字红点 → planted → near_payoff

resolve:

defer:

## 不要做
- 不要写林秋直接打斗
- 不要交代红点的具体含义`;

const WRITER_CANNED = `=== CHAPTER_TITLE ===
红点

=== CHAPTER_CONTENT ===
林秋来到文书房窗外。夜风从瓦片缝里钻进来，凉得他的指节发白。

他翻了三本名册才找到那一页。父亲的名字写在末尾，被一个红点盖住。

父亲案卷中红点线索出现。

红点不大，墨色已经发干。林秋知道父亲名字旁有红点。这样的红点在杂役院只用来标三种人。

他撕下那一页，揣进怀里。林秋持有撕下的父亲名字残纸。窗外，更夫的梆子刚响过三声。

他没听见身后那双眼睛是从哪个时辰开始盯着他的。

=== CHAPTER_END ===`;

const EXTRACTOR_CANNED = JSON.stringify({
  chapter: 1,
  characterActions: [
    {
      character: "林秋",
      action: "夜探文书房，翻名册找到父亲名字旁的红点",
      currentState: "持有撕下的父亲名字残纸",
      scene: "文书房窗外",
      evidenceQuote: "林秋持有撕下的父亲名字残纸。",
    },
  ],
  locationChanges: [
    {
      character: "林秋",
      from: "杂役院",
      to: "文书房窗外",
      evidenceQuote: "林秋来到文书房窗外。",
    },
  ],
  resourceChanges: [
    {
      character: "林秋",
      delta: "+1 残纸（撕下的父亲名字页）",
      source: "文书房名册",
      evidenceQuote: "他撕下那一页，揣进怀里。",
    },
  ],
  relationshipChanges: [],
  emotionChanges: [],
  informationFlow: [
    {
      character: "林秋",
      learned: "父亲名字旁有红点",
      source: "亲眼看见名册",
      evidenceQuote: "林秋知道父亲名字旁有红点。",
    },
  ],
  plotThreadActivity: [
    {
      kind: "advanced",
      hookId: "H001",
      progress: "红点线索出现",
      evidenceQuote: "父亲案卷中红点线索出现。",
    },
    {
      kind: "new",
      description: "暗中盯着林秋的眼睛",
      evidenceQuote: "他没听见身后那双眼睛是从哪个时辰开始盯着他的。",
    },
  ],
  timeMarkers: [{ marker: "更夫三声", spans: "约凌晨", evidenceQuote: "窗外，更夫的梆子刚响过三声。" }],
  physicalState: [],
  evidenceCatalog: [
    {
      ref: "locationChanges/0",
      category: "locationChanges",
      index: 0,
      quote: "林秋来到文书房窗外。",
    },
    {
      ref: "characterActions/0",
      category: "characterActions",
      index: 0,
      quote: "林秋持有撕下的父亲名字残纸。",
    },
    {
      ref: "informationFlow/0",
      category: "informationFlow",
      index: 0,
      quote: "林秋知道父亲名字旁有红点。",
    },
    {
      ref: "plotThreadActivity/0",
      category: "plotThreadActivity",
      index: 0,
      quote: "父亲案卷中红点线索出现。",
    },
  ],
});

const RECONCILER_CANNED = JSON.stringify({
  chapter: 1,
  delta: {
    chapter: 1,
    worldClockPatch: { currentChapter: 1 },
    summaryAppends: [
      {
        chapter: 1,
        title: "红点",
        characters: ["林秋"],
        events: "林秋夜探文书房，翻出父亲名字旁的红点并撕下残纸",
        stateChanges: "持有残纸；知晓红点存在",
        hookActivity: "H001 → progressing",
        mood: "压抑+紧张",
        chapterType: "opening",
      },
    ],
    notes: [],
  },
  codexMutations: [
    {
      action: "update",
      kind: "character",
      target: "林秋",
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentLocation", value: "文书房窗外" }],
      },
      evidence: { refs: ["locationChanges/0"] },
    },
    {
      action: "update",
      kind: "character",
      target: "林秋",
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentState", value: "持有撕下的父亲名字残纸" }],
      },
      evidence: { refs: ["characterActions/0"] },
    },
    {
      action: "update",
      kind: "character",
      target: "林秋",
      patch: {
        kind: "character",
        ops: [{ op: "appendUnique", field: "data.knownInfo", value: "父亲名字旁有红点" }],
      },
      evidence: { refs: ["informationFlow/0"] },
    },
    {
      action: "update",
      kind: "hook",
      target: "父亲案卷",
      patch: {
        kind: "hook",
        ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
      },
      evidence: { refs: ["plotThreadActivity/0"] },
    },
  ],
  rationale:
    "H001 从 planted 推进到 progressing；规范角色林秋状态更新。",
});

// Subproject F: AuditorAgent is now an orchestrator that fans out to 5
// module agents. Each module hits the scripted runtime with its own system
// prompt; we register one canned response per module so the full-profile
// audit runs cleanly through all five.
const AUDITOR_PROSE_SURFACE_CANNED = JSON.stringify({
  passed: true,
  overall_score: 90,
  issues: [
    {
      id: "issue-ps-001",
      severity: "info",
      dimension: "AI 味",
      description: "尾段'他没听见身后那双眼睛'句式偏 AI 套路。",
      evidence: "他没听见身后那双眼睛是从哪个时辰开始盯着他的。",
    },
  ],
  summary: "0 block / 0 warn / 1 info。",
});
const AUDITOR_MEMO_COMPLIANCE_CANNED = JSON.stringify({
  passed: true,
  overall_score: 86,
  issues: [],
  summary: "memo 落地完整。",
});
const AUDITOR_CONTINUITY_CANNED = JSON.stringify({
  passed: true,
  overall_score: 88,
  issues: [],
  summary: "无 OOC 或铁律违反。",
});
const AUDITOR_STRUCTURAL_CANNED = JSON.stringify({
  passed: true,
  overall_score: 87,
  issues: [
    {
      id: "issue-st-001",
      severity: "info",
      dimension: "章末钩子",
      description: "章末悬念句到位，但与下章衔接可加强。",
    },
  ],
  summary: "0 block / 0 warn / 1 info。",
});
const AUDITOR_FAIR_PLAY_CANNED = JSON.stringify({
  passed: true,
  overall_score: 92,
  issues: [],
  summary: "fair-play 通过。",
});

// ---------------------------------------------------------------------------
// Test
// ---------------------------------------------------------------------------

function buildBook(): {
  pipeline: Pipeline;
  bus: EventBus;
  snapshotStore: InMemorySnapshotStore;
  dispose: () => void;
} {
  const bus = new EventBus();
  const router = new Router({
    schemaVersion: 2,
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    agents: {
      writer: {
        models: [
          {
            id: "writer-opening",
            provider: "mock",
            model: "mock-opus",
            primary: false,
            tags: ["opening"],
            temperature: 0.8,
          },
        ],
      },
    },
  } satisfies RouterConfig);
  const snapshotStore = new InMemorySnapshotStore();

  const provider = new ScriptedRuntime(bus)
    .whenAgent("你是这本小说的创作总编", PLANNER_CANNED)
    .whenAgent("你是一位专业的中文网文作家", WRITER_CANNED)
    .whenAgent("你是事实抓取专家", EXTRACTOR_CANNED)
    .whenAgent("你是状态对账师", RECONCILER_CANNED)
    // Audit Token Economy v1: the auditor system prompt is the unified
    // framework (identical across modules) — match on the agent name.
    .when((req) => req.agent === "auditor-prose-surface", AUDITOR_PROSE_SURFACE_CANNED)
    .when((req) => req.agent === "auditor-memo-compliance", AUDITOR_MEMO_COMPLIANCE_CANNED)
    .when((req) => req.agent === "auditor-continuity", AUDITOR_CONTINUITY_CANNED)
    .when((req) => req.agent === "auditor-structural", AUDITOR_STRUCTURAL_CANNED)
    .when((req) => req.agent === "auditor-fair-play", AUDITOR_FAIR_PLAY_CANNED);

  const registry = new AgentRegistry();
  registry.register(new PlannerAgent());
  registry.register(new ComposerAgent());
  registry.register(new WriterAgent());
  registry.register(new ExtractorAgent());
  registry.register(new ReconcilerAgent());
  registry.register(new AuditorAgent());

  const initialState: RuntimeState = {
    ...emptyRuntimeState(),
    hooks: [
      {
        id: "H001",
        description: "父亲案卷",
        status: "planted",
        type: "mystery",
        startChapter: 0,
        lastAdvancedChapter: 0,
        expectedPayoff: "查明父亲死因",
        payoffTiming: "mid-arc",
        promoted: false,
        coreHook: true,
        dependsOn: [],
      } satisfies Hook,
    ],
  };

  const codexDir = mkdtempSync(join(tmpdir(), "muses-smoke-codex-"));
  const codexStore = CodexStore.load(codexDir);
  codexStore.create({
    kind: "character",
    id: "codex:character:lin-qiu",
    name: "林秋",
    legacyKeys: ["characters/lin-qiu"],
    status: "active",
    source: "manual",
    aliases: [],
    tags: ["杂役"],
    data: {
      role: "protagonist",
      currentLocation: "杂役院",
      currentState: "藏锋",
      knownInfo: [],
      unknownInfo: [],
    },
  });
  codexStore.create({
    kind: "hook",
    id: "codex:hook:h001",
    name: "父亲案卷",
    aliases: ["父亲的名字"],
    legacyKeys: ["hooks/H001"],
    status: "active",
    source: "manual",
    data: {
      description: "父亲案卷",
      type: "mystery",
      hookStatus: "planted",
      startChapter: 0,
      lastAdvancedChapter: 0,
      expectedPayoff: "查明父亲死因",
      payoffTiming: "mid-arc",
      promoted: false,
      coreHook: true,
      dependsOn: [],
    },
  });
  const pipeline = new Pipeline({
    bus,
    router,
    snapshotStore,
    registry,
    runtime: provider.runtime,
    bookId: "book-tunpian",
    initialState,
    codexStore,
  });

  return {
    pipeline,
    bus,
    snapshotStore,
    dispose: () => rmSync(codexDir, { recursive: true, force: true }),
  };
}

const smokeDisposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of smokeDisposers.splice(0)) dispose();
});

describe("Muses P0 smoke test — full chain end-to-end", () => {
  it("runs plan → compose → write → halts at awaiting_review", async () => {
    const book = buildBook();
    smokeDisposers.push(book.dispose);
    const { pipeline, bus } = book;
    pipeline.beginChapter(1, "opening");

    const planResult = (await pipeline.plan({
      chapterNumber: 1,
      isGoldenOpening: true,
    })) as PlannerOutput;
    expect(planResult.frontmatter.goal).toContain("林秋");
    // Subproject E: planner halts at awaiting_plan_review; user must
    // approve before composer runs.
    expect(pipeline.phase()).toBe("awaiting_plan_review");
    pipeline.approvePlanMemo();
    expect(pipeline.phase()).toBe("awaiting_compose");

    const composeResult = (await pipeline.compose({
      plan: planResult,
      runtimeState: pipeline.runtimeState(),
    })) as ComposerOutput;
    expect(composeResult.ruleStack.hard.length).toBeGreaterThan(0);
    expect(pipeline.phase()).toBe("awaiting_write");

    const writeResult = (await pipeline.write({
      context: composeResult,
      memo: planResult.body,
      // hardMin gate = floor(targetWords*0.50); mock draft is ~131 words,
      // so target 150 (hardMin 75) keeps the smoke chain green.
      targetWords: 150,
      softMin: 80,
    })) as { chapterTitle: string; chapterText: string };
    expect(writeResult.chapterTitle).toBe("红点");
    expect(writeResult.chapterText).toContain("林秋");

    // CORE PROMISE: pipeline halts at awaiting_review
    expect(pipeline.phase()).toBe("awaiting_review");

    // The router matched our climax-tag route, so we should NOT see a
    // route-fallback degradation for the writer call.
    const llmCalls = bus.historyOf("llm.call");
    const writerCall = llmCalls.find((e) => e.agent === "writer");
    expect(writerCall).toBeDefined();
    expect(writerCall?.route.matched).toBe(true);
    expect(writerCall?.route.model).toBe("mock-opus");
  });

  it("explicit invoke advances through extract → reconcile → audit", async () => {
    const book = buildBook();
    smokeDisposers.push(book.dispose);
    const { pipeline } = book;
    pipeline.beginChapter(1, "opening");
    const planResult = (await pipeline.plan({
      chapterNumber: 1,
      isGoldenOpening: true,
    })) as PlannerOutput;
    pipeline.approvePlanMemo(); // Subproject E
    const composeResult = (await pipeline.compose({
      plan: planResult,
      runtimeState: pipeline.runtimeState(),
    })) as ComposerOutput;
    const writeResult = (await pipeline.write({
      context: composeResult,
      memo: planResult.body,
      // hardMin gate = floor(targetWords*0.50); mock draft is ~131 words,
      // so target 150 (hardMin 75) keeps the smoke chain green.
      targetWords: 150,
      softMin: 80,
    })) as { chapterTitle: string; chapterText: string };

    const extractResult = await pipeline.extract({
      chapterNumber: 1,
      chapterTitle: writeResult.chapterTitle,
      chapterText: writeResult.chapterText,
    });
    expect(pipeline.phase()).toBe("awaiting_reconcile");

    const proposal = await pipeline.reconcile({
      chapterNumber: 1,
      candidates: extractResult,
      currentTruth: pipeline.runtimeState(),
    });
    expect(proposal.proposalId).toMatch(/^prop-/);
    expect(proposal.jsonDelta.chapter).toBe(1);
    expect(proposal.diffView.line.length).toBeGreaterThan(0);
    expect(pipeline.phase()).toBe("awaiting_audit");

    const report = await pipeline.audit({
      chapterNumber: 1,
      chapterTitle: writeResult.chapterTitle,
      chapterText: writeResult.chapterText,
      memo: planResult.body,
      currentTruth: pipeline.runtimeState(),
    });
    expect(report.passed).toBe(true);
    expect(pipeline.phase()).toBe("awaiting_decisions");
  });

  it("approve applies proposal, commits snapshot, lands on completed", async () => {
    const book = buildBook();
    smokeDisposers.push(book.dispose);
    const { pipeline, snapshotStore, bus } = book;
    pipeline.beginChapter(1, "opening");

    const planResult = (await pipeline.plan({
      chapterNumber: 1,
      isGoldenOpening: true,
    })) as PlannerOutput;
    pipeline.approvePlanMemo(); // Subproject E
    const composeResult = (await pipeline.compose({
      plan: planResult,
      runtimeState: pipeline.runtimeState(),
    })) as ComposerOutput;
    const writeResult = (await pipeline.write({
      context: composeResult,
      memo: planResult.body,
      // hardMin gate = floor(targetWords*0.50); mock draft is ~131 words,
      // so target 150 (hardMin 75) keeps the smoke chain green.
      targetWords: 150,
      softMin: 80,
    })) as { chapterTitle: string; chapterText: string };
    const extractResult = await pipeline.extract({
      chapterNumber: 1,
      chapterTitle: writeResult.chapterTitle,
      chapterText: writeResult.chapterText,
    });
    await pipeline.reconcile({
      chapterNumber: 1,
      candidates: extractResult,
      currentTruth: pipeline.runtimeState(),
    });
    const pendingProposal = pipeline.pendingProposalView();
    expect(pendingProposal?.codexEmission?.diagnostics).toEqual([]);
    expect(pendingProposal?.codexEmission?.intents).toHaveLength(4);
    await pipeline.audit({
      chapterNumber: 1,
      chapterTitle: writeResult.chapterTitle,
      chapterText: writeResult.chapterText,
      memo: planResult.body,
      currentTruth: pipeline.runtimeState(),
    });
    const newState = pipeline.approve();

    expect(pipeline.phase()).toBe("completed");
    expect(newState.worldClock.currentChapter).toBe(1);
    expect(newState.characters.some((c: Character) => c.id === "lin-qiu")).toBe(
      true,
    );
    expect(newState.hooks.find((h: Hook) => h.id === "H001")?.status).toBe(
      "progressing",
    );
    expect(newState.summaries).toHaveLength(1);
    expect(snapshotStore.size()).toBe(1);
    const snap = snapshotStore.get(1);
    expect(snap?.text).toContain("林秋");

    // Verify the event surface
    // Subproject F: the auditor used to be one LLM call; the orchestrator
    // now fans out to 5 sub-modules at the default "full" profile.
    // RETIRE-b P2: the Writer now receives Codex read tools whenever a
    // populated store is present (the old codexSeeded gate is gone), so it
    // makes one extra Codex-read round. Total 10 = planner + writer(2: draft
    // + codex-read) + extractor + reconciler + 5 auditor-* modules.
    expect(bus.historyOf("llm.call").length).toBe(10);
    expect(bus.historyOf("pipeline.transition").length).toBeGreaterThan(7);
    // Subproject E: 3 = plan-memo-approved + proposal-created + proposal-applied
    expect(bus.historyOf("proposal.lifecycle").length).toBe(3);
    expect(bus.historyOf("audit.lifecycle").length).toBe(1);
    expect(bus.historyOf("snapshot").length).toBe(1);
    const auditCalls = bus.historyOf("llm.call").filter(
      (e) => typeof e.agent === "string" && e.agent.startsWith("auditor"),
    );
    expect(auditCalls).toHaveLength(5);
    const moduleAgents = new Set(auditCalls.map((e) => e.agent));
    expect(moduleAgents).toEqual(
      new Set([
        "auditor-prose-surface",
        "auditor-memo-compliance",
        "auditor-continuity",
        "auditor-structural",
        "auditor-fair-play",
      ]),
    );
  });

  it("emits a degradation event when no route matches", async () => {
    const book = buildBook();
    smokeDisposers.push(book.dispose);
    const { pipeline, bus } = book;
    // Use a non-opening tag — the writer route is opening-only, so other
    // chapter tags will hit the router fallback.
    pipeline.beginChapter(1, "buildup");
    const planResult = (await pipeline.plan({
      chapterNumber: 1,
    })) as PlannerOutput;
    pipeline.approvePlanMemo(); // Subproject E
    const composeResult = (await pipeline.compose({
      plan: planResult,
      runtimeState: pipeline.runtimeState(),
    })) as ComposerOutput;
    await pipeline.write({
      context: composeResult,
      memo: planResult.body,
      // hardMin gate = floor(targetWords*0.50); mock draft is ~131 words,
      // so target 150 (hardMin 75) keeps the smoke chain green.
      targetWords: 150,
      softMin: 80,
    });
    const degradations = bus.historyOf("degradation");
    // Writer call for buildup chapter has no matching route → fallback.
    expect(degradations.length).toBeGreaterThan(0);
    const writerDeg = degradations.find((d) =>
      d.attemptedAction.includes("writer"),
    );
    expect(writerDeg).toBeDefined();
  });
});
