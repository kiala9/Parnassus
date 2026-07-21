import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  AgentName,
  AuditReport,
  PipelinePhase,
  RouterConfig,
  RuntimeState,
  StatePatchProposal,
  type StagedOutline,
} from "@muses/writing-contracts";
import { emptyRuntimeState, isBlankBook } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { Router } from "../routing/router.js";
import type { AgentRuntimeRequest, AgentRuntimeResult } from "../llm/agent-runtime.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { FileSystemSnapshotStore } from "../snapshot/fs-snapshot-store.js";
import { StyleBaselineStore } from "../style/style-baseline-store.js";
import {
  InMemoryArchiveStore,
  type ArchiveIndexEntry,
  type ArchiveStore,
  type ArchiveStoreListFilter,
  type RejectedArchive,
  type RejectedArchiveInput,
  type RewoundArchiveInput,
  type RewoundManifest,
} from "../archive/archive-store.js";
import { FileSystemArchiveStore } from "../archive/fs-archive-store.js";
import {
  AgentRegistry,
  type AgentContext,
  type AgentHandler,
} from "./agent-registry.js";
import {
  Pipeline,
  PipelineAbortError,
  buildComposerSourcesForTest,
  extractionCacheKey,
} from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";

import { synthesizeTargetedAudit } from "./revise-verification.js";

let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});

