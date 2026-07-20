/**
 * Pipeline draft-attempt transaction tests (Ship 5).
 *
 * Registry stubs drive ctx.toolHost.executeTool directly (simulating the
 * agent-side loop, which has its own tests in writing-agents); these tests
 * cover the pipeline transaction: pin head → workspace → guard → CAS
 * publish or fail-closed, plus draft-attempt / edit-op event emission.
 */

import { beforeEach, afterEach, describe, expect, it } from "vitest";
import type {
  AgentName,
  AuditIssue,
  AuditReport,
  RouterConfig,
} from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { Router } from "../routing/router.js";
import type { AgentRuntimeResult } from "../llm/agent-runtime.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { InMemoryDraftStore, draftRevision } from "../draft/draft-store.js";
import {
  AgentRegistry,
  type AgentContext,
  type AgentHandler,
} from "./agent-registry.js";
import type { PipelineDraftEvent } from "./draft-events.js";
import { Pipeline, PipelineAbortError } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";



let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});
const WRITER_TEXT = [
  "第一段开场，铺垫人物与场景，字数要稍微多一些来撑住比例。",
  "",
  "第二段有问题，节奏拖沓需要修。",
  "",
  "第三段收尾，留下钩子等待下一章展开。",
].join("\n");
const FIXED_SEGMENT = "第二段有问题，节奏拖沓需要修。";
const REPLACEMENT = "第二段已经收紧，节奏明快。";

function buildHarness() {
  const bus = new EventBus();
  const router = new Router({
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    routes: [],
  } satisfies RouterConfig);
  const snapshotStore = new InMemorySnapshotStore();
  const registry = new AgentRegistry();
  const runtime = new MockAgentRuntime().setDefault((req): AgentRuntimeResult => {
    if (req.signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }
    return {
      content: "ok",
      sessionId: req.sessionId ?? "session-mock",
      tokens: { prompt: 1, completion: 1 },
    };
  });
  const draftStore = new InMemoryDraftStore();
  return { bus, router, snapshotStore, registry, runtime, draftStore };
}

function makeHandler<T>(name: AgentName, result: T): AgentHandler<unknown, T> {
  return { name, invoke: async () => result };
}

function makeAuditReport(chapter: number, issues: AuditIssue[]): AuditReport {
  return {
    reportId: `r-${chapter}-1`,
    generatedAt: "2026-06-10T00:00:00Z",
    chapter,
    passed: issues.length === 0,
    issues,
    summary: "test",
    generatedBy: {
      agent: { name: "auditor", version: "0.0.1" },
      promptRef: { agent: "auditor", version: "0.0.1", language: "zh", domain: "webnovel" },
      model: "mock-model",
      provider: "mock",
    },
  };
}

function buildIssue(id: string): AuditIssue {
  return {
    id,
    severity: "warn",
    dimension: "Pacing",
    description: "第二段拖沓",
    suggestion: "收紧第二段",
  };
}

