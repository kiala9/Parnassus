import { describe, it, expect } from "vitest";
import { Pipeline } from "./pipeline.js";
import { EventBus } from "../events/event-bus.js";
import type { ChapterSnapshot, SnapshotStore } from "../snapshot/snapshot-store.js";
import { emptyRuntimeState, type RuntimeState } from "@muses/writing-contracts";
import { Router } from "../routing/router.js";
import { AgentRegistry } from "./agent-registry.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";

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
  initialState: RuntimeState;
  intervalChapters?: number;
  registry?: AgentRegistry;
}): Pipeline {
  return new Pipeline({
    bus: new EventBus(),
    router: new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    }),
    snapshotStore: fakeSnapshotStore(),
    registry: opts.registry ?? new AgentRegistry(),
    runtime: new MockAgentRuntime(),
    bookId: "book-1",
    initialState: opts.initialState,
    ...(opts.intervalChapters !== undefined
      ? { continuityAuditIntervalChapters: opts.intervalChapters }
      : {}),
  });
}

function stateAt(currentChapter: number, lastValid?: number): RuntimeState {
  return {
    ...emptyRuntimeState(),
    worldClock: { currentChapter },
    ...(lastValid !== undefined ? { lastValidContinuityAuditChapter: lastValid } : {}),
  };
}

describe("Pipeline continuity gate scheduling (Ship 3.2)", () => {
  it("is due at exactly the configured interval", () => {
    expect(buildPipeline({ initialState: stateAt(10, 0), intervalChapters: 10 }).isContinuityAuditDue()).toBe(true);
  });

  it("is not due before the interval", () => {
    expect(buildPipeline({ initialState: stateAt(9, 0), intervalChapters: 10 }).isContinuityAuditDue()).toBe(false);
  });

  it("counts from the last valid audit, not from chapter 0", () => {
    // chapter 50, audited through 45 → only 5 since → not due at interval 10
    expect(buildPipeline({ initialState: stateAt(50, 45), intervalChapters: 10 }).isContinuityAuditDue()).toBe(false);
    expect(buildPipeline({ initialState: stateAt(55, 45), intervalChapters: 10 }).isContinuityAuditDue()).toBe(true);
  });

  it("uses the default interval (10) when the option is unset", () => {
    expect(buildPipeline({ initialState: stateAt(10, 0) }).isContinuityAuditDue()).toBe(true);
    expect(buildPipeline({ initialState: stateAt(9, 0) }).isContinuityAuditDue()).toBe(false);
  });

  it("window spans marker+1 .. current chapter", () => {
    expect(buildPipeline({ initialState: stateAt(50, 40), intervalChapters: 10 }).continuityAuditWindow())
      .toEqual({ from: 41, to: 50 });
  });

  it("window floors at chapter 1 when there is no prior marker", () => {
    expect(buildPipeline({ initialState: stateAt(10, 0), intervalChapters: 10 }).continuityAuditWindow())
      .toEqual({ from: 1, to: 10 });
  });
});