const EMPTY_HOOK_TABLE = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`;

function buildHarness() {
  const bus = new EventBus();
  const router = new Router({
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    routes: [],
  } satisfies RouterConfig);
  const snapshotStore = new InMemorySnapshotStore();
  const registry = new AgentRegistry();
  const runtime = makeRuntime(bus);
  return { bus, router, snapshotStore, registry, runtime };
}

function makeRuntime(bus: EventBus): MockAgentRuntime {
  return new MockAgentRuntime().setDefault((req): AgentRuntimeResult => {
    if (req.signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }
    emitRuntimeCall(bus, req);
    return {
      content: "ok",
      sessionId: req.sessionId ?? "session-mock",
      tokens: { prompt: 1, completion: 1 },
    };
  });
}

function emitRuntimeCall(bus: EventBus, req: AgentRuntimeRequest): void {
  bus.emit({
    type: "llm.call",
    eventId: `llm-${bus.historyOf("llm.call").length + 1}`,
    timestamp: new Date(2026, 4, 21, 12, 0, 0).toISOString(),
    bookId: req.bookId,
    ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
    agent: req.agent,
    stage: req.stage as PipelinePhase,
    route: req.route,
    promptHash: "prompt-test",
    tokens: { prompt: 1, completion: 1 },
    durationMs: 1,
    status: req.route.matched ? "success" : "degraded",
    childSessionId: req.sessionId ?? "session-mock",
  });
}

async function invokeRuntimeForTest(
  ctx: AgentContext,
  name: AgentName,
): Promise<void> {
  await ctx.runtime.execute({
    messages: [
      { role: "system", content: `agent=${name}` },
      { role: "user", content: "input" },
    ],
    route: ctx.route,
    agent: name,
    stage: ctx.stage,
    bookId: ctx.bookId,
    chapter: ctx.chapter,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
}

function makeNoLlmHandler<T>(
  name: AgentName,
  result: T,
): AgentHandler<unknown, T> {
  return {
    name,
    invoke: async (_input: unknown, _ctx: AgentContext): Promise<T> => result,
  };
}

function makeLlmHandler<T>(
  name: AgentName,
  result: T,
): AgentHandler<unknown, T> {
  return {
    name,
    invoke: async (_input: unknown, ctx: AgentContext): Promise<T> => {
      await invokeRuntimeForTest(ctx, name);
      return result;
    },
  };
}

function makeProposal(chapter: number): StatePatchProposal {
  return {
    proposalId: `p-${chapter}-1`,
    generatedAt: "2026-05-20T00:00:00Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0.0.1",
      promptVersion: "0.0.1",
      model: "mock-model",
      provider: "mock",
    },
    chapter,
    jsonDelta: {
      chapter,
      worldClockPatch: { currentChapter: chapter },
      summaryAppends: [],
      notes: [],
    },
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "test",
    decision: "pending",
  };
}

function makeAuditReport(chapter: number, passed = true): AuditReport {
  return {
    reportId: `r-${chapter}-1`,
    generatedAt: "2026-05-20T00:00:00Z",
    chapter,
    passed,
    issues: [],
    summary: passed ? "ok" : "issues found",
    generatedBy: {
      agent: { name: "auditor", version: "0.0.1" },
      promptRef: {
        agent: "auditor",
        version: "0.0.1",
        language: "zh",
        domain: "webnovel",
      },
      model: "mock-model",
      provider: "mock",
    },
  };
}

function makeStagedOutline(chapter: number, status: StagedOutline["status"] = "staged"): StagedOutline {
  return {
    chapter,
    memo: `outline ${chapter}`,
    goal: `goal ${chapter}`,
    isGoldenOpening: false,
    threadRefs: [],
    status,
    stagedAtChapter: 1,
    stagedAt: "2026-05-20T00:00:00Z",
  };
}

function runtimeStateWithStagedOutline(chapter: number): RuntimeState {
  return {
    ...emptyRuntimeState(),
    worldClock: { currentChapter: 1 },
    stagedOutlines: [makeStagedOutline(chapter)],
  };
}

type PipelineWithInvokeAgentForTest = {
  invokeAgent(
    name: AgentName,
    stage: AgentContext["stage"],
    input: unknown,
    signal?: AbortSignal,
  ): Promise<unknown>;
};

type PipelineWithResumeContinuationForTest = Pipeline & {
  setResumeContinuation(partial: string | null): void;
};

describe("Pipeline", () => {
  it("drives the canonical chain and stops at awaiting_review", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", { goal: "test" }));
    h.registry.register(makeNoLlmHandler("composer", { contextPackage: {} }));
    h.registry.register(
      makeLlmHandler("writer", { chapterText: "第一章正文" }),
    );
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1, "buildup");
    await pipe.plan({ chapter: 1 });
    // Subproject E: planner halts at the memo-approval gate. The user
    // must approve before composer/writer can run.
    expect(pipe.phase()).toBe("awaiting_plan_review");
    pipe.approvePlanMemo();
    expect(pipe.phase()).toBe("awaiting_compose");
    await pipe.compose({ plan: "..." });
    expect(pipe.phase()).toBe("awaiting_write");
    await pipe.write({ memo: "..." });
    // The big gate
    expect(pipe.phase()).toBe("awaiting_review");
  });

  it("requires explicit invoke for extract / reconcile / audit", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(
      makeLlmHandler("writer", { chapterText: "第一章正文" }),
    );
    h.registry.register(
      makeLlmHandler("extractor", { chapter: 1, characterActions: [] }),
    );
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    expect(pipe.phase()).toBe("awaiting_review");

    await pipe.extract({});
    expect(pipe.phase()).toBe("awaiting_reconcile");
    await pipe.reconcile({});
    expect(pipe.phase()).toBe("awaiting_audit");
    await pipe.audit({});
    expect(pipe.phase()).toBe("awaiting_decisions");
  });

  it("approve applies the proposal and commits a snapshot", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(
      makeLlmHandler("writer", { chapterTitle: "测试章", chapterText: "正文" }),
    );
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    const newState = pipe.approve();
    expect(newState.worldClock.currentChapter).toBe(1);
    expect(h.snapshotStore.list()).toHaveLength(1);
    expect(h.snapshotStore.get(1)?.title).toBe("测试章");
    expect(pipe.phase()).toBe("completed");
  });

  it("approve preserves the writer title when the accepted text was revised", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(
      makeLlmHandler("writer", {
        chapterTitle: "测试章",
        chapterText: "AI 草稿",
      }),
    );
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    h.registry.register(
      makeNoLlmHandler("reviser", {
        mode: "auto",
        fixedIssueIds: ["i1"],
        revisedText: "改稿后的正文",
        notes: [],
        rawResponse: "",
      }),
    );
    const pipe = new Pipeline({ ...h, bookId: "book-revised-title" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    await pipe.revise({
      mode: "auto",
      issues: [{ id: "i1" }],
      chapterText: "AI 草稿",
    });
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();

    const snapshot = h.snapshotStore.get(1);
    expect(snapshot?.title).toBe("测试章");
    expect(snapshot?.text).toBe("改稿后的正文");
  });

  it("revise enriches audit-driven input with issue selection, repair plan, verification level, and continuityPatchContext", async () => {
    const h = buildHarness();
    let reviserInput: unknown;
    const auditReport: AuditReport = {
      ...makeAuditReport(1, false),
      issues: [
        {
          id: "continuity-block",
          severity: "block",
          module: "continuity",
          dimension: "continuity",
          majorCategory: "continuity",
          description: "角色已经离开现场，但本章仍让他在现场行动。",
        },
        {
          id: "surface-warn",
          severity: "warn",
          module: "prose-surface",
          dimension: "diction",
          majorCategory: "prose_surface",
          description: "连续两段句式重复。",
        },
        {
          id: "memo-info",
          severity: "info",
          module: "memo-compliance",
          dimension: "memo",
          majorCategory: "memo_compliance",
          description: "轻微提示，不应默认进入改稿约束。",
        },
        {
          id: "user-added",
          severity: "warn",
          dimension: "reader note",
          description: "用户补充：这里要保留伏笔。",
          repairLevel: "continuity_patch",
          userAdded: true,
          continuityPatchContext: {
            reviewId: "cr-user",
            sourceIssueId: "ci-user",
            bridgeIssueId: "user-added",
            kind: "missing_transition",
            title: "缺过渡",
            description: "用户补充：这里要保留伏笔。",
            suggestedAction: "补写保留伏笔所需的承接动作。",
            evidence: [],
            relatedFactIds: [],
            relatedHookIds: [],
            recalledFactExcerpts: [],
            tokenHints: ["伏笔"],
          },
        },
      ],
    };
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "AI 草稿" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", auditReport));
    h.registry.register({
      name: "reviser",
      invoke: async (input: unknown) => {
        reviserInput = input;
        return {
          mode: "auto",
          fixedIssueIds: ["continuity-block", "surface-warn", "user-added"],
          revisedText: "改稿后的正文",
          notes: [],
          rawResponse: "",
        };
      },
    });
    const pipe = new Pipeline({ ...h, bookId: "book-revise-p7-3" ,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    pipe.applyTasteDelta({
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      tasteRuleOps: {
        upsert: [{
          id: "taste-ban-neon",
          text: "禁用廉价赛博比喻",
          category: "ai-tell",
          severity: "hard",
          bannedTokens: ["霓虹", "像潮水"],
          source: "user_declared",
          status: "active",
          createdAt: "2026-06-18T00:00:00.000Z",
        }],
        setStatus: [],
      },
    });
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    expect(pipe.runtimeState().tasteRules.map((rule) => rule.text)).toContain("禁用廉价赛博比喻");

    await pipe.revise({
      mode: "auto",
      chapterText: "AI 草稿",
    });

    const enriched = reviserInput as {
      issues?: ReadonlyArray<{ id: string; repairLevel?: string; continuityPatchContext?: unknown }>;
      selectedIssues?: ReadonlyArray<{ id: string; repairLevel?: string; continuityPatchContext?: unknown }>;
      repairLevels?: Readonly<Record<string, string>>;
      repairPlan?: ReadonlyArray<{ issueId: string; repairLevel: string }>;
      revisionConstraints?: ReadonlyArray<{ id: string; continuityPatchContext?: unknown }>;
      verificationLevel?: string;
      tasteSpec?: string;
    };
    expect(enriched.issues?.map((issue) => issue.id)).toEqual([
      "continuity-block",
      "surface-warn",
      "user-added",
    ]);
    expect(enriched.selectedIssues?.map((issue) => issue.id)).toEqual([
      "continuity-block",
      "surface-warn",
      "user-added",
    ]);
    expect(enriched.revisionConstraints?.map((issue) => issue.id)).toEqual([
      "continuity-block",
      "surface-warn",
      "user-added",
    ]);
    expect(enriched.repairLevels).toEqual({
      "continuity-block": "replan_required",
      "surface-warn": "textual_patch",
      "user-added": "continuity_patch",
    });
    expect(enriched.repairPlan).toEqual([
      { issueId: "continuity-block", repairLevel: "replan_required" },
      { issueId: "surface-warn", repairLevel: "textual_patch" },
      { issueId: "user-added", repairLevel: "continuity_patch" },
    ]);
    expect(enriched.selectedIssues?.map((issue) => issue.repairLevel)).toEqual([
      "replan_required",
      "textual_patch",
      "continuity_patch",
    ]);
    expect(enriched.verificationLevel).toBe("full_audit");
    expect(enriched.tasteSpec).toContain("[taste·必须] 禁用廉价赛博比喻（禁用：霓虹、像潮水）");
    expect(
      enriched.issues?.find((issue) => issue.id === "user-added")?.continuityPatchContext,
    ).toMatchObject({
      reviewId: "cr-user",
      sourceIssueId: "ci-user",
      kind: "missing_transition",
    });
    expect(
      enriched.selectedIssues?.find((issue) => issue.id === "user-added")?.continuityPatchContext,
    ).toMatchObject({
      reviewId: "cr-user",
      sourceIssueId: "ci-user",
    });
    expect(
      enriched.revisionConstraints?.find((issue) => issue.id === "user-added")
        ?.continuityPatchContext,
    ).toMatchObject({
      reviewId: "cr-user",
      sourceIssueId: "ci-user",
    });
  });

  it("beginChapter resets completed cycles before planning the next chapter", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();
    expect(pipe.phase()).toBe("completed");

    pipe.beginChapter(2);
    expect(pipe.phase()).toBe("idle");
    expect(pipe.chapter()).toBe(2);
    await pipe.plan({});
    // Subproject E: planner halts at the memo-approval gate.
    expect(pipe.phase()).toBe("awaiting_plan_review");
  });

  it("beginChapter refuses to clear an active chapter cycle", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    expect(() => pipe.beginChapter(2)).toThrow(/only allowed at idle/i);
  });

  it("revisions invalidate pending truth and require re-extracting", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "旧正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    h.registry.register(
      makeNoLlmHandler("reviser", {
        mode: "spot-fix",
        fixedIssueIds: ["i-1"],
        revisedText: "新正文",
        notes: [],
        rawResponse: "",
      }),
    );
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    await pipe.revise({});

    expect(pipe.phase()).toBe("awaiting_review");
    expect(() => pipe.approve()).toThrow(/no pending proposal\/audit/i);

    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    expect(pipe.phase()).toBe("awaiting_decisions");
  });

  it("emits all expected event types during a full chapter cycle", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(
      makeLlmHandler("writer", { chapterText: "正文" }),
    );
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();
    expect(h.bus.historyOf("llm.call").length).toBe(5); // planner/writer/extractor/reconciler/auditor (composer skipped)
    expect(h.bus.historyOf("pipeline.transition").length).toBeGreaterThan(5);
    // Subproject E: 3 = plan-memo-approved + proposal-created + proposal-applied
    expect(h.bus.historyOf("proposal.lifecycle").length).toBe(3);
    expect(h.bus.historyOf("audit.lifecycle").length).toBe(1);
    expect(h.bus.historyOf("snapshot").length).toBe(1);
  });

  it("reject transitions to failed and surfaces a proposal.lifecycle event", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.reject("looks wrong");
    expect(pipe.phase()).toBe("failed");
    const lifecycle = h.bus.historyOf("proposal.lifecycle");
    expect(lifecycle.some((e) => e.action === "rejected")).toBe(true);
  });

  it("throws if an unregistered agent is invoked", async () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await expect(pipe.plan({})).rejects.toThrow(/planner.*not registered/i);
  });
});

describe("Pipeline.skipPlanning (Subproject B)", () => {
  it("transitions idle → awaiting_compose with chapter set", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.skipPlanning(5, "climax");
    expect(pipe.phase()).toBe("awaiting_compose");
    expect(pipe.chapter()).toBe(5);
    // pipeline.transition event should have fired
    const transitions = h.bus.historyOf("pipeline.transition");
    expect(
      transitions.some(
        (e) =>
          e.from === "idle"
          && e.to === "awaiting_compose"
          && e.trigger === "user-invoke",
      ),
    ).toBe(true);
  });

  it("refuses to skip from non-idle phase", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({}); // advance past idle to awaiting_plan_review (Subproject E)
    expect(pipe.phase()).toBe("awaiting_plan_review");
    expect(() => pipe.skipPlanning(2)).toThrow(
      /only allowed at idle\/completed\/failed/i,
    );
  });

  it("resets a completed cycle before skipping (mirrors beginChapter)", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();
    expect(pipe.phase()).toBe("completed");

    pipe.skipPlanning(2, "buildup");
    expect(pipe.phase()).toBe("awaiting_compose");
    expect(pipe.chapter()).toBe(2);
  });
});

describe("Pipeline.applyStagedOutlineDelta", () => {
  it("persists to the snapshot store", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-staged-outline" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);

    pipe.applyStagedOutlineDelta({
      chapter: 1,
      stagedOutlineOps: {
        upsert: [{
          chapter: 4,
          memo: "m",
          goal: "g",
          isGoldenOpening: false,
          threadRefs: [],
          status: "staged",
          stagedAtChapter: 1,
          stagedAt: "t",
        }],
        setStatus: [],
      },
    });

    expect(pipe.runtimeState().stagedOutlines).toHaveLength(1);
    expect(h.snapshotStore.get(1)?.truth.stagedOutlines?.[0]?.chapter).toBe(4);
  });
});

describe("Pipeline.markStagedOutlineConsumed", () => {
  it("marks the claimed outline in memory without committing a phantom chapter snapshot", () => {
    const h = buildHarness();
    const pipe = new Pipeline({
      ...h,
      bookId: "book-staged-claim",
      initialState: runtimeStateWithStagedOutline(2),
    codexStore: _emptyCodex.store,
  });

    pipe.skipPlanning(2, "buildup");
    (pipe as Pipeline & { markStagedOutlineConsumed(chapter: number): void })
      .markStagedOutlineConsumed(2);

    expect(h.snapshotStore.get(2)).toBeUndefined();
    expect(pipe.runtimeState().stagedOutlines[0]?.status).toBe("consumed");
  });

  it("persists consumed status through the chapter snapshot when approve commits", async () => {
    const h = buildHarness();
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "第二章正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(2)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(2)));
    const pipe = new Pipeline({
      ...h,
      bookId: "book-staged-claim",
      initialState: runtimeStateWithStagedOutline(2),
    codexStore: _emptyCodex.store,
  });

    pipe.skipPlanning(2, "buildup");
    (pipe as Pipeline & { markStagedOutlineConsumed(chapter: number): void })
      .markStagedOutlineConsumed(2);
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();

    const snapshot = h.snapshotStore.get(2);
    expect(snapshot?.text).toBe("第二章正文");
    expect(snapshot?.truth.stagedOutlines[0]?.status).toBe("consumed");
  });

  it("leaves the persisted outline staged if the run aborts before approve", () => {
    const h = buildHarness();
    const initialState = runtimeStateWithStagedOutline(2);
    h.snapshotStore.commit({
      chapter: 1,
      text: "上一章正文",
      truth: initialState,
      traces: [],
      committedAt: "2026-05-20T00:00:00Z",
      promptVersions: {},
    });
    const pipe = new Pipeline({
      ...h,
      bookId: "book-staged-claim",
      initialState,
    codexStore: _emptyCodex.store,
  });

    pipe.skipPlanning(2, "buildup");
    (pipe as Pipeline & { markStagedOutlineConsumed(chapter: number): void })
      .markStagedOutlineConsumed(2);

    expect(pipe.runtimeState().stagedOutlines[0]?.status).toBe("consumed");
    expect(h.snapshotStore.get(2)).toBeUndefined();
    expect(h.snapshotStore.get(1)?.truth.stagedOutlines[0]?.status).toBe("staged");
  });
});

describe("Pipeline.importChapter (Subproject B)", () => {
  it("transitions idle → awaiting_review with text populated", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("extractor", { chapter: 1, characterActions: [] }));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.importChapter({ chapter: 1, text: "用户自带的章节正文。", tag: "buildup" });
    expect(pipe.phase()).toBe("awaiting_review");
    expect(pipe.chapter()).toBe(1);

    // Downstream extract should work — confirms the latestChapterText was stored.
    // (We just check it doesn't throw because of a missing draft.)
    await expect(pipe.extract({})).resolves.toBeDefined();
    expect(pipe.phase()).toBe("awaiting_reconcile");
  });

  it("rejects empty text", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    expect(() => pipe.importChapter({ chapter: 1, text: "" })).toThrow(
      /text must be non-empty/i,
    );
    expect(() => pipe.importChapter({ chapter: 1, text: "   \n   " })).toThrow(
      /text must be non-empty/i,
    );
    // State machine did not transition on the failed import.
    expect(pipe.phase()).toBe("idle");
  });

  it("refuses to import from non-idle phase", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({}); // advance to awaiting_plan_review (Subproject E)
    expect(() =>
      pipe.importChapter({ chapter: 2, text: "正文" }),
    ).toThrow(/only allowed at idle\/completed\/failed/i);
  });
});

describe("Pipeline.auditOnly (Subproject B)", () => {
  it("transitions awaiting_review → awaiting_audit", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    pipe.importChapter({ chapter: 1, text: "用户自带的章节正文。" });
    expect(pipe.phase()).toBe("awaiting_review");

    pipe.auditOnly();
    expect(pipe.phase()).toBe("awaiting_audit");

    // The auditor should be invokable from here and land at awaiting_decisions.
    await pipe.audit({});
    expect(pipe.phase()).toBe("awaiting_decisions");
    // No proposal exists — approve() must refuse, leaving only revise/reject.
    expect(() => pipe.approve()).toThrow(/no pending proposal\/audit/i);
  });

  it("refuses to audit-only from non-review phase", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    // Still at idle — illegal source for the new transition.
    expect(() => pipe.auditOnly()).toThrow(/illegal pipeline transition/i);
  });
});

describe("Pipeline.rehydrateForRetry", () => {
  it("restores cached state and forces phase to awaiting_audit", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-retry-rehydrate" ,
    codexStore: _emptyCodex.store,
  });
    pipe.resetAfterAbort();

    pipe.rehydrateForRetry({
      chapter: 12,
      targetPhase: "awaiting_audit",
      chapterText: "正文草稿",
      extractorCandidates: { candidates: [] },
      reconcilerProposal: makeProposal(12),
    });

    expect(pipe.phase()).toBe("awaiting_audit");
    expect(pipe.chapter()).toBe(12);
  });

  it("setResumeContinuation passes continuationFrom into the next agent ctx, then clears", async () => {
    const h = buildHarness();
    const seen: Array<string | undefined> = [];
    h.registry.register({
      name: "writer",
      invoke: async (_input: unknown, ctx: AgentContext): Promise<unknown> => {
        seen.push(
          (ctx as AgentContext & { readonly continuationFrom?: string })
            .continuationFrom,
        );
        return { chapterText: "完整正文" };
      },
    });
    const pipe = new Pipeline({ ...h, bookId: "book-retry-continuation" ,
    codexStore: _emptyCodex.store,
  });
    const pipeWithContinuation = pipe as PipelineWithResumeContinuationForTest;
    pipe.resetAfterAbort();
    pipe.rehydrateForRetry({
      chapter: 5,
      targetPhase: "awaiting_write",
    });
    pipeWithContinuation.setResumeContinuation("截断的草稿");

    await pipe.write({ chapter: 5 });
    await pipe.write({ chapter: 5 });

    expect(seen[0]).toBe("截断的草稿");
    expect(seen[1]).toBeUndefined();
  });

  it("after rehydrateForRetry to awaiting_audit, audit() then approve() works", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(12)));
    const pipe = new Pipeline({
      ...h,
      bookId: "book-retry-audit",
      initialState: {
        ...emptyRuntimeState(),
        worldClock: { currentChapter: 12 },
        lastValidContinuityAuditChapter: 12,
      },
    codexStore: _emptyCodex.store,
  });
    pipe.resetAfterAbort();

    pipe.rehydrateForRetry({
      chapter: 12,
      targetPhase: "awaiting_audit",
      chapterText: "正文草稿",
      extractorCandidates: { candidates: [] },
      reconcilerProposal: makeProposal(12),
    });

    await pipe.audit({ chapter: 12 });
    expect(() => pipe.approve("system")).not.toThrow();
  });
});

describe("Pipeline.loadRevisionSnapshot", () => {
  it("restores draft + proposal + audit and re-enters awaiting_decisions so approve() works", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-revision-snapshot" ,
    codexStore: _emptyCodex.store,
  });
    pipe.resetAfterAbort();
    const c = pipe.chapter();

    pipe.loadRevisionSnapshot({
      chapterText: "上一版草稿",
      extractorCandidates: { candidates: [] },
      proposal: makeProposal(c),
      audit: makeAuditReport(c),
    });

    // Within-cycle rewind: lands directly on the decision gate with the
    // restored draft, no upstream agents re-run.
    expect(pipe.phase()).toBe("awaiting_decisions");
    expect(pipe.chapter()).toBe(c);
    // The restored draft is approvable as-is.
    expect(() => pipe.approve("system")).not.toThrow();
  });
});

describe("Pipeline.reject archive integration", () => {
  it("archives the proposal and emits archivePath on lifecycle event", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));

    const archiveStore = new InMemoryArchiveStore();
    const pipe = new Pipeline({ ...h, bookId: "book-1", archiveStore ,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    // At this point there is a pending proposal + audit. Reject the
    // proposal — the archive must record it before the lifecycle event
    // fires and before `pendingProposal` is cleared.
    pipe.reject("AI 味", "user");
    expect(pipe.phase()).toBe("failed");

    // Archive recorded the rejected proposal.
    const list = archiveStore.list({ kind: "rejected" });
    expect(list).toHaveLength(1);
    expect(list[0]!.type).toBe("chapter-proposal");
    expect(list[0]!.proposalId).toBe("p-1-1");

    // Lifecycle event has archivePath pointing at the archive entry.
    const rejectEvent = h.bus
      .historyOf("proposal.lifecycle")
      .find((e) => e.action === "rejected");
    expect(rejectEvent).toBeDefined();
    expect(rejectEvent!.archivePath).toBe(list[0]!.archivePath);
    expect(rejectEvent!.note).toBe("AI 味");

    // Payload includes the original proposal + reject context.
    const archived = archiveStore.read(list[0]!.archivePath);
    expect(archived.archive.kind).toBe("rejected");
    if (archived.archive.kind === "rejected") {
      expect(archived.archive.type).toBe("chapter-proposal");
      expect(archived.archive.decidedBy).toBe("user");
      expect(archived.archive.reason).toBe("AI 味");
    }
  });

  it("defaults to NoopArchiveStore — lifecycle event has no archivePath when archiveStore is absent", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    // No archiveStore wired — Pipeline falls back to NoopArchiveStore.
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.reject("nope");

    const rejectEvent = h.bus
      .historyOf("proposal.lifecycle")
      .find((e) => e.action === "rejected");
    expect(rejectEvent).toBeDefined();
    // Noop returns empty string → field should be omitted from the event.
    expect(rejectEvent!.archivePath).toBeUndefined();
  });
});

describe("Pipeline.rejectConsolidation archive integration", () => {
  it("archives the consolidation proposal and emits archivePath", async () => {
    const h = buildHarness();
    // The consolidator is mocked to return a StatePatchProposal directly.
    // Pipeline.consolidate() can run at idle/completed — no need to drive
    // through a full chapter cycle first.
    const consolidationProposal: StatePatchProposal = {
      ...makeProposal(1),
      proposalId: "consol-1-1",
      generatedBy: {
        agent: "consolidator",
        agentVersion: "0.0.1",
        promptVersion: "0.0.1",
        model: "mock-model",
        provider: "mock",
      },
    };
    h.registry.register(makeLlmHandler("consolidator", consolidationProposal));

    const archiveStore = new InMemoryArchiveStore();
    const pipe = new Pipeline({ ...h, bookId: "book-1", archiveStore ,
    codexStore: _emptyCodex.store,
  });

    await pipe.consolidate({});
    expect(pipe.pendingConsolidationProposal()).toBeDefined();

    pipe.rejectConsolidation("not good enough", "user");
    expect(pipe.pendingConsolidationProposal()).toBeUndefined();

    // Archive recorded the rejected consolidation. Filter by type to
    // discriminate from any chapter-proposal archives.
    const list = archiveStore.list({
      kind: "rejected",
      type: "consolidation",
    });
    expect(list).toHaveLength(1);
    expect(list[0]!.type).toBe("consolidation");
    expect(list[0]!.proposalId).toBe("consol-1-1");

    // Lifecycle event has archivePath pointing at the archive entry.
    const rejectEvent = h.bus
      .historyOf("proposal.lifecycle")
      .find((e) => e.action === "rejected");
    expect(rejectEvent).toBeDefined();
    expect(rejectEvent!.archivePath).toBe(list[0]!.archivePath);
    expect(rejectEvent!.note).toBe("not good enough");

    // Payload includes the original proposal + reject context.
    const archived = archiveStore.read(list[0]!.archivePath);
    expect(archived.archive.kind).toBe("rejected");
    if (archived.archive.kind === "rejected") {
      expect(archived.archive.type).toBe("consolidation");
      expect(archived.archive.decidedBy).toBe("user");
      expect(archived.archive.reason).toBe("not good enough");
    }
  });
});

describe("Pipeline.createBook Hook projection", () => {
  it("preserves malformed Hook text for the desktop format gate", async () => {
    const h = buildHarness();
    h.registry.register(
      makeLlmHandler("architect", {
        storyFrame: "story",
        volumeMap: "volumes",
        roles: "roles",
        bookRules: "rules",
        pendingHooks: "Architect produced no hooks yet.",
        rawResponse: "raw",
      }),
    );
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });

    const proposal = await pipe.createBook({
      bookTitle: "T",
      genre: "G",
      platform: "P",
      targetChapters: 100,
      chapterWordCount: 2000,
    });
    expect(proposal.jsonDelta.bookBiblePatch?.rawPendingHooks).toBe(
      "Architect produced no hooks yet.",
    );
    expect(pipe.pendingBookBibleProposal()).toBeDefined();
    expect(isBlankBook(pipe.runtimeState())).toBe(true);
    expect(() => pipe.approveBookBible()).toThrow();
    expect(pipe.pendingBookBibleProposal()).toBeDefined();
  });

  it("RETIRE-b P7 B1: rejects a V2 book fail-loud before emitting any legacy patch", async () => {
    const h = buildHarness();
    // No architect handler on purpose: the V2 guard must fire before invoke.
    const pipe = new Pipeline({ ...h, bookId: "book-v2" ,
    codexStore: _emptyCodex.store,
  });

    await expect(
      pipe.createBook(
        { bookTitle: "T", genre: "G", platform: "P", targetChapters: 100, chapterWordCount: 2000 },
        undefined,
        2,
      ),
    ).rejects.toThrow(/V2 books do not use the legacy StatePatchProposal flow/);
    // No pending proposal produced; runtime stays blank.
    expect(pipe.pendingBookBibleProposal()).toBeUndefined();
    expect(isBlankBook(pipe.runtimeState())).toBe(true);
  });
});

describe("Pipeline.rejectBookBible archive integration", () => {
  it("archives the book bible and emits archivePath", async () => {
    const h = buildHarness();
    // Mock architect to return ArchitectOutput shape directly. Pipeline
    // builds the StatePatchProposal from this — the proposalId is generated
    // internally with prefix "bb".
    h.registry.register(
      makeLlmHandler("architect", {
        storyFrame: "story",
        volumeMap: "volumes",
        roles: "roles",
        bookRules: "rules",
        pendingHooks: EMPTY_HOOK_TABLE,
        rawResponse: "",
      }),
    );

    const archiveStore = new InMemoryArchiveStore();
    const pipe = new Pipeline({ ...h, bookId: "book-1", archiveStore ,
    codexStore: _emptyCodex.store,
  });

    const proposal = await pipe.createBook({
      bookTitle: "T",
      genre: "G",
      platform: "P",
      targetChapters: 100,
      chapterWordCount: 2000,
    });
    expect(pipe.pendingBookBibleProposal()).toBeDefined();

    pipe.rejectBookBible("want a different protagonist", "user");
    expect(pipe.pendingBookBibleProposal()).toBeUndefined();

    // Archive recorded the rejected book bible. Filter by type to
    // discriminate from any other archives in the store.
    const list = archiveStore.list({
      kind: "rejected",
      type: "book-bible",
    });
    expect(list).toHaveLength(1);
    expect(list[0]!.type).toBe("book-bible");
    expect(list[0]!.proposalId).toBe(proposal.proposalId);

    // Lifecycle event has archivePath pointing at the archive entry.
    const rejectEvent = h.bus
      .historyOf("proposal.lifecycle")
      .find((e) => e.action === "rejected");
    expect(rejectEvent).toBeDefined();
    expect(rejectEvent!.archivePath).toBe(list[0]!.archivePath);
    expect(rejectEvent!.note).toBe("want a different protagonist");
    expect(rejectEvent!.chapter).toBe(0);

    // Payload includes the original proposal + reject context.
    const archived = archiveStore.read(list[0]!.archivePath);
    expect(archived.archive.kind).toBe("rejected");
    if (archived.archive.kind === "rejected") {
      expect(archived.archive.type).toBe("book-bible");
      expect(archived.archive.decidedBy).toBe("user");
      expect(archived.archive.reason).toBe("want a different protagonist");
    }
  });
});

describe("Pipeline.applyBookBibleDraftTransaction", () => {
  it("applies bookBible to blank state", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    const draft = {
      storyFrame: "frame",
      volumeMap: "map",
      roles: "roles",
      bookRules: "rules",
      pendingHooks: EMPTY_HOOK_TABLE,
    };

    const newState = pipe.applyBookBibleDraftTransaction(draft).state;

    expect(newState.bookBible.storyFrame).toBe("frame");
    expect(isBlankBook(newState)).toBe(false);
  });

  it("overwrites existing bookBible when chapter === 0", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });

    pipe.applyBookBibleDraftTransaction({
      storyFrame: "v1",
      volumeMap: "m1",
      roles: "r1",
      bookRules: "br1",
      pendingHooks: EMPTY_HOOK_TABLE,
    });
    const newState = pipe.applyBookBibleDraftTransaction({
      storyFrame: "v2",
      volumeMap: "m2",
      roles: "r2",
      bookRules: "br2",
      pendingHooks: EMPTY_HOOK_TABLE,
    }).state;

    expect(newState.bookBible.storyFrame).toBe("v2");
  });

  it("transactionally persists the Chapter 0 foundation and restores prior truth on undo", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });

    const committed = pipe.applyBookBibleDraftTransaction({
      storyFrame: "final frame",
      volumeMap: "final map",
      roles: "final roles",
      bookRules: "final rules",
      pendingHooks: EMPTY_HOOK_TABLE,
    });

    expect(committed.state.bookBible.storyFrame).toBe("final frame");
    expect(h.snapshotStore.get(0)?.truth.bookBible.storyFrame).toBe("final frame");
    expect(h.bus.historyOf("proposal.lifecycle")).toHaveLength(0);

    committed.undo();
    committed.undo();
    expect(isBlankBook(pipe.runtimeState())).toBe(true);
    expect(h.snapshotStore.get(0)).toBeUndefined();
  });

  it("RETIRE-b P7 B1: a V2 finalization never populates the legacy mirror", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-v2-final" ,
    codexStore: _emptyCodex.store,
  });

    const committed = pipe.applyBookBibleDraftTransaction(
      {
        storyFrame: "V2 frame",
        volumeMap: "V2 map",
        roles: "SHOULD_NOT_PERSIST_ROLES",
        bookRules: "SHOULD_NOT_PERSIST_RULES",
        pendingHooks: `${EMPTY_HOOK_TABLE}\n| H001 | 门上的红点 | mystery | planted | 0 | 0 | 查清来源 | mid-arc | true | 起手即埋 |`,
      },
      "user",
      2,
    );

    expect(committed.state.bookBible.storyFrame).toBe("V2 frame");
    expect(committed.state.bookBible.roles).toBe("");
    expect(committed.state.bookBible.bookRules).toBe("");
    expect(committed.state.bookBible.rawPendingHooks).toBe("");
    expect(committed.state.hooks).toEqual([]);
    // The persisted snapshot carries the cleared mirror too.
    expect(h.snapshotStore.get(0)?.truth.bookBible.roles).toBe("");
    expect(h.snapshotStore.get(0)?.truth.bookBible.rawPendingHooks).toBe("");
  });

  it("defers the Chapter 0 lifecycle event until the outer transaction commits", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    const transaction = pipe.applyBookBibleDraftTransaction({
      storyFrame: "final frame",
      volumeMap: "final map",
      roles: "final roles",
      bookRules: "final rules",
      pendingHooks: EMPTY_HOOK_TABLE,
    });

    expect(h.bus.historyOf("proposal.lifecycle")).toHaveLength(0);
    transaction.commit();
    transaction.commit();

    expect(h.bus.historyOf("proposal.lifecycle")).toHaveLength(1);
    expect(h.bus.historyOf("proposal.lifecycle")[0]?.action).toBe("applied");
  });

  it("does not report durable Chapter 0 failure when a post-commit listener throws", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    h.bus.on("proposal.lifecycle", () => {
      throw new Error("injected audit listener failure");
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const transaction = pipe.applyBookBibleDraftTransaction({
      storyFrame: "final frame",
      volumeMap: "final map",
      roles: "final roles",
      bookRules: "final rules",
      pendingHooks: EMPTY_HOOK_TABLE,
    });

    expect(() => transaction.commit()).not.toThrow();
    expect(h.snapshotStore.get(0)?.truth.bookBible.storyFrame).toBe("final frame");
    expect(h.bus.historyOf("proposal.lifecycle")).toHaveLength(1);
    expect(consoleError).toHaveBeenCalledWith(
      "[pipeline] post-commit bookBible lifecycle listener failed:",
      expect.any(Error),
    );
    consoleError.mockRestore();
  });

  it("throws when chapter > 0 (locked after Chapter 1)", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1", initialChapter: 1 ,
    codexStore: _emptyCodex.store,
  });

    expect(() =>
      pipe.applyBookBibleDraftTransaction({
        storyFrame: "x",
        volumeMap: "x",
        roles: "x",
        bookRules: "x",
        pendingHooks: EMPTY_HOOK_TABLE,
      }),
    ).toThrow(/locked after chapter/);
  });

  it("applyLiveBibleEdit updates bookBible after chapter 1 while the draft transaction remains locked", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1", initialChapter: 2 ,
    codexStore: _emptyCodex.store,
  });
    const live = {
      storyFrame: "live frame",
      volumeMap: "live map",
      roles: "live roles",
      bookRules: "live rules",
      pendingHooks: EMPTY_HOOK_TABLE,
    };

    expect(() => pipe.applyBookBibleDraftTransaction(live)).toThrow(/locked after chapter/);

    const newState = pipe.applyLiveBibleEdit(live);

    expect(newState.bookBible.storyFrame).toBe("live frame");
    expect(newState.bookBible.volumeMap).toBe("live map");
    expect(newState.bookBible.roles).toBe("live roles");
    expect(newState.bookBible.bookRules).toBe("live rules");
    expect(newState.bookBible.rawPendingHooks).toBe(EMPTY_HOOK_TABLE);
  });

  it("projects canonical hooks through schema defaults", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });
    const pendingHooks = `${EMPTY_HOOK_TABLE}\n| H001 | 门上的红点 | mystery | planted | 0 | 0 | 查清来源 | mid-arc | true | 起手即埋 |`;

    const newState = pipe.applyBookBibleDraftTransaction({
      storyFrame: "frame",
      volumeMap: "map",
      roles: "roles",
      bookRules: "rules",
      pendingHooks,
    }).state;

    expect(newState.hooks).toEqual([
      expect.objectContaining({
        id: "H001",
        description: "门上的红点",
        promoted: false,
        dependsOn: [],
      }),
    ]);
  });

  it("rejects malformed Hook text instead of applying an empty projection", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-1" ,
    codexStore: _emptyCodex.store,
  });

    expect(() => pipe.applyBookBibleDraftTransaction({
      storyFrame: "frame",
      volumeMap: "map",
      roles: "roles",
      bookRules: "rules",
      pendingHooks: "Architect produced no hooks yet.",
    })).toThrow();
    expect(isBlankBook(pipe.runtimeState())).toBe(true);
  });
});

describe("Pipeline.rewind archive integration", () => {
  it("archives dropped chapters and emits archivePath + targetChapter on snapshot event", async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "muses-rewind-arch-"));
    try {
      // FS-backed snapshot + archive stores so dirOf returns real paths and
      // the archive can rename chapter dirs into the rewound bucket.
      const bus = new EventBus();
      const router = new Router({
        defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
        routes: [],
      } satisfies RouterConfig);
      const snapshotStore = new FileSystemSnapshotStore({ rootDir: tmp });
      const archiveStore = new FileSystemArchiveStore({ rootDir: tmp });
      const registry = new AgentRegistry();
      const runtime = makeRuntime(bus);

      const pipe = new Pipeline({
        bus,
        router,
        snapshotStore,
        registry,
        runtime,
        bookId: "book-1",
        archiveStore,
    codexStore: _emptyCodex.store,
  });

      // Commit three chapters directly through the snapshot store to
      // sidestep a full pipeline cycle in this test.
      const truthAt = (n: number): RuntimeState => ({
        ...emptyRuntimeState(),
        worldClock: { currentChapter: n },
      });
      for (const n of [1, 2, 3]) {
        snapshotStore.commit({
          chapter: n,
          text: `Chapter ${n} body.`,
          truth: truthAt(n),
          candidates: null,
          traces: [],
          committedAt: new Date(2026, 4, 21, 12, 0, 0).toISOString(),
          promptVersions: {},
        });
      }

      // Sanity: chapters/0001..0003 exist on disk before rewind.
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0002"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0003"))).toBe(
        true,
      );

      // Rewind to chapter 1: 2 and 3 must move into the archive.
      pipe.rewind(1, "user");

      // Disk side: target stays, dropped chapters are gone from chapters/.
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0002"))).toBe(
        false,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0003"))).toBe(
        false,
      );

      // Archive bucket: chapter folders + manifest landed under
      // .swarm/archive/rewound/<ts>/.
      const rewoundRoot = path.join(tmp, ".swarm", "archive", "rewound");
      const buckets = readdirSync(rewoundRoot);
      expect(buckets).toHaveLength(1);
      const bucket = path.join(rewoundRoot, buckets[0]!);
      expect(
        existsSync(path.join(bucket, "chapters", "0002", "text.md")),
      ).toBe(true);
      expect(
        existsSync(path.join(bucket, "chapters", "0003", "text.md")),
      ).toBe(true);
      expect(existsSync(path.join(bucket, "manifest.json"))).toBe(true);

      // Manifest content lists the dropped chapters in order.
      const manifest = JSON.parse(
        readFileSync(path.join(bucket, "manifest.json"), "utf-8"),
      ) as {
        rewind: { targetChapter: number; droppedChapters: number[] };
      };
      expect(manifest.rewind.targetChapter).toBe(1);
      expect(manifest.rewind.droppedChapters).toEqual([2, 3]);

      // Snapshot event includes targetChapter + archivePath.
      const ev = bus
        .historyOf("snapshot")
        .find((e) => e.action === "rewound");
      expect(ev).toBeDefined();
      expect(ev!.targetChapter).toBe(1);
      expect(ev!.archivePath).toBe(bucket);
    } finally {
      try {
        rmSync(tmp, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors on Windows file locks
      }
    }
  });

  it("InMemorySnapshotStore: archive skipped, no archivePath on event", () => {
    // dirOf returns undefined for the in-memory store → archive call is
    // skipped, snapshot event carries targetChapter but no archivePath.
    const bus = new EventBus();
    const router = new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    } satisfies RouterConfig);
    const snapshotStore = new InMemorySnapshotStore();
    const archiveStore = new InMemoryArchiveStore();
    const registry = new AgentRegistry();
    const runtime = makeRuntime(bus);

    const pipe = new Pipeline({
      bus,
      router,
      snapshotStore,
      registry,
      runtime,
      bookId: "book-1",
      archiveStore,
    codexStore: _emptyCodex.store,
  });

    const truthAt = (n: number): RuntimeState => ({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: n },
    });
    for (const n of [1, 2, 3]) {
      snapshotStore.commit({
        chapter: n,
        text: `Chapter ${n} body.`,
        truth: truthAt(n),
        candidates: null,
        traces: [],
        committedAt: new Date(2026, 4, 21, 12, 0, 0).toISOString(),
        promptVersions: {},
      });
    }

    pipe.rewind(1, "user");

    // Archive store was never called — list is empty.
    expect(archiveStore.list({ kind: "rewound" })).toHaveLength(0);

    const ev = bus
      .historyOf("snapshot")
      .find((e) => e.action === "rewound");
    expect(ev).toBeDefined();
    expect(ev!.targetChapter).toBe(1);
    expect(ev!.archivePath).toBeUndefined();
  });
});

describe("Pipeline.reject failure mode", () => {
  it("preserves pendingProposal if archive throws", async () => {
    // Stub archive store that throws on archiveRejectedProposal. The
    // NoSilentFallback invariant requires Pipeline.reject() to archive BEFORE
    // emitting the lifecycle event and BEFORE clearing pendingProposal. If
    // the archive write fails the user must be able to retry — pending state
    // must NOT be cleared, and the state machine must NOT transition to
    // `failed`.
    const failingStore: ArchiveStore = {
      archiveRejectedProposal: (_input: RejectedArchiveInput): {
        archivePath: string;
      } => {
        throw new Error("disk full");
      },
      archiveRewoundChapters: (_input: RewoundArchiveInput): {
        archivePath: string;
      } => ({ archivePath: "" }),
      list: (_filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] =>
        [],
      read: (_archivePath: string): RejectedArchive | RewoundManifest => {
        throw new Error("never");
      },
    };

    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));

    const pipe = new Pipeline({
      ...h,
      bookId: "book-1",
      archiveStore: failingStore,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    // At this point there is a pending proposal + audit, phase is
    // awaiting_decisions. (reject() is allowed from any phase that has a
    // pendingProposal — the guard is the field, not the phase.)
    const phaseBeforeReject = pipe.phase();

    // First reject attempt: archive throws "disk full". Pipeline must propagate
    // the error and leave pendingProposal intact + state machine untouched.
    expect(() => pipe.reject("test", "user")).toThrow(/disk full/);

    // Calling reject AGAIN should still throw "disk full" — proving
    // pendingProposal wasn't cleared (otherwise the guard would throw
    // "no pending proposal" instead).
    expect(() => pipe.reject("test again", "user")).toThrow(/disk full/);

    // State machine did NOT transition to "failed" — it sits where it was
    // before the failed reject attempt (awaiting_decisions).
    expect(pipe.phase()).toBe(phaseBeforeReject);
    expect(pipe.phase()).not.toBe("failed");
  });
});

describe("Pipeline.rewind failure mode", () => {
  it("preserves snapshots on disk + in memory if archive throws", () => {
    // Stub archive store that throws on archiveRewoundChapters. The
    // NoSilentFallback invariant requires Pipeline.rewind() to archive BEFORE
    // calling snapshotStore.rewind. If the archive write fails the user must
    // be able to retry — chapter folders must stay on disk and the snapshot
    // store must be untouched.
    const tmp = mkdtempSync(path.join(tmpdir(), "muses-rewind-fail-"));
    try {
      const failingStore: ArchiveStore = {
        archiveRejectedProposal: (_input: RejectedArchiveInput): {
          archivePath: string;
        } => ({ archivePath: "" }),
        archiveRewoundChapters: (_input: RewoundArchiveInput): {
          archivePath: string;
        } => {
          throw new Error("disk full");
        },
        list: (_filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] =>
          [],
        read: (_archivePath: string): RejectedArchive | RewoundManifest => {
          throw new Error("never");
        },
      };

      // FS-backed snapshot store on the tmp dir + failing archive store.
      const bus = new EventBus();
      const router = new Router({
        defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
        routes: [],
      } satisfies RouterConfig);
      const snapshotStore = new FileSystemSnapshotStore({ rootDir: tmp });
      const registry = new AgentRegistry();
      const runtime = makeRuntime(bus);

      const pipe = new Pipeline({
        bus,
        router,
        snapshotStore,
        registry,
        runtime,
        bookId: "book-1",
        archiveStore: failingStore,
    codexStore: _emptyCodex.store,
  });

      // Commit chapters 1, 2, 3 directly through the snapshot store.
      const truthAt = (n: number): RuntimeState => ({
        ...emptyRuntimeState(),
        worldClock: { currentChapter: n },
      });
      for (const n of [1, 2, 3]) {
        snapshotStore.commit({
          chapter: n,
          text: `Chapter ${n} body.`,
          truth: truthAt(n),
          candidates: null,
          traces: [],
          committedAt: new Date(2026, 4, 21, 12, 0, 0).toISOString(),
          promptVersions: {},
        });
      }

      // Sanity: chapter folders are present before the rewind attempt.
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0002"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0003"))).toBe(
        true,
      );

      // Rewind attempt: archive throws "disk full". Pipeline must propagate
      // the error and leave snapshotStore.rewind unreached.
      expect(() => pipe.rewind(1, "user")).toThrow(/disk full/);

      // Disk side: ALL chapter folders are still present — archive moved
      // nothing, snapshotStore.rewind was never called.
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0002"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0003"))).toBe(
        true,
      );

      // Snapshot store in-memory state is also untouched — list still has
      // all 3 snapshots, and the latest-chapter pointer is still 3.
      const remaining = snapshotStore.list().map((s) => s.chapter);
      expect(remaining).toEqual([1, 2, 3]);
    } finally {
      try {
        rmSync(tmp, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors on Windows file locks
      }
    }
  });
});

describe("Pipeline archive query pass-through", () => {
  it("Pipeline.listArchives delegates to archiveStore", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));

    const archiveStore = new InMemoryArchiveStore();
    const pipeline = new Pipeline({ ...h, bookId: "book-1", archiveStore ,
    codexStore: _emptyCodex.store,
  });

    pipeline.beginChapter(1);
    await pipeline.plan({});
    pipeline.approvePlanMemo();
    await pipeline.compose({});
    await pipeline.write({});
    await pipeline.extract({});
    await pipeline.reconcile({});
    await pipeline.audit({});
    pipeline.reject("a", "user");

    const list = pipeline.listArchives({ kind: "rejected" });
    expect(list).toHaveLength(1);
    // Verify it matches what archiveStore.list returns directly
    expect(list).toEqual(archiveStore.list({ kind: "rejected" }));
  });

  it("Pipeline.readArchive delegates to archiveStore", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));

    const archiveStore = new InMemoryArchiveStore();
    const pipeline = new Pipeline({ ...h, bookId: "book-1", archiveStore ,
    codexStore: _emptyCodex.store,
  });

    pipeline.beginChapter(1);
    await pipeline.plan({});
    pipeline.approvePlanMemo();
    await pipeline.compose({});
    await pipeline.write({});
    await pipeline.extract({});
    await pipeline.reconcile({});
    await pipeline.audit({});
    pipeline.reject("b", "user");

    const archivePath = pipeline.listArchives()[0]!.archivePath;
    const archive = pipeline.readArchive(archivePath);
    // @ts-expect-error narrowing
    expect(archive.archive.kind).toBe("rejected");
  });
});

describe("Pipeline.rewind target validation", () => {
  it("throws BEFORE archiving when target has no snapshot", () => {
    // Codex P1: rewind(targetChapter) must validate the target exists
    // BEFORE invoking the archive store. Otherwise a caller passing
    // rewind(0) after committing chapters 1-3 would have those chapters
    // archived (folders moved) before the post-rewind throw — a typo
    // becomes destructive. FS-backed snapshot + archive stores here so
    // we can observe the disk-side effect: chapter dirs must remain
    // intact and the rewound archive bucket must NOT be created.
    const tmp = mkdtempSync(path.join(tmpdir(), "muses-rewind-bad-target-"));
    try {
      const bus = new EventBus();
      const router = new Router({
        defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
        routes: [],
      } satisfies RouterConfig);
      const snapshotStore = new FileSystemSnapshotStore({ rootDir: tmp });
      const archiveStore = new FileSystemArchiveStore({ rootDir: tmp });
      const registry = new AgentRegistry();
      const runtime = makeRuntime(bus);

      const pipe = new Pipeline({
        bus,
        router,
        snapshotStore,
        registry,
        runtime,
        bookId: "book-1",
        archiveStore,
    codexStore: _emptyCodex.store,
  });

      // Commit chapters 1, 2, 3 directly through the snapshot store —
      // same pattern the other FS-backed rewind tests use.
      const truthAt = (n: number): RuntimeState => ({
        ...emptyRuntimeState(),
        worldClock: { currentChapter: n },
      });
      for (const n of [1, 2, 3]) {
        snapshotStore.commit({
          chapter: n,
          text: `Chapter ${n} body.`,
          truth: truthAt(n),
          candidates: null,
          traces: [],
          committedAt: new Date(2026, 4, 21, 12, 0, 0).toISOString(),
          promptVersions: {},
        });
      }

      // Sanity: chapter dirs exist before the bad rewind.
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0002"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0003"))).toBe(
        true,
      );

      // rewind(0) — chapter 0 has no snapshot. MUST throw the early
      // validation error and MUST NOT have invoked the archive store.
      expect(() => pipe.rewind(0, "user")).toThrow(
        /no snapshot for chapter 0/,
      );

      // Chapter folders are intact — archive never moved them.
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0002"))).toBe(
        true,
      );
      expect(existsSync(path.join(tmp, ".swarm", "chapters", "0003"))).toBe(
        true,
      );

      // Archive bucket was NOT created — no rewound subdirectory at all.
      const rewoundRoot = path.join(tmp, ".swarm", "archive", "rewound");
      expect(existsSync(rewoundRoot)).toBe(false);

      // Snapshot store in-memory state is also untouched.
      expect(snapshotStore.list().map((s) => s.chapter)).toEqual([1, 2, 3]);
    } finally {
      try {
        rmSync(tmp, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors on Windows file locks
      }
    }
  });
});

describe("Pipeline.editDraft (Subproject C)", () => {
  it("replaces latestChapterText, stays at awaiting_review, emits proposal.lifecycle:edited", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(
      makeLlmHandler("writer", { chapterText: "writer-produced draft" }),
    );
    const pipe = new Pipeline({ ...h, bookId: "book-edit" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    expect(pipe.phase()).toBe("awaiting_review");

    const before = h.bus.historyOf("proposal.lifecycle").length;
    pipe.editDraft({ newText: "user-edited draft text 用户改稿。" });
    // Phase did not move.
    expect(pipe.phase()).toBe("awaiting_review");

    // A proposal.lifecycle:edited event was emitted with actor=user.
    const lifecycle = h.bus.historyOf("proposal.lifecycle");
    expect(lifecycle.length).toBe(before + 1);
    const ev = lifecycle[lifecycle.length - 1]!;
    expect(ev.action).toBe("edited");
    expect(ev.actor).toBe("user");
    expect(ev.proposalId).toMatch(/^user-edit-1-/);
    expect(ev.chapter).toBe(1);
    expect(ev.note).toContain("Manual draft edit");

    // The new text flows downstream into the snapshot via approve(). To
    // verify the replacement actually took effect we run extract/recon/audit
    // then approve and inspect the persisted snapshot text.
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();
    const snap = h.snapshotStore.get(1);
    expect(snap?.text).toBe("user-edited draft text 用户改稿。");
  });

  it("refuses when phase is not awaiting_review (idle)", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-edit-bad-phase" ,
    codexStore: _emptyCodex.store,
  });
    // Still at idle — no draft to replace.
    expect(() => pipe.editDraft({ newText: "anything" })).toThrow(
      /only allowed at awaiting_review/i,
    );
  });

  it("refuses when phase is not awaiting_review (mid-chapter)", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    const pipe = new Pipeline({ ...h, bookId: "book-edit-bad-mid" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({}); // → awaiting_plan_review (Subproject E)
    expect(() => pipe.editDraft({ newText: "x" })).toThrow(
      /only allowed at awaiting_review/i,
    );
  });

  it("rejects empty / whitespace-only text", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-edit-empty" ,
    codexStore: _emptyCodex.store,
  });
    pipe.importChapter({ chapter: 1, text: "现存正文" });
    expect(pipe.phase()).toBe("awaiting_review");
    expect(() => pipe.editDraft({ newText: "" })).toThrow(
      /newText must be non-empty/i,
    );
    expect(() => pipe.editDraft({ newText: "   \n  \t  " })).toThrow(
      /newText must be non-empty/i,
    );
  });

  it("when user-edited, approve() suppresses StyleBaselineStore baseline freeze", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(
      makeLlmHandler("writer", { chapterText: "AI 草稿，被用户覆盖。" }),
    );
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));

    // Tiny baselineSize so the first chapter would normally freeze.
    const styleBaselineStore = new StyleBaselineStore({
      bookId: "book-edit-style",
      baselineSize: 1,
    });
    const pipe = new Pipeline({
      ...h,
      bookId: "book-edit-style",
      styleBaselineStore,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    // User pulls the rug — replaces the draft entirely.
    pipe.editDraft({ newText: "完全由人写的章节内容，应当不进入风格基线。" });
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();

    // Baseline must NOT have been frozen — user prose was suppressed.
    expect(styleBaselineStore.hasBaseline()).toBe(false);
    expect(styleBaselineStore.pendingCount()).toBe(0);
    // And the only style.drift event we emitted was the "compared" skip
    // marker — never a baseline-frozen.
    const styleEvents = h.bus.historyOf("style.drift");
    expect(styleEvents.length).toBe(1);
    expect(styleEvents[0]!.action).toBe("compared");
    expect(styleEvents[0]!.drift).toBeUndefined();
  });

  it("importChapter also flags userEditedThisChapter — baseline suppressed on approve", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    const styleBaselineStore = new StyleBaselineStore({
      bookId: "book-import-style",
      baselineSize: 1,
    });
    const pipe = new Pipeline({
      ...h,
      bookId: "book-import-style",
      styleBaselineStore,
    codexStore: _emptyCodex.store,
  });
    pipe.importChapter({ chapter: 1, text: "用户从外部带进来的全文。" });
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();
    expect(styleBaselineStore.hasBaseline()).toBe(false);
  });

  it("Pipeline.revise(instruct) runs from awaiting_review without pending audit", async () => {
    // Subproject D: instruct mode lets the user bypass audit entirely.
    // The pipeline must accept revise({mode:"instruct"}) directly after
    // write() lands at awaiting_review.
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "AI 草稿" }));
    h.registry.register(
      makeNoLlmHandler("reviser", {
        mode: "instruct",
        fixedIssueIds: [],
        revisedText: "instruct 改稿后的正文。",
        notes: [],
        rawResponse: "",
      }),
    );
    const pipe = new Pipeline({ ...h, bookId: "book-instruct" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    expect(pipe.phase()).toBe("awaiting_review");
    // No audit was run — revise(instruct) must still work.
    const result = await pipe.revise({
      mode: "instruct",
      instruction: "再冷一点",
      chapterText: "AI 草稿",
      chapterNumber: 1,
      chapterTitle: "测试章",
    });
    expect((result as { mode: string }).mode).toBe("instruct");
    // After revise, pipeline lands at awaiting_review with new text.
    expect(pipe.phase()).toBe("awaiting_review");
  });

  it("Pipeline.revise(audit mode) still requires pending audit", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "AI 草稿" }));
    const pipe = new Pipeline({ ...h, bookId: "book-instruct-guard" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await expect(
      pipe.revise({
        mode: "polish",
        issues: [{ id: "i1" }],
        chapterText: "AI 草稿",
      }),
    ).rejects.toThrow(/no pending audit/i);
  });

  it("Pipeline.revise(instruct) refuses from idle phase", async () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-instruct-bad-phase" ,
    codexStore: _emptyCodex.store,
  });
    await expect(
      pipe.revise({
        mode: "instruct",
        instruction: "改",
        chapterText: "x",
      }),
    ).rejects.toThrow(/awaiting_review or awaiting_decisions/i);
  });

  it("beginChapter resets the userEdited flag for the next chapter", async () => {
    // After a user-edited chapter, the next chapter (if AI-produced) must
    // feed normally into the baseline buffer.
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(
      makeLlmHandler("writer", { chapterText: "AI draft 草稿 chapter." }),
    );
    h.registry.register(makeLlmHandler("extractor", {}));
    // Chapter-aware reconciler / auditor so we don't have to re-register
    // mid-test (AgentRegistry rejects double-registration).
    let chapterCounter = 1;
    h.registry.register({
      name: "reconciler",
      invoke: async (_input, ctx) => {
        await invokeRuntimeForTest(ctx, "reconciler");
        return makeProposal(chapterCounter);
      },
    });
    h.registry.register({
      name: "auditor",
      invoke: async (_input, ctx) => {
        await invokeRuntimeForTest(ctx, "auditor");
        return makeAuditReport(chapterCounter);
      },
    });
    const styleBaselineStore = new StyleBaselineStore({
      bookId: "book-edit-reset",
      baselineSize: 1,
    });
    const pipe = new Pipeline({
      ...h,
      bookId: "book-edit-reset",
      styleBaselineStore,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    pipe.editDraft({ newText: "human-written chapter 1 prose 完全人工。" });
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();
    expect(styleBaselineStore.hasBaseline()).toBe(false);

    // Chapter 2: pure AI path, beginChapter clears the flag.
    chapterCounter = 2;
    pipe.beginChapter(2);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();
    // baselineSize=1 → chapter 2 freezes the baseline.
    expect(styleBaselineStore.hasBaseline()).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Subproject G — Pipeline.compose / buildStyleAnchors integration.
// ---------------------------------------------------------------------------

describe("Pipeline.compose — Subproject G enrichment", () => {
  /**
   * A composer stub that captures every input it sees so we can assert
   * the Pipeline injected the right styleBaseline + styleAnchors.
   */
  function captureComposer() {
    const calls: unknown[] = [];
    const handler: AgentHandler<unknown, { input: unknown }> = {
      name: "composer",
      invoke: async (input, _ctx) => {
        calls.push(input);
        return { input };
      },
    };
    return { handler, calls };
  }

  it("injects styleBaseline from the store when caller omitted it", async () => {
    const h = buildHarness();
    const composer = captureComposer();
    h.registry.register(composer.handler);
    h.registry.register(makeNoLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("writer", { chapterText: "x" }));
    const styleBaselineStore = new StyleBaselineStore({
      bookId: "book-style-inject",
      baselineSize: 1,
    });
    // Force-freeze: record one chapter long enough for the baseline.
    styleBaselineStore.recordChapter(
      1,
      "第一段长长的正文。" + "句号。".repeat(50),
    );
    expect(styleBaselineStore.hasBaseline()).toBe(true);

    const pipe = new Pipeline({
      ...h,
      bookId: "book-style-inject",
      styleBaselineStore,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(2);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({ plan: "memo" });

    expect(composer.calls).toHaveLength(1);
    const composerInput = composer.calls[0] as {
      styleBaseline?: unknown;
      plan?: unknown;
    };
    expect(composerInput.plan).toBe("memo"); // caller field preserved
    expect(composerInput.styleBaseline).toBeDefined();
  });

  it("does not inject styleBaseline when none is frozen", async () => {
    const h = buildHarness();
    const composer = captureComposer();
    h.registry.register(composer.handler);
    h.registry.register(makeNoLlmHandler("planner", {}));
    const styleBaselineStore = new StyleBaselineStore({
      bookId: "book-style-empty",
      baselineSize: 3, // never reached
    });
    const pipe = new Pipeline({
      ...h,
      bookId: "book-style-empty",
      styleBaselineStore,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});

    const composerInput = composer.calls[0] as { styleBaseline?: unknown };
    expect(composerInput.styleBaseline).toBeUndefined();
  });

  it("preserves caller-provided styleBaseline (does not overwrite)", async () => {
    const h = buildHarness();
    const composer = captureComposer();
    h.registry.register(composer.handler);
    h.registry.register(makeNoLlmHandler("planner", {}));
    const styleBaselineStore = new StyleBaselineStore({
      bookId: "book-style-override",
      baselineSize: 1,
    });
    styleBaselineStore.recordChapter(
      1,
      "store-baseline 来源章节。" + "句。".repeat(30),
    );
    const pipe = new Pipeline({
      ...h,
      bookId: "book-style-override",
      styleBaselineStore,
    codexStore: _emptyCodex.store,
  });
    const callerBaseline = { sentinel: "caller-passed" };
    pipe.beginChapter(2);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({ styleBaseline: callerBaseline });
    const composerInput = composer.calls[0] as { styleBaseline?: unknown };
    expect(composerInput.styleBaseline).toBe(callerBaseline);
  });

  it("auto-builds styleAnchors from recent committed chapters", async () => {
    const h = buildHarness();
    const composer = captureComposer();
    h.registry.register(composer.handler);
    h.registry.register(makeNoLlmHandler("planner", {}));
    h.registry.register(
      makeLlmHandler("writer", { chapterText: "writer wrote chapter 2 text." }),
    );
    h.registry.register(makeLlmHandler("extractor", { chapter: 2 }));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(2)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(2)));

    // Pre-seed the snapshot store with two committed chapters.
    h.snapshotStore.commit({
      chapter: 1,
      text: "第一章正文：" + "啊".repeat(800),
      truth: emptyRuntimeState(),
      candidates: null,
      traces: [],
      committedAt: "2026-05-21T00:00:00Z",
      promptVersions: {},
    });
    h.snapshotStore.commit({
      chapter: 2,
      text: "第二章正文：" + "嗯".repeat(800),
      truth: emptyRuntimeState(),
      candidates: null,
      traces: [],
      committedAt: "2026-05-21T00:01:00Z",
      promptVersions: {},
    });

    const pipe = new Pipeline({ ...h, bookId: "book-anchors" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    const composerInput = composer.calls[0] as {
      styleAnchors?: Array<{ chapter: number; excerpt: string }>;
    };
    expect(composerInput.styleAnchors).toBeDefined();
    expect(composerInput.styleAnchors).toHaveLength(2);
    // Most recent first.
    expect(composerInput.styleAnchors?.[0]?.chapter).toBe(2);
    expect(composerInput.styleAnchors?.[1]?.chapter).toBe(1);
    expect(composerInput.styleAnchors?.[0]?.excerpt.length).toBeLessThanOrEqual(
      500,
    );
  });

  it("returns [] from buildStyleAnchors when no chapters are committed", async () => {
    const h = buildHarness();
    h.registry.register(makeNoLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    const pipe = new Pipeline({ ...h, bookId: "book-anchors-empty" ,
    codexStore: _emptyCodex.store,
  });
    expect(pipe.buildStyleAnchors(3)).toEqual([]);
  });

  it("buildStyleAnchors honors the count parameter and recency ordering", async () => {
    const h = buildHarness();
    h.registry.register(makeNoLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    for (const ch of [1, 2, 3, 4, 5]) {
      h.snapshotStore.commit({
        chapter: ch,
        text: `chapter ${ch} text ` + "x".repeat(100),
        truth: emptyRuntimeState(),
        candidates: null,
        traces: [],
        committedAt: "2026-05-21T00:00:00Z",
        promptVersions: {},
      });
    }
    const pipe = new Pipeline({ ...h, bookId: "book-anchors-count" ,
    codexStore: _emptyCodex.store,
  });
    const anchors = pipe.buildStyleAnchors(3);
    expect(anchors).toHaveLength(3);
    expect(anchors.map((a) => a.chapter)).toEqual([5, 4, 3]);
  });

  it("buildStyleAnchors with count=0 returns []", async () => {
    const h = buildHarness();
    h.registry.register(makeNoLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.snapshotStore.commit({
      chapter: 1,
      text: "some text",
      truth: emptyRuntimeState(),
      candidates: null,
      traces: [],
      committedAt: "2026-05-21T00:00:00Z",
      promptVersions: {},
    });
    const pipe = new Pipeline({ ...h, bookId: "book-anchors-zero" ,
    codexStore: _emptyCodex.store,
  });
    expect(pipe.buildStyleAnchors(0)).toEqual([]);
  });

  it("preserves caller-provided styleAnchors (does not auto-build)", async () => {
    const h = buildHarness();
    const composer = captureComposer();
    h.registry.register(composer.handler);
    h.registry.register(makeNoLlmHandler("planner", {}));
    // Pre-seed snapshot to prove the caller's value wins.
    h.snapshotStore.commit({
      chapter: 7,
      text: "stored prose 长长长长。",
      truth: emptyRuntimeState(),
      candidates: null,
      traces: [],
      committedAt: "2026-05-21T00:00:00Z",
      promptVersions: {},
    });
    const pipe = new Pipeline({ ...h, bookId: "book-anchors-override" ,
    codexStore: _emptyCodex.store,
  });
    const callerAnchors = [{ chapter: 99, excerpt: "explicit anchor" }];
    pipe.beginChapter(8);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({ styleAnchors: callerAnchors });
    const composerInput = composer.calls[0] as {
      styleAnchors?: ReadonlyArray<{ chapter: number; excerpt: string }>;
    };
    expect(composerInput.styleAnchors).toEqual(callerAnchors);
  });

  it("honors styleAnchorCount from caller input", async () => {
    const h = buildHarness();
    const composer = captureComposer();
    h.registry.register(composer.handler);
    h.registry.register(makeNoLlmHandler("planner", {}));
    for (const ch of [1, 2, 3, 4]) {
      h.snapshotStore.commit({
        chapter: ch,
        text: `chapter ${ch} text ` + "x".repeat(80),
        truth: emptyRuntimeState(),
        candidates: null,
        traces: [],
        committedAt: "2026-05-21T00:00:00Z",
        promptVersions: {},
      });
    }
    const pipe = new Pipeline({ ...h, bookId: "book-anchors-cfg" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(5);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({ styleAnchorCount: 3 });
    const composerInput = composer.calls[0] as {
      styleAnchors?: ReadonlyArray<{ chapter: number; excerpt: string }>;
    };
    expect(composerInput.styleAnchors).toHaveLength(3);
  });

  it("emits composer context sources after context assembly", async () => {
    const h = buildHarness();
    h.registry.register(makeNoLlmHandler("planner", {}));
    h.registry.register(
      makeNoLlmHandler("composer", {
        contextPackage: {
          recentSummaries: [{ chapter: 2, title: "告别站台" }],
          relevantHooks: [{ id: "H001", description: "暗号落地" }],
          relevantCharacters: [{ name: "林秋" }],
        },
        ruleStack: {
          hard: [],
          soft: [],
          diagnostic: [],
          styleSpec: ["[style] baseline"],
        },
        styleAnchors: [{ chapter: 1, excerpt: "anchor" }],
      }),
    );

    const pipe = new Pipeline({ ...h, bookId: "book-context-sources" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(3);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({ runId: "run-c5" });

    const events = h.bus.historyOf("pipeline.composerContext");
    expect(events).toHaveLength(1);
    expect(events[0]?.runId).toBe("run-c5");
    expect(events[0]?.sources).toEqual([
      { kind: "chapter", label: "第 2 章 · 告别站台" },
      { kind: "note", label: "伏笔 H001 · 暗号落地" },
      { kind: "note", label: "角色 · 林秋" },
      { kind: "style", label: "风格基线" },
      { kind: "style", label: "风格锚点 · 第 1 章" },
    ]);
  });

  it("composerContext event carries reason/excerpt/layer from compiled context (PM-3)", () => {
    const compiled = {
      longTerm: [
        {
          layer: "long_term",
          sourceKind: "fact",
          sourceId: "f1",
          reason: "长期锚：世界规则核",
          excerpt: "灵脉不可逆流",
          priority: 800,
          tokensEstimate: 6,
        },
      ],
      recent: [],
      query: [],
      ruleStack: { hard: [], soft: [], diagnostic: [], styleSpec: [], activeOverrides: [] },
      trace: { budgetTokens: 6000, usedTokens: 6, includedCount: 1, dropped: [] },
    };
    const sources = buildComposerSourcesForTest({
      contextPackage: {
        recentSummaries: [],
        relevantHooks: [],
        relevantCharacters: [],
        relevantFacts: [],
      },
      ruleStack: { styleSpec: [] },
      styleAnchors: [],
      compiled,
    });
    const rich = sources.find((s) => s.excerpt === "灵脉不可逆流");
    expect(rich).toBeDefined();
    expect(rich?.layer).toBe("long_term");
    expect(rich?.reason).toContain("世界规则");
  });

  it("includes Bible role profiles (relevantRoles) as composer sources", () => {
    const sources = buildComposerSourcesForTest({
      contextPackage: {
        recentSummaries: [],
        relevantHooks: [],
        relevantCharacters: [],
        relevantRoles: [
          { name: "叶一", content: "## 核心标签\n坚毅" },
          { name: "赵伯", content: "## 人物小传\n村长" },
        ],
        relevantFacts: [],
      },
      ruleStack: { styleSpec: [] },
      styleAnchors: [],
    });
    const labels = sources.map((s) => s.label);
    expect(labels).toContain("角色设定 · 叶一");
    expect(labels).toContain("角色设定 · 赵伯");
  });

  it("includes the unique Writer Codex package as composer sources", () => {
    const sources = buildComposerSourcesForTest({
      contextPackage: {
        recentSummaries: [],
        relevantHooks: [],
        relevantCharacters: [],
        relevantRoles: [],
      },
      writerCodexContext: {
        selectedCharacters: [{ name: "沈砚" }],
        cheats: [{ name: "鉴物系统" }],
        glossary: [{ name: "灵气" }],
      },
      ruleStack: { styleSpec: [] },
      styleAnchors: [],
    });
    expect(sources.map((source) => source.label)).toEqual([
      "Codex 角色 · 沈砚",
      "Codex 金手指 · 鉴物系统",
      "Codex 术语 · 灵气",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Subproject E — Planner memo approval gate.
// ---------------------------------------------------------------------------

describe("Pipeline.approvePlanMemo / rejectPlanMemo (Subproject E)", () => {
  it("plan() halts at awaiting_plan_review (not awaiting_compose) and caches the memo", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", { goal: "memo body" }));
    const pipe = new Pipeline({ ...h, bookId: "book-e-plan" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    const result = await pipe.plan({});
    expect(pipe.phase()).toBe("awaiting_plan_review");
    // The memo is cached and readable while awaiting approval.
    expect(pipe.pendingPlanMemoView()).toBe(result);
  });

  it("approvePlanMemo() transitions to awaiting_compose, clears the memo, emits approved", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", { memo: "hi" }));
    h.registry.register(makeNoLlmHandler("composer", { ok: true }));
    const pipe = new Pipeline({ ...h, bookId: "book-e-approve" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});

    const returned = pipe.approvePlanMemo();
    // The returned memo matches the one cached for visibility.
    expect(returned).toEqual({ memo: "hi" });
    expect(pipe.phase()).toBe("awaiting_compose");
    expect(pipe.pendingPlanMemoView()).toBeUndefined();

    const lifecycle = h.bus.historyOf("proposal.lifecycle");
    const approved = lifecycle.find(
      (e) => e.action === "approved" && e.proposalId === "plan-memo-1",
    );
    expect(approved).toBeDefined();
    expect(approved?.actor).toBe("user");

    // Compose can run from here.
    await expect(pipe.compose({})).resolves.toBeDefined();
    expect(pipe.phase()).toBe("awaiting_write");
  });

  it("rejectPlanMemo() transitions to failed, archives the memo, emits rejected", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", { memo: "bad memo" }));
    const archiveStore = new InMemoryArchiveStore();
    const pipe = new Pipeline({
      ...h,
      bookId: "book-e-reject",
      archiveStore,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(2);
    await pipe.plan({});
    expect(pipe.phase()).toBe("awaiting_plan_review");

    pipe.rejectPlanMemo("memo wrote a different scene than I wanted");
    expect(pipe.phase()).toBe("failed");
    expect(pipe.pendingPlanMemoView()).toBeUndefined();

    // Archive recorded the rejected memo under the chapter-proposal kind.
    const list = archiveStore.list({ kind: "rejected" });
    expect(list).toHaveLength(1);
    expect(list[0]!.proposalId).toBe("plan-memo-2");

    // Lifecycle event surfaces the archive path + reason.
    const rejected = h.bus
      .historyOf("proposal.lifecycle")
      .find((e) => e.action === "rejected");
    expect(rejected).toBeDefined();
    expect(rejected!.note).toBe("memo wrote a different scene than I wanted");
    expect(rejected!.archivePath).toBe(list[0]!.archivePath);

    // The archived payload carries the memo JSON in yamlPatch (v1 wrapping).
    const archive = archiveStore.read(list[0]!.archivePath);
    if (archive.archive.kind === "rejected") {
      expect(
        (archive as RejectedArchive).proposal.diffView.yamlPatch,
      ).toContain("bad memo");
    }
  });

  it("compose() refuses when phase is awaiting_plan_review (no approval yet)", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", { memo: "x" }));
    h.registry.register(makeNoLlmHandler("composer", {}));
    const pipe = new Pipeline({ ...h, bookId: "book-e-guard" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    expect(pipe.phase()).toBe("awaiting_plan_review");
    // Composer can't run without approval — the state machine rejects the
    // illegal awaiting_plan_review → composing edge.
    await expect(pipe.compose({})).rejects.toThrow(
      /illegal pipeline transition/i,
    );
  });

  it("approvePlanMemo without pending memo throws", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-e-noapp" ,
    codexStore: _emptyCodex.store,
  });
    expect(() => pipe.approvePlanMemo()).toThrow(/no pending plan memo/i);
  });

  it("rejectPlanMemo without pending memo throws", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-e-norej" ,
    codexStore: _emptyCodex.store,
  });
    expect(() => pipe.rejectPlanMemo("nope")).toThrow(/no pending plan memo/i);
  });

  it("re-plan from awaiting_plan_review goes back through planning and lands at awaiting_plan_review", async () => {
    // Subproject E: the user can ask for a fresh memo without rejecting
    // (e.g. they want a different angle). plan() is callable from
    // awaiting_plan_review; the second invocation replaces the cached
    // memo and the phase stays at awaiting_plan_review afterward.
    const h = buildHarness();
    let counter = 0;
    h.registry.register({
      name: "planner",
      invoke: async () => ({ attempt: ++counter }),
    });
    const pipe = new Pipeline({ ...h, bookId: "book-e-replan" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    const first = await pipe.plan({});
    expect(first).toEqual({ attempt: 1 });
    expect(pipe.phase()).toBe("awaiting_plan_review");

    // Second plan — re-roll. Allowed via the awaiting_plan_review →
    // awaiting_plan edge.
    const second = await pipe.plan({});
    expect(second).toEqual({ attempt: 2 });
    expect(pipe.phase()).toBe("awaiting_plan_review");
    expect(pipe.pendingPlanMemoView()).toEqual({ attempt: 2 });
  });

  it("beginChapter clears any in-flight plan memo from a prior cycle", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", { memo: "first" }));
    const pipe = new Pipeline({ ...h, bookId: "book-e-clear" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    // Drive through to completed so we can beginChapter(2) cleanly.
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "正文" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(1)));
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    pipe.approve();
    expect(pipe.phase()).toBe("completed");

    pipe.beginChapter(2);
    expect(pipe.pendingPlanMemoView()).toBeUndefined();
  });

  it("rejectPlanMemo preserves pendingPlanMemo if the archive write throws", async () => {
    // Mirrors the failure-mode contract for reject() / rejectBookBible:
    // archive-first, then state change + lifecycle. If archive throws, the
    // user must be able to retry — pendingPlanMemo and phase stay put.
    const failingStore: ArchiveStore = {
      archiveRejectedProposal: (_input: RejectedArchiveInput): {
        archivePath: string;
      } => {
        throw new Error("disk full");
      },
      archiveRewoundChapters: (_input: RewoundArchiveInput): {
        archivePath: string;
      } => ({ archivePath: "" }),
      list: (_filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] =>
        [],
      read: (_archivePath: string): RejectedArchive | RewoundManifest => {
        throw new Error("never");
      },
    };
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", { memo: "x" }));
    const pipe = new Pipeline({
      ...h,
      bookId: "book-e-archive-fail",
      archiveStore: failingStore,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    await pipe.plan({});
    expect(pipe.phase()).toBe("awaiting_plan_review");

    expect(() => pipe.rejectPlanMemo("bad", "user")).toThrow(/disk full/);
    // Retry must still hit the same throw — proving pendingPlanMemo
    // wasn't cleared and the phase didn't move to failed.
    expect(() => pipe.rejectPlanMemo("bad", "user")).toThrow(/disk full/);
    expect(pipe.phase()).toBe("awaiting_plan_review");
    expect(pipe.pendingPlanMemoView()).toEqual({ memo: "x" });
  });
});

describe("Pipeline.invokeAgent — AbortSignal propagation (P3-2-1.5)", () => {
  it("resetAfterAbort lets beginChapter retry the same chapter after abort at plan review", async () => {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", { memo: "draft plan" }));
    const pipe = new Pipeline({ ...h, bookId: "book-abort-retry" ,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(3);
    await pipe.plan({});
    expect(pipe.phase()).toBe("awaiting_plan_review");

    pipe.resetAfterAbort();
    expect(pipe.phase()).toBe("idle");
    expect(pipe.chapter()).toBe(3);

    const resetTransition = h.bus.historyOf("pipeline.transition").at(-1);
    expect(resetTransition).toMatchObject({
      from: "awaiting_plan_review",
      to: "idle",
      chapter: 3,
    });

    expect(() => pipe.beginChapter(3)).not.toThrow();
    expect(pipe.phase()).toBe("idle");
    expect(pipe.chapter()).toBe(3);
  });

  it("threads signal into AgentContext and re-throws AbortError as PipelineAbortError with cause", async () => {
    const h = buildHarness();
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;

    h.registry.register({
      name: "planner",
      invoke: async (_input: unknown, ctx: AgentContext): Promise<unknown> => {
        observedSignal = ctx.signal;
        await invokeRuntimeForTest(ctx, "planner");
        return { ok: true };
      },
    });

    const pipe = new Pipeline({ ...h, bookId: "book-abort" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(1);
    controller.abort();

    let caught: unknown;
    try {
      await (pipe as unknown as PipelineWithInvokeAgentForTest).invokeAgent(
        "planner",
        "planning",
        {},
        controller.signal,
      );
    } catch (e) {
      caught = e;
    }

    expect(observedSignal).toBe(controller.signal);
    expect(caught).toBeInstanceOf(PipelineAbortError);
    if (!(caught instanceof PipelineAbortError)) {
      throw new Error("expected PipelineAbortError");
    }
    expect(caught.name).toBe("PipelineAbortError");
    expect(caught.cause).toMatchObject({ name: "AbortError" });
  });

  it("createBook with pre-aborted signal rejects with PipelineAbortError", async () => {
    const h = buildHarness();
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;

    h.registry.register({
      name: "architect",
      invoke: async (_input: unknown, ctx: AgentContext): Promise<unknown> => {
        observedSignal = ctx.signal;
        await invokeRuntimeForTest(ctx, "architect");
        return {
          storyFrame: "story",
          volumeMap: "volume",
          roles: "roles",
          bookRules: "rules",
          pendingHooks: EMPTY_HOOK_TABLE,
          rawResponse: "raw",
        };
      },
    });

    const pipe = new Pipeline({ ...h, bookId: "book-create-abort" ,
    codexStore: _emptyCodex.store,
  });
    controller.abort();

    await expect(
      pipe.createBook(
        {
          bookTitle: "test",
          genre: "test",
          platform: "test",
          targetChapters: 100,
          chapterWordCount: 3000,
        },
        controller.signal,
      ),
    ).rejects.toBeInstanceOf(PipelineAbortError);
    expect(observedSignal).toBe(controller.signal);
  });

  it("allows hot-swapping the router via setRouter", () => {
    const h = buildHarness();
    const pipe = new Pipeline({ ...h, bookId: "book-hot-swap" ,
    codexStore: _emptyCodex.store,
  });
    const initialRouter = pipe.router;
    expect(initialRouter).toBe(h.router);

    const newRouter = new Router({
      defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
      routes: [],
    });
    pipe.setRouter(newRouter);
    expect(pipe.router).toBe(newRouter);
  });
});

describe("Audit Token Economy v1: verificationScope stash + lifecycle", () => {
  it("revise stashes the re-audit scope; it survives extract/reconcile and a fresh audit clears it", async () => {
    const h = buildHarness();
    const auditReport: AuditReport = {
      ...makeAuditReport(1, false),
      issues: [
        {
          id: "ps-1",
          severity: "warn",
          dimension: "AI Tells",
          description: "套话",
          module: "prose-surface",
          majorCategory: "prose_surface",
        },
      ],
    };
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "草稿" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", auditReport));
    h.registry.register(makeLlmHandler("reviser", {
      mode: "auto",
      fixedIssueIds: ["ps-1"],
      revisedText: "改稿",
      notes: [],
      rawResponse: "",
    }));
    const pipe = new Pipeline({ ...h, bookId: "book-scope" ,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    expect(pipe.verificationScope()).toBeUndefined();

    await pipe.revise({ mode: "auto", chapterText: "草稿" });
    // single prose_surface issue → targeted, empty module subset
    expect(pipe.verificationScope()).toEqual({ level: "targeted", modules: [] });

    // scope survives the (current-flow) re-extract/re-reconcile...
    await pipe.extract({});
    await pipe.reconcile({});
    expect(pipe.verificationScope()).toEqual({ level: "targeted", modules: [] });

    // ...and a fresh audit supersedes it
    await pipe.audit({});
    expect(pipe.verificationScope()).toBeUndefined();
  });
});

describe("Audit Token Economy v1: installSynthesizedAudit", () => {
  it("walks the audit transitions without an auditor call and satisfies approve()", async () => {
    const h = buildHarness();
    const auditReport: AuditReport = {
      ...makeAuditReport(1, false),
      issues: [
        {
          id: "ps-1",
          severity: "warn",
          dimension: "AI Tells",
          description: "套话",
          module: "prose-surface",
          majorCategory: "prose_surface",
          evidence: "他知道",
        },
      ],
    };
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "他知道这是陷阱。" }));
    h.registry.register(makeLlmHandler("extractor", {}));
    h.registry.register(makeLlmHandler("reconciler", makeProposal(1)));
    h.registry.register(makeLlmHandler("auditor", auditReport));
    h.registry.register(makeLlmHandler("reviser", {
      mode: "auto",
      fixedIssueIds: ["ps-1"],
      revisedText: "他看出这是陷阱。",
      notes: [],
      rawResponse: "",
    }));
    const pipe = new Pipeline({ ...h, bookId: "book-synth" ,
    codexStore: _emptyCodex.store,
  });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.extract({});
    await pipe.reconcile({});
    await pipe.audit({});
    await pipe.revise({ mode: "auto", chapterText: "他知道这是陷阱。" });
    // current flow: re-extract + re-reconcile, then install the synthesized
    // report in place of an LLM re-audit.
    await pipe.extract({});
    await pipe.reconcile({});
    const auditorCallsBefore = h.bus
      .historyOf("llm.call")
      .filter((e) => (e as { agent?: string }).agent === "auditor").length;
    const synthesized = synthesizeTargetedAudit(auditReport, auditReport.issues, "他看出这是陷阱。");
    const installed = pipe.installSynthesizedAudit(synthesized);
    expect(installed.passed).toBe(true);
    expect(pipe.verificationScope()).toBeUndefined();
    const auditorCallsAfter = h.bus
      .historyOf("llm.call")
      .filter((e) => (e as { agent?: string }).agent === "auditor").length;
    expect(auditorCallsAfter).toBe(auditorCallsBefore); // no LLM call
    // approve() preconditions hold exactly as after a real audit
    const state = pipe.approve();
    expect(state).toBeDefined();
  });
});

describe("Component 5 v4: background extraction chain + smallCa surface", () => {
  function chainHarness(opts: { reconcilerWarnings?: number; failExtractor?: boolean } = {}) {
    const h = buildHarness();
    const warnings = Array.from({ length: opts.reconcilerWarnings ?? 0 }, (_, i) => ({
      id: `scw-${i}`,
      kind: "missing_transition",
      severity: "warn",
      subject: "林秋",
      predicateFamily: "location",
      oldFactIds: ["tf-old"],
      newFactIds: [`tf-new-${i}`],
      chapters: [6, 7],
      explanation: "缺过渡",
      suggestedAction: "补桥段",
    }));
    const proposal = {
      ...makeProposal(7),
      storyConflictWarnings: warnings,
      riskBrief: { riskLevel: warnings.length > 0 ? "medium" : "low", reasons: [] },
    };
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "草稿" }));
    if (opts.failExtractor) {
      h.registry.register({
        name: "extractor",
        invoke: async () => { throw new Error("extractor exploded"); },
      });
    } else {
      h.registry.register(makeLlmHandler("extractor", { temporalFacts: [] }));
    }
    h.registry.register(makeLlmHandler("reconciler", proposal));
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(7, true)));
    const pipe = new Pipeline({ ...h, bookId: "book-chain" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(7);
    return { h, pipe };
  }

  it("fresh chain: seeds pendingProposal off-phase, reports conflicts", async () => {
    const { pipe } = chainHarness({ reconcilerWarnings: 2 });
    expect(pipe.extractionChainState().status).toBe("idle");
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    const phaseBefore = pipe.phase();
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    expect(pipe.phase()).toBe(phaseBefore); // off the phase machine
    const state = pipe.extractionChainState();
    expect(state.status).toBe("fresh");
    expect(state.conflicts).toBe(2);
  });

  it("failed chain: degraded + degradation event, never throws", async () => {
    const { h, pipe } = chainHarness({ failExtractor: true });
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    const state = pipe.extractionChainState();
    expect(state.status).toBe("degraded");
    expect(state.error).toContain("extractor exploded");
    const degradations = h.bus.historyOf("degradation");
    expect(degradations.some((e) => e.type === "degradation" && e.source === "extraction-chain")).toBe(true);
  });

  it("replacePendingProposal re-runs 小CA over chapter-new facts and refreshes the surface", async () => {
    const { pipe } = chainHarness({ reconcilerWarnings: 1 });
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    expect(pipe.extractionChainState().conflicts).toBe(1);
    // watchdog-edited proposal: no chapter-new facts left → deterministic
    // preflight returns zero warnings → surface refreshes to 0.
    const edited = { ...makeProposal(7) };
    const refreshed = pipe.replacePendingProposal(edited);
    expect(refreshed.storyConflictWarnings).toEqual([]);
    expect(refreshed.riskBrief?.riskLevel).toBe("low");
    expect(pipe.extractionChainState().conflicts).toBe(0);
  });

  it("replacePendingProposal without a seeded chain throws", () => {
    const { pipe } = chainHarness();
    expect(() => pipe.replacePendingProposal(makeProposal(7) as never)).toThrow(/no pending proposal/);
  });

  // Chapter-27 field bug (2026-06-12): revise()'s v3 invalidation cleared the
  // chain-owned pendingProposal, so the handler's post-round watchdog merge
  // (replacePendingProposal) threw "no pending proposal to replace" on the
  // first revise of every watchdog chapter.
  it("revise preserves the chain-owned pendingProposal across the round", async () => {
    const { h, pipe } = chainHarness({ reconcilerWarnings: 1 });
    h.registry.register(makeLlmHandler("reviser", {
      mode: "auto",
      fixedIssueIds: [],
      revisedText: "改稿",
      notes: [],
      rawResponse: "",
    }));
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    expect(pipe.pendingProposalView()).toBeDefined();
    pipe.auditOnly();
    await pipe.audit({});
    await pipe.revise({ mode: "auto", chapterText: "草稿" });
    expect(pipe.pendingProposalView()).toBeDefined();
    expect(() => pipe.replacePendingProposal({ ...makeProposal(7) })).not.toThrow();
  });

  it("revise keeps the v3 invalidation when the chain is idle (repair-lane shape)", async () => {
    const { h, pipe } = chainHarness();
    h.registry.register(makeLlmHandler("reviser", {
      mode: "auto",
      fixedIssueIds: [],
      revisedText: "改稿",
      notes: [],
      rawResponse: "",
    }));
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    // v3 ordering (大CA / repair-lane shape): in-phase extract + reconcile,
    // no background chain — chain status stays idle.
    await pipe.extract({});
    await pipe.reconcile({});
    expect(pipe.extractionChainState().status).toBe("idle");
    expect(pipe.pendingProposalView()).toBeDefined();
    await pipe.audit({});
    await pipe.revise({ mode: "auto", chapterText: "草稿" });
    expect(pipe.pendingProposalView()).toBeUndefined();
  });

  it("beginChapter resets the chain state", async () => {
    const { pipe } = chainHarness();
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    expect(pipe.extractionChainState().status).toBe("fresh");
    pipe.beginChapter(8);
    expect(pipe.extractionChainState().status).toBe("idle");
  });
});

// ── Ship4 B3: extraction-chain product cache ────────────────────────────────
describe("Ship4 B3: extraction-chain product cache", () => {
  function countingHarness() {
    const h = buildHarness();
    h.registry.register(makeLlmHandler("planner", {}));
    h.registry.register(makeNoLlmHandler("composer", {}));
    h.registry.register(makeLlmHandler("writer", { chapterText: "草稿" }));
    const counts = { extractor: 0, reconciler: 0 };
    const extractorFlags = { explode: false };
    h.registry.register({
      name: "extractor",
      invoke: async () => {
        counts.extractor += 1;
        if (extractorFlags.explode) throw new Error("extractor exploded");
        return { temporalFacts: [] };
      },
    });
    h.registry.register({
      name: "reconciler",
      invoke: async () => {
        counts.reconciler += 1;
        return makeProposal(7);
      },
    });
    h.registry.register(makeLlmHandler("auditor", makeAuditReport(7, true)));
    const pipe = new Pipeline({ ...h, bookId: "book-cache" ,
    codexStore: _emptyCodex.store,
  });
    pipe.beginChapter(7);
    return { h, pipe, counts, extractorFlags };
  }

  it("same text + same truth: second run reuses cached products", async () => {
    const { h, pipe, counts } = countingHarness();
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    expect(counts).toEqual({ extractor: 1, reconciler: 1 });
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    expect(counts).toEqual({ extractor: 1, reconciler: 1 }); // cache hit — no agent calls
    expect(pipe.extractionChainState().status).toBe("fresh");
    expect(pipe.pendingProposalView()).toBeDefined();
    // adoptProposal re-runs on the hit: lifecycle event per run, drift
    // recomputed against the CURRENT truth (cached products, not cached safety).
    expect(h.bus.historyOf("proposal.lifecycle")).toHaveLength(2);
  });

  it("changed text misses the cache and reruns the full chain", async () => {
    const { pipe, counts } = countingHarness();
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿改" });
    expect(counts).toEqual({ extractor: 2, reconciler: 2 });
  });

  it("degraded run does not populate the cache", async () => {
    const { pipe, counts, extractorFlags } = countingHarness();
    extractorFlags.explode = true;
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    expect(pipe.extractionChainState().status).toBe("degraded");
    extractorFlags.explode = false;
    await pipe.runExtractionChain({ chapterNumber: 7, chapterTitle: "t", chapterText: "草稿" });
    expect(counts.extractor).toBe(2); // second run was NOT served from cache
    expect(pipe.extractionChainState().status).toBe("fresh");
  });

  it("extractionCacheKey folds the truth state into the key", () => {
    const stateA = emptyRuntimeState();
    const keyBase = extractionCacheKey("草稿", stateA);
    expect(extractionCacheKey("草稿", stateA)).toBe(keyBase);
    expect(extractionCacheKey("草稿改", stateA)).not.toBe(keyBase);
    const stateB = { ...stateA, summaries: { "007": "秋雨" } };
    expect(extractionCacheKey("草稿", stateB)).not.toBe(keyBase);
  });
});