function makeProposal(chapter: number) {
  return {
    proposalId: `p-${chapter}-1`,
    generatedAt: "2026-06-10T00:00:00Z",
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

/** Reviser stub: applies one valid edit + finish through ctx.toolHost. */
function toolLoopReviser(
  behavior: "success" | "guard-violation" | "loop-failed" | "edit-without-finish" | "abort",
): AgentHandler {
  return {
    name: "reviser",
    invoke: async (_input: unknown, ctx: AgentContext) => {
      const host = ctx.toolHost;
      if (!host) throw new Error("test reviser stub expected ctx.toolHost");
      if (behavior === "abort") {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      if (behavior === "loop-failed") {
        return {
          mode: "polish",
          fixedIssueIds: [],
          revisedText: host.draft.text,
          notes: [],
          rawResponse: "我直接给你整章正文……",
          toolLoop: { status: "failed", code: "no_tool_calls", reason: "纯文本回复", rounds: 1, rawResponse: "" },
        };
      }
      if (behavior === "edit-without-finish") {
        const start = host.draft.text.indexOf(FIXED_SEGMENT);
        const result = await host.executeTool({
          id: "call-1",
          name: "replace_range",
          arguments: {
            baselineRevision: host.draft.revision,
            charStart: start,
            charEnd: start + FIXED_SEGMENT.length,
            oldText: FIXED_SEGMENT,
            newText: REPLACEMENT,
            issueIds: ["i1"],
            summary: "收紧第二段",
          },
        } as never);
        if (!result.ok) throw new Error(`test edit failed: ${result.content}`);
        return {
          mode: "polish",
          fixedIssueIds: [],
          revisedText: host.draft.text,
          notes: [],
          rawResponse: "",
          toolLoop: {
            status: "failed",
            code: "max_rounds",
            reason: "模型在 5 轮内未调用 finish_revision",
            rounds: 5,
            rawResponse: "",
          },
        };
      }
      const newText = behavior === "guard-violation" ? "" : REPLACEMENT;
      const start = host.draft.text.indexOf(FIXED_SEGMENT);
      const result = await host.executeTool({
        id: "call-1",
        name: behavior === "guard-violation" ? "delete" : "replace_range",
        arguments: {
          baselineRevision: host.draft.revision,
          charStart: behavior === "guard-violation" ? 0 : start,
          charEnd: behavior === "guard-violation" ? host.draft.text.length : start + FIXED_SEGMENT.length,
          oldText: behavior === "guard-violation" ? host.draft.text : FIXED_SEGMENT,
          ...(behavior === "guard-violation" ? {} : { newText }),
          issueIds: ["i1"],
          summary: "收紧第二段",
        },
      } as never);
      if (!result.ok) throw new Error(`test edit failed: ${result.content}`);
      await host.executeTool({
        id: "call-2",
        name: "finish_revision",
        arguments: { fixedIssueIds: ["i1"], summary: "完成" },
      } as never);
      return {
        mode: "polish",
        fixedIssueIds: ["i1"],
        revisedText: host.draft.text,
        notes: [],
        rawResponse: "",
        toolLoop: {
          status: "finished",
          finish: { fixedIssueIds: ["i1"], summary: "完成" },
          rounds: 2,
          rawResponse: "",
        },
      };
    },
  };
}

async function driveToAwaitingDecisions(pipe: Pipeline): Promise<void> {
  pipe.beginChapter(1);
  await pipe.plan({});
  pipe.approvePlanMemo();
  await pipe.compose({});
  await pipe.write({});
  await pipe.extract({});
  await pipe.reconcile({});
  await pipe.audit({});
}

function registerChain(h: ReturnType<typeof buildHarness>, reviser: AgentHandler): void {
  h.registry.register(makeHandler("planner", {}));
  h.registry.register(makeHandler("composer", {}));
  h.registry.register(makeHandler("writer", { chapterText: WRITER_TEXT }));
  h.registry.register(makeHandler("extractor", {}));
  h.registry.register(makeHandler("reconciler", makeProposal(1)));
  h.registry.register(makeHandler("auditor", makeAuditReport(1, [buildIssue("i1")])));
  h.registry.register(reviser);
}

function buildPipeline(h: ReturnType<typeof buildHarness>): {
  pipe: Pipeline;
  events: PipelineDraftEvent[];
} {
  const pipe = new Pipeline({ ...h, bookId: "book-draft" ,
    codexStore: _emptyCodex.store,
  });
  const events: PipelineDraftEvent[] = [];
  pipe.setDraftEventSink((event) => events.push(event));
  pipe.setActiveRunId("run-test-1");
  return { pipe, events };
}

describe("Pipeline draft attempts (Ship 5)", () => {
  it("write() publishes a committed writer attempt + emits draft-attempt committed", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("success"));
    const { pipe, events } = buildPipeline(h);

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});

    const head = h.draftStore.pinHead(1);
    expect(head.text).toBe(WRITER_TEXT);
    const attempts = h.draftStore.listAttempts(1);
    expect(attempts[0]).toMatchObject({ stage: "writing", agent: "writer", status: "committed", runId: "run-test-1" });
    expect(events).toContainEqual(expect.objectContaining({
      kind: "draft-attempt",
      agent: "writer",
      stage: "writing",
      status: "committed",
      revision: head.revision,
    }));
  });

  it("write() after setResumeContinuation links the committed attempt to the partial (Ship 2 lineage)", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("success"));
    const { pipe, events } = buildPipeline(h);

    const partial = h.draftStore.createWriterAttempt({
      runId: "run-staged-0",
      chapter: 1,
      text: "中断前的半截稿",
      status: "aborted",
    });

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    ;(pipe as unknown as {
      setResumeContinuation(partial: string | null, partialAttemptId?: string | null): void
    }).setResumeContinuation("中断前的半截稿", partial.attemptId);
    await pipe.write({});

    const attempts = h.draftStore.listAttempts(1);
    const committed = attempts.find((a) => a.status === "committed" && a.agent === "writer");
    expect(committed?.parentAttemptId).toBe(partial.attemptId);
    expect(events).toContainEqual(expect.objectContaining({
      kind: "draft-attempt",
      agent: "writer",
      status: "committed",
      parentAttemptId: partial.attemptId,
    }));
    expect(h.draftStore.resolvePrevious(1, committed!.attemptId)?.attemptId).toBe(partial.attemptId);
    // head is the committed continuation, not the partial
    expect(h.draftStore.pinHead(1).attemptId).toBe(committed?.attemptId);
  });

  it("write() without a resume continuation leaves parentAttemptId unset", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("success"));
    const { pipe } = buildPipeline(h);

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});

    expect(h.draftStore.listAttempts(1)[0]?.parentAttemptId).toBeUndefined();
  });

  it("importChapter() publishes an import root attempt", () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("success"));
    const { pipe, events } = buildPipeline(h);

    pipe.importChapter({ chapter: 2, text: "导入的章节正文" });

    expect(h.draftStore.pinHead(2).text).toBe("导入的章节正文");
    expect(h.draftStore.listAttempts(2)[0]).toMatchObject({ stage: "import", agent: "importer" });
    expect(events).toContainEqual(expect.objectContaining({
      kind: "draft-attempt",
      agent: "importer",
      status: "committed",
    }));
  });

  it("editDraft() publishes a manual-edit attempt on the current head", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("success"));
    const { pipe, events } = buildPipeline(h);

    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});
    await pipe.write({});
    const writerHead = h.draftStore.pinHead(1);

    pipe.editDraft({ newText: "用户手动改过的正文" });

    const head = h.draftStore.pinHead(1);
    expect(head.text).toBe("用户手动改过的正文");
    const manual = h.draftStore.listAttempts(1).find((a) => a.stage === "manual-edit");
    expect(manual).toMatchObject({
      agent: "user",
      status: "committed",
      parentAttemptId: writerHead.attemptId,
      parentRevision: writerHead.revision,
    });
    expect(events).toContainEqual(expect.objectContaining({
      kind: "draft-attempt",
      agent: "user",
      stage: "manual-edit",
      status: "committed",
    }));
  });

  it("revise(tool path) success → publishes new head, emits events, returns published text", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("success"));
    const { pipe, events } = buildPipeline(h);
    await driveToAwaitingDecisions(pipe);
    const parent = h.draftStore.pinHead(1);

    const out = (await pipe.revise({
      mode: "polish",
      issues: [buildIssue("i1")],
      chapterText: WRITER_TEXT,
    })) as { revisedText: string; fixedIssueIds: readonly string[] };

    const expectedText = WRITER_TEXT.replace(FIXED_SEGMENT, REPLACEMENT);
    expect(out.revisedText).toBe(expectedText);
    expect(out.fixedIssueIds).toEqual(["i1"]);
    const head = h.draftStore.pinHead(1);
    expect(head.text).toBe(expectedText);
    expect(head.revision).toBe(draftRevision(expectedText));
    expect(h.draftStore.resolvePrevious(1, head.attemptId)?.attemptId).toBe(parent.attemptId);

    const working = events.find((e) => e.kind === "draft-attempt" && e.status === "working");
    expect(working).toMatchObject({ agent: "reviser", stage: "revising", parentRevision: parent.revision, issueIds: ["i1"] });
    const committed = events.find(
      (e) => e.kind === "draft-attempt" && e.status === "committed" && e.agent === "reviser",
    );
    expect(committed).toMatchObject({ revision: head.revision });
    const applied = events.filter((e) => e.kind === "edit-op" && e.state === "applied");
    expect(applied.map((e) => (e.kind === "edit-op" ? e.tool : ""))).toEqual([
      "replace_range",
      "finish_revision",
    ]);
    const editOp = applied[0];
    expect(editOp).toMatchObject({
      issueIds: ["i1"],
      summary: "收紧第二段",
      stats: { added: REPLACEMENT.length, removed: FIXED_SEGMENT.length },
    });
    expect(pipe.phase()).toBe("awaiting_review");
  });

  it("revise(tool path) guard failure → failAttempt, head unchanged, parent text returned", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("guard-violation"));
    const { pipe, events } = buildPipeline(h);
    await driveToAwaitingDecisions(pipe);
    const parent = h.draftStore.pinHead(1);

    const out = (await pipe.revise({
      mode: "polish",
      issues: [buildIssue("i1")],
      chapterText: WRITER_TEXT,
    })) as { revisedText: string; fixedIssueIds: readonly string[] };

    expect(out.revisedText).toBe(parent.text);
    expect(out.fixedIssueIds).toEqual([]);
    expect(h.draftStore.pinHead(1)).toEqual(parent);
    const failed = events.find((e) => e.kind === "draft-attempt" && e.status === "failed");
    expect(failed).toBeDefined();
    expect((failed as { reason?: string }).reason).toContain("empty_final_text");
  });

  it("revise(tool path) loop failure → failAttempt, head unchanged, no publish", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("loop-failed"));
    const { pipe, events } = buildPipeline(h);
    await driveToAwaitingDecisions(pipe);
    const parent = h.draftStore.pinHead(1);

    const out = (await pipe.revise({
      mode: "polish",
      issues: [buildIssue("i1")],
      chapterText: WRITER_TEXT,
    })) as { revisedText: string };

    expect(out.revisedText).toBe(parent.text);
    expect(h.draftStore.pinHead(1)).toEqual(parent);
    const failedAttempt = h.draftStore.listAttempts(1).find((a) => a.status === "failed");
    expect(failedAttempt?.failureReason).toContain("纯文本回复");
    expect(events).toContainEqual(expect.objectContaining({ kind: "draft-attempt", status: "failed" }));
  });

  it("revise(tool path) max rounds after evidenced edits → publishes committed attempt", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("edit-without-finish"));
    const { pipe, events } = buildPipeline(h);
    await driveToAwaitingDecisions(pipe);

    const out = (await pipe.revise({
      mode: "polish",
      issues: [buildIssue("i1")],
      chapterText: WRITER_TEXT,
    })) as { revisedText: string; fixedIssueIds: readonly string[] };

    const expectedText = WRITER_TEXT.replace(FIXED_SEGMENT, REPLACEMENT);
    expect(out.revisedText).toBe(expectedText);
    expect(out.fixedIssueIds).toEqual(["i1"]);
    expect(h.draftStore.pinHead(1).text).toBe(expectedText);
    expect(events).toContainEqual(expect.objectContaining({
      kind: "draft-attempt",
      agent: "reviser",
      stage: "revising",
      status: "committed",
      issueIds: ["i1"],
    }));
    expect(events).not.toContainEqual(expect.objectContaining({
      kind: "draft-attempt",
      agent: "reviser",
      stage: "revising",
      status: "failed",
      reason: expect.stringContaining("finish_revision"),
    }));
  });

  it("revise(tool path) user abort → attempt aborted + PipelineAbortError rethrown", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("abort"));
    const { pipe, events } = buildPipeline(h);
    await driveToAwaitingDecisions(pipe);
    const parent = h.draftStore.pinHead(1);

    await expect(
      pipe.revise({ mode: "polish", issues: [buildIssue("i1")], chapterText: WRITER_TEXT }),
    ).rejects.toBeInstanceOf(PipelineAbortError);

    expect(h.draftStore.pinHead(1)).toEqual(parent);
    expect(events).toContainEqual(expect.objectContaining({
      kind: "draft-attempt",
      status: "aborted",
    }));
  });

  it("revise without draftStore → legacy path (reviser receives no toolHost)", async () => {
    const h = buildHarness();
    let sawToolHost: unknown = "unset";
    registerChain(h, {
      name: "reviser",
      invoke: async (_input: unknown, ctx: AgentContext) => {
        sawToolHost = ctx.toolHost;
        return { mode: "polish", fixedIssueIds: ["i1"], revisedText: "legacy 改稿", notes: [], rawResponse: "" };
      },
    });
    const pipe = new Pipeline({
      bus: h.bus,
      router: h.router,
      snapshotStore: h.snapshotStore,
      registry: h.registry,
      runtime: h.runtime,
      bookId: "book-legacy",
    codexStore: _emptyCodex.store,
  });
    await driveToAwaitingDecisions(pipe);

    const out = (await pipe.revise({
      mode: "polish",
      issues: [buildIssue("i1")],
      chapterText: WRITER_TEXT,
    })) as { revisedText: string };

    expect(sawToolHost).toBeUndefined();
    expect(out.revisedText).toBe("legacy 改稿");
  });

  it("revise(tool path) with no existing head seeds an import root from input.chapterText", async () => {
    const h = buildHarness();
    registerChain(h, toolLoopReviser("success"));
    const { pipe, events } = buildPipeline(h);
    await driveToAwaitingDecisions(pipe);
    // simulate a restored run whose draft store has no attempts
    const freshStore = new InMemoryDraftStore();
    (pipe as unknown as { draftStore: InMemoryDraftStore }).draftStore = freshStore;

    await pipe.revise({ mode: "polish", issues: [buildIssue("i1")], chapterText: WRITER_TEXT });

    const attempts = freshStore.listAttempts(1);
    expect(attempts[0]).toMatchObject({ stage: "import", agent: "importer", status: "committed" });
    expect(attempts.at(-1)).toMatchObject({ stage: "revising", agent: "reviser", status: "committed" });
    expect(events).toContainEqual(expect.objectContaining({
      kind: "draft-attempt",
      agent: "importer",
      status: "committed",
    }));
  });
});

