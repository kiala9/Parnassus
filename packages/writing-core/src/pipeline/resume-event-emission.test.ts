/**
 * TBO Ship 1 · B1 — resume 后事件重发定层测试。
 *
 * Backlog B1 claims events.jsonl stops growing after a staged resume.
 * Desktop wiring was verified line-by-line (launchRecoveryRun remounts a
 * fresh recorder + both sinks); this suite pins down whether writing-core
 * re-emits stream/draft events for the RESUMED continuation of a run —
 * mirroring the exact host call order of runFullChapter's resume branch:
 * resetAfterAbort → rehydrateForRetry(targetPhase) → setResumeContinuation
 * → stage call.
 */

import { beforeEach, afterEach, describe, expect, it } from "vitest";
import type { AgentName, RouterConfig } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { Router } from "../routing/router.js";
import type { AgentRuntimeResult } from "../llm/agent-runtime.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { InMemoryDraftStore } from "../draft/draft-store.js";
import {
  AgentRegistry,
  type AgentContext,
  type AgentDelta,
  type AgentHandler,
} from "./agent-registry.js";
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


const PARTIAL_TEXT = "上半章已经写好的部分。";
const RESUMED_TEXT = [
  "上半章已经写好的部分。",
  "",
  "续跑补完的下半章，正文足够长以通过空文本检查。",
].join("\n");

function buildHarness() {
  const bus = new EventBus();
  const router = new Router({
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    routes: [],
  } satisfies RouterConfig);
  const snapshotStore = new InMemorySnapshotStore();
  const registry = new AgentRegistry();
  const runtime = new MockAgentRuntime().setDefault((req): AgentRuntimeResult => ({
    content: "ok",
    sessionId: req.sessionId ?? "session-mock",
    tokens: { prompt: 1, completion: 1 },
  }));
  const draftStore = new InMemoryDraftStore();
  return { bus, router, snapshotStore, registry, runtime, draftStore };
}

/** Writer stub that streams two deltas through ctx.onAgentDelta, like the
 *  real WriterAgent does, and reports whether a continuation was passed. */
function streamingWriter(seen: { continuationFrom?: string }): AgentHandler<unknown, unknown> {
  return {
    name: "writer" as AgentName,
    invoke: async (_input: unknown, ctx: AgentContext) => {
      if (ctx.continuationFrom !== undefined) seen.continuationFrom = ctx.continuationFrom;
      ctx.onAgentDelta?.({ agent: "writer", stage: "writing", kind: "thinking", delta: "思考…" });
      ctx.onAgentDelta?.({ agent: "writer", stage: "writing", kind: "text", delta: RESUMED_TEXT });
      return { chapterTitle: "第三章", chapterText: RESUMED_TEXT };
    },
  };
}

describe("B1 resume event re-emission (core layer)", () => {
  it("write() after resume rehydration re-emits stream deltas and a committed draft-attempt with resume lineage", async () => {
    const h = buildHarness();
    const seen: { continuationFrom?: string } = {};
    h.registry.register(streamingWriter(seen));
    const pipe = new Pipeline({ ...h, bookId: "book-b1" ,
    codexStore: _emptyCodex.store,
  });

    const deltas: AgentDelta[] = [];
    const events: PipelineDraftEvent[] = [];
    // Host resume order (launchRecoveryRun): sinks attached BEFORE the
    // resume branch mutates pipeline state.
    pipe.setStreamSink((d) => deltas.push(d));
    pipe.setDraftEventSink((e) => events.push(e));
    pipe.setActiveRunId("run-resume-1");

    // runFullChapter resume branch, in order:
    pipe.resetAfterAbort();
    pipe.rehydrateForRetry({
      chapter: 3,
      targetPhase: "awaiting_write",
      chapterTitle: "第三章",
    });
    pipe.setResumeContinuation(PARTIAL_TEXT, "attempt-partial-1");

    await pipe.write({});

    // Stream side: the resumed stage's deltas must reach the sink.
    expect(deltas.length).toBeGreaterThanOrEqual(2);
    expect(deltas[0]).toMatchObject({ agent: "writer", stage: "writing" });

    // Draft side: committed attempt with resume lineage must reach the sink.
    const committed = events.filter(
      (e) => e.kind === "draft-attempt" && e.status === "committed",
    );
    expect(committed).toHaveLength(1);
    expect(committed[0]).toMatchObject({
      chapter: 3,
      agent: "writer",
      stage: "writing",
      parentAttemptId: "attempt-partial-1",
    });

    // Continuation actually flowed into the agent context.
    expect(seen.continuationFrom).toBe(PARTIAL_TEXT);
  });

  it("sinks attached to the same pipeline instance keep firing across resetAfterAbort + rehydrate (no silent detach)", async () => {
    const h = buildHarness();
    h.registry.register(streamingWriter({}));
    const pipe = new Pipeline({ ...h, bookId: "book-b1b" ,
    codexStore: _emptyCodex.store,
  });

    const deltas: AgentDelta[] = [];
    pipe.setStreamSink((d) => deltas.push(d));
    pipe.setActiveRunId("run-resume-2");

    // First cycle: normal write.
    pipe.rehydrateForRetry({ chapter: 3, targetPhase: "awaiting_write" });
    await pipe.write({});
    const afterFirst = deltas.length;
    expect(afterFirst).toBeGreaterThan(0);

    // Abort-like reset then resume rehydration — the sink must survive.
    pipe.resetAfterAbort();
    pipe.rehydrateForRetry({ chapter: 3, targetPhase: "awaiting_write" });
    await pipe.write({});
    expect(deltas.length).toBeGreaterThan(afterFirst);
  });
});
