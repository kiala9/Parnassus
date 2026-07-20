import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { Pipeline } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";

import { EventBus } from "../events/event-bus.js";
import type { ChapterSnapshot, SnapshotStore } from "../snapshot/snapshot-store.js";
import { emptyRuntimeState, type RuntimeState, type RuntimeStateDelta } from "@muses/writing-contracts";
import { Router } from "../routing/router.js";
import { AgentRegistry } from "./agent-registry.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { buildSecretDelta } from "../memory/secrets.js";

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

describe("PM-6 Pipeline.applySecretDelta", () => {
  it("updates truth, commits a snapshot, and applies setStatus", () => {
    const bus = new EventBus();
    const snap = fakeSnapshotStore();
    const pipeline = buildPipeline({ bus, snapshotStore: snap, initialState: emptyRuntimeState() });
    const { secret, delta } = buildSecretDelta(
      { text: "凶手是管家", revealChapter: 20, kind: "culprit" },
      { secretId: "secret_1", createdAt: "t", decidedAtChapter: 0 },
    );

    const next = pipeline.applySecretDelta(delta);

    expect(next.secrets).toEqual([secret]);
    expect(pipeline.runtimeState().secrets).toEqual([secret]);
    expect(snap.committed).toHaveLength(1);
    expect(snap.committed[0]!.truth.secrets).toEqual([secret]);

    const retractDelta: RuntimeStateDelta = {
      chapter: 0,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      secretOps: { upsert: [], setStatus: [{ id: "secret_1", status: "retracted" }] },
    };
    const retracted = pipeline.applySecretDelta(retractDelta);

    expect(retracted.secrets[0]!.status).toBe("retracted");
    expect(pipeline.runtimeState().secrets[0]!.status).toBe("retracted");
    expect(snap.committed).toHaveLength(2);
    expect(snap.committed[1]!.truth.secrets[0]!.status).toBe("retracted");
  });
});