describe("Component 5 v4: per-edit feed-dog emission", () => {
  function impactReviser(withImpact: boolean): AgentHandler {
    return {
      name: "reviser",
      invoke: async (_input: unknown, ctx: AgentContext) => {
        const host = ctx.toolHost;
        if (!host) throw new Error("expected toolHost");
        await host.executeTool({
          id: "call-1",
          name: "replace_range",
          arguments: {
            baselineRevision: host.draft.revision,
            oldText: FIXED_SEGMENT,
            newText: REPLACEMENT,
            issueIds: ["i1"],
            summary: "收紧第二段",
            ...(withImpact
              ? { entityImpact: { kind: "modified", entities: ["节奏线"], note: "事实层变更" } }
              : {}),
          },
        } as never);
        return {
          mode: "polish",
          fixedIssueIds: ["i1"],
          revisedText: host.draft.text,
          notes: [],
          rawResponse: "",
          toolLoop: {
            status: "finished",
            finish: { fixedIssueIds: ["i1"], summary: "完成" },
            rounds: 1,
            rawResponse: "",
          },
        };
      },
    };
  }

  it("a successful edit with entityImpact fires onFeedDog with the new-text anchor", async () => {
    const h = buildHarness();
    registerChain(h, impactReviser(true));
    const drafts: Array<{ kind: string; entities: readonly string[]; anchor: string | undefined }> = [];
    const pipe = new Pipeline({
      ...h,
      bookId: "book-dog",
      onFeedDog: (d) => drafts.push({ kind: d.kind, entities: d.entities, anchor: d.spans[0]?.anchorText }),
    codexStore: _emptyCodex.store,
  });
    pipe.setActiveRunId("run-dog-1");

    await driveToAwaitingDecisions(pipe);
    await pipe.revise({ mode: "auto", issues: [buildIssue("i1")] });

    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toEqual({
      kind: "modified",
      entities: ["节奏线"],
      anchor: REPLACEMENT,
    });
  });

  it("an edit without a declaration emits nothing", async () => {
    const h = buildHarness();
    registerChain(h, impactReviser(false));
    const drafts: unknown[] = [];
    const pipe = new Pipeline({ ...h, bookId: "book-dog-2", onFeedDog: (d) => drafts.push(d) ,
    codexStore: _emptyCodex.store,
  });
    pipe.setActiveRunId("run-dog-2");

    await driveToAwaitingDecisions(pipe);
    await pipe.revise({ mode: "auto", issues: [buildIssue("i1")] });

    expect(drafts).toHaveLength(0);
  });
});
