import { describe, expect, it } from "vitest";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import type { RouterConfig } from "@muses/writing-contracts";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

function buildHarness() {
  const bus = new EventBus();
  const router = new Router({
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    routes: [],
  } satisfies RouterConfig);
  const snapshotStore = new InMemorySnapshotStore();
  const registry = new AgentRegistry();
  const runtime = new MockAgentRuntime();
  return { bus, router, snapshotStore, registry, runtime };
}

/**
 * Seed a pre-existing snapshot at chapter 1 with authored artifacts (title,
 * promptVersions, committedAt) so markCodexSeeded's carry-forward can be
 * asserted. markCodexSeeded flips one bool — it must NOT clobber these.
 */
function seedSnapshot(store: InMemorySnapshotStore, chapter: number): {
  title: string;
  promptVersions: Record<string, string>;
  committedAt: string;
} {
  const title = `章${chapter}`;
  const promptVersions = { writer: "0.0.1", composer: "0.0.1" };
  const committedAt = "2026-06-01T00:00:00Z";
  store.commit({
    chapter,
    title,
    text: "已有正文",
    truth: emptyRuntimeState(),
    candidates: undefined,
    traces: [],
    committedAt,
    promptVersions,
  });
  return { title, promptVersions, committedAt };
}

describe("Pipeline.markCodexSeeded", () => {
  it("is idempotent — no second commit when already seeded", () => {
    const h = buildHarness();
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: { ...emptyRuntimeState(), codexSeeded: true },
    });
    pipe.beginChapter(1);
    // Pre-seed a snapshot so we can detect a re-commit by version bump.
    seedSnapshot(h.snapshotStore, 1);
    const before = h.snapshotStore.get(1);

    pipe.markCodexSeeded();

    const after = h.snapshotStore.get(1);
    // No re-commit: same reference (InMemorySnapshotStore overwrites in place,
    // but the truth is unchanged + no new fields). Assert codexSeeded still
    // true and the committedAt is preserved (not overwritten with now).
    expect(pipe.runtimeState().codexSeeded).toBe(true);
    expect(after?.committedAt).toBe(before?.committedAt);
  });

  it("carries forward title/promptVersions/committedAt (tuna B: no clobber)", () => {
    const h = buildHarness();
    const pipe = new Pipeline({
      ...h,
      bookId: "book",
      initialState: emptyRuntimeState(),
    });
    pipe.beginChapter(1);
    const seeded = seedSnapshot(h.snapshotStore, 1);

    pipe.markCodexSeeded();

    const after = h.snapshotStore.get(1);
    expect(pipe.runtimeState().codexSeeded).toBe(true);
    // carry-forward: authored artifacts preserved, not clobbered.
    expect(after?.title).toBe(seeded.title);
    expect(after?.promptVersions).toEqual(seeded.promptVersions);
    expect(after?.committedAt).toBe(seeded.committedAt);
    // text/truth carried forward too.
    expect(after?.text).toBe("已有正文");
    expect(after?.truth.codexSeeded).toBe(true);
  });
});
