/**
 * TBO Ship 1 · B4 — draft-attempt causeCategory emission tests.
 *
 * Two dimensions must survive to the event stream: attempt type (stage) and
 * termination cause (causeCategory). Covers the writer's NEW failure emit
 * (write() used to throw before any event) and the reviser failClosed call
 * sites' cause mapping.
 */

import { beforeEach, afterEach, describe, expect, it } from "vitest";
import type { AgentName, AuditIssue, AuditReport, RouterConfig } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { Router } from "../routing/router.js";
import type { AgentRuntimeResult } from "../llm/agent-runtime.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { InMemoryDraftStore } from "../draft/draft-store.js";
import { AgentRegistry, type AgentContext, type AgentHandler } from "./agent-registry.js";
import type { PipelineDraftEvent } from "./draft-events.js";
import { Pipeline } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";



let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});
const WRITER_TEXT = "正文足够长的一段，通过空文本检查。";

function buildHarness() {
  const bus = new EventBus();
  const router = new Router({
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    routes: [],
  } satisfies RouterConfig);
  return {
    bus,
    router,
    snapshotStore: new InMemorySnapshotStore(),
    registry: new AgentRegistry(),
    runtime: new MockAgentRuntime().setDefault((req): AgentRuntimeResult => ({
      content: "ok",
      sessionId: req.sessionId ?? "session-mock",
      tokens: { prompt: 1, completion: 1 },
    })),
    draftStore: new InMemoryDraftStore(),
  };
}

function makeHandler<T>(name: AgentName, result: T): AgentHandler<unknown, T> {
  return { name, invoke: async () => result };
}

function makeAuditReport(chapter: number, issues: AuditIssue[]): AuditReport {
  return {
    reportId: `r-${chapter}-1`,
    generatedAt: "2026-07-06T00:00:00Z",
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

const ISSUE: AuditIssue = {
  id: "i1",
  severity: "warn",
  dimension: "Pacing",
  description: "节奏拖沓",
  suggestion: "收紧",
};

function makeProposal(chapter: number) {
  return {
    proposalId: `p-${chapter}-1`,
    generatedAt: "2026-07-06T00:00:00Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0.0.1",
      promptVersion: "0.0.1",
      model: "mock-model",
      provider: "mock",
    },
    chapter,
    jsonDelta: { chapter, worldClockPatch: { currentChapter: chapter }, summaryAppends: [], notes: [] },
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "test",
    decision: "pending",
  };
}

function abortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function registerBaseChain(h: ReturnType<typeof buildHarness>): void {
  h.registry.register(makeHandler("planner", {}));
  h.registry.register(makeHandler("composer", {}));
  h.registry.register(makeHandler("extractor", {}));
  h.registry.register(makeHandler("reconciler", makeProposal(1)));
  h.registry.register(makeHandler("auditor", makeAuditReport(1, [ISSUE])));
}

function buildPipeline(h: ReturnType<typeof buildHarness>) {
  const pipe = new Pipeline({ ...h, bookId: "book-cause" ,
    codexStore: _emptyCodex.store,
  });
  const events: PipelineDraftEvent[] = [];
  pipe.setDraftEventSink((e) => events.push(e));
  pipe.setActiveRunId("run-cause-1");
  return { pipe, events };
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

describe("B4 draft-attempt causeCategory", () => {
  it("writer cancellation emits an aborted writing attempt with causeCategory 'cancelled'", async () => {
    const h = buildHarness();
    registerBaseChain(h);
    h.registry.register({
      name: "writer" as AgentName,
      invoke: async () => {
        throw abortError();
      },
    });
    const { pipe, events } = buildPipeline(h);
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});

    await expect(pipe.write({})).rejects.toThrow();

    const writerEvents = events.filter((e) => e.kind === "draft-attempt" && e.agent === "writer");
    expect(writerEvents).toHaveLength(1);
    expect(writerEvents[0]).toMatchObject({
      stage: "writing",
      status: "aborted",
      causeCategory: "cancelled",
    });
  });

  it("writer generic failure emits a failed writing attempt with causeCategory 'stage-error'", async () => {
    const h = buildHarness();
    registerBaseChain(h);
    h.registry.register({
      name: "writer" as AgentName,
      invoke: async () => {
        throw new Error("boom");
      },
    });
    const { pipe, events } = buildPipeline(h);
    pipe.beginChapter(1);
    await pipe.plan({});
    pipe.approvePlanMemo();
    await pipe.compose({});

    await expect(pipe.write({})).rejects.toThrow("boom");

    const writerEvents = events.filter((e) => e.kind === "draft-attempt" && e.agent === "writer");
    expect(writerEvents).toHaveLength(1);
    expect(writerEvents[0]).toMatchObject({
      stage: "writing",
      status: "failed",
      causeCategory: "stage-error",
    });
  });

  it("reviser abort maps failClosed to status aborted + causeCategory 'cancelled'", async () => {
    const h = buildHarness();
    registerBaseChain(h);
    h.registry.register(makeHandler("writer", { chapterText: WRITER_TEXT }));
    h.registry.register({
      name: "reviser" as AgentName,
      invoke: async () => {
        throw abortError();
      },
    });
    const { pipe, events } = buildPipeline(h);
    await driveToAwaitingDecisions(pipe);

    await expect(
      pipe.revise({ mode: "polish", issues: [ISSUE], chapterText: WRITER_TEXT }),
    ).rejects.toThrow();

    const failed = events.filter(
      (e) => e.kind === "draft-attempt" && e.agent === "reviser" && e.status !== "working",
    );
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      stage: "revising",
      status: "aborted",
      causeCategory: "cancelled",
    });
  });

  it("reviser tool-loop max_tool_errors maps to causeCategory 'tool-fail'", async () => {
    const h = buildHarness();
    registerBaseChain(h);
    h.registry.register(makeHandler("writer", { chapterText: WRITER_TEXT }));
    h.registry.register({
      name: "reviser" as AgentName,
      invoke: async (_input: unknown, _ctx: AgentContext) => ({
        mode: "polish",
        fixedIssueIds: [],
        revisedText: WRITER_TEXT,
        notes: [],
        rawResponse: "",
        toolLoop: { status: "failed", reason: "max_tool_errors", rounds: 3, rawResponse: "" },
      }),
    });
    const { pipe, events } = buildPipeline(h);
    await driveToAwaitingDecisions(pipe);

    await pipe.revise({ mode: "polish", issues: [ISSUE], chapterText: WRITER_TEXT });

    const failed = events.filter(
      (e) => e.kind === "draft-attempt" && e.agent === "reviser" && e.status === "failed",
    );
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ causeCategory: "tool-fail" });
  });
});
