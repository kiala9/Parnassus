import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { Pipeline } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";

import { EventBus } from "../events/event-bus.js";
import type { ChapterSnapshot, SnapshotStore } from "../snapshot/snapshot-store.js";
import { emptyRuntimeState, type RuntimeState, type RuntimeStateDelta } from "@muses/writing-contracts";
import { Router } from "../routing/router.js";
import { AgentRegistry } from "./agent-registry.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";

let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});

function fakeSnapshotStore(): SnapshotStore & { committed: ChapterSnapshot[] } {
  const committed: ChapterSnapshot[] = [];
  return {
    committed,
    commit(s) { committed.push(s); },
    get() { return undefined; },
    list() { return committed; },
    rewind() { return undefined; },
    clear() { committed.length = 0; },
    size() { return committed.length; },
    dirOf() { return undefined; },
  } as SnapshotStore & { committed: ChapterSnapshot[] };
}

function buildPipeline(opts: {
  bus: EventBus;
  snapshotStore: SnapshotStore;
  initialState: RuntimeState;
}): Pipeline {
  return new Pipeline({
    bus: opts.bus,
    router: new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    }),
    snapshotStore: opts.snapshotStore,
    registry: new AgentRegistry(),
    runtime: new MockAgentRuntime(),
    bookId: "book-1",
    initialState: opts.initialState,
    codexStore: _emptyCodex.store,
  });
}

describe("PM-5a Pipeline.applyDecisionDelta", () => {
  it("updates truth, commits a snapshot, emits decision.lifecycle", () => {
    const bus = new EventBus();
    const snap = fakeSnapshotStore();
    const pipeline = buildPipeline({ bus, snapshotStore: snap, initialState: emptyRuntimeState() }); // from scaffolding
    const delta: RuntimeStateDelta = {
      chapter: 0, summaryAppends: [], summaryConsolidations: [], notes: [],
      decisionOps: {
        upsert: [{ id: "d1", text: "先写3章再统一改", kind: "process",
          status: "active", decidedAtChapter: 0, sessionId: "s1", createdAt: "t" }],
        setStatus: [],
      },
    };
    const events: string[] = [];
    bus.on("decision.lifecycle", (e) => events.push(e.action));

    const next = pipeline.applyDecisionDelta(delta);

    expect(next.decisions).toHaveLength(1);
    expect(pipeline.runtimeState().decisions[0]!.text).toBe("先写3章再统一改");
    expect(snap.committed).toHaveLength(1);
    expect(snap.committed[0]!.truth.decisions).toHaveLength(1);
    expect(events).toContain("recorded");
  });
});
