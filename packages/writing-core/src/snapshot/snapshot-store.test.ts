import { describe, expect, it } from "vitest";
import { emptyRuntimeState } from "@muses/writing-contracts";
import {
  InMemorySnapshotStore,
  type ChapterSnapshot,
} from "./snapshot-store.js";

function makeSnapshot(chapter: number): ChapterSnapshot {
  return {
    chapter,
    text: `第 ${chapter} 章正文`,
    truth: { ...emptyRuntimeState(), worldClock: { currentChapter: chapter } },
    candidates: { chapter, characterActions: [] },
    traces: [],
    committedAt: `2026-05-20T0${chapter}:00:00Z`,
    promptVersions: { writer: "0.0.1", extractor: "0.0.1" },
  };
}

describe("InMemorySnapshotStore", () => {
  it("commits and retrieves a chapter snapshot", () => {
    const store = new InMemorySnapshotStore();
    store.commit(makeSnapshot(1));
    const got = store.get(1);
    expect(got).toBeDefined();
    expect(got?.text).toBe("第 1 章正文");
  });

  it("lists snapshots in chapter order regardless of commit order", () => {
    const store = new InMemorySnapshotStore();
    store.commit(makeSnapshot(3));
    store.commit(makeSnapshot(1));
    store.commit(makeSnapshot(2));
    const listed = store.list().map((s) => s.chapter);
    expect(listed).toEqual([1, 2, 3]);
  });

  it("overwrites existing chapter on repeated commit", () => {
    const store = new InMemorySnapshotStore();
    store.commit(makeSnapshot(1));
    const replaced = { ...makeSnapshot(1), text: "重写的正文" };
    store.commit(replaced);
    expect(store.get(1)?.text).toBe("重写的正文");
    expect(store.size()).toBe(1);
  });

  it("rewinds: drops snapshots > target and returns target truth", () => {
    const store = new InMemorySnapshotStore();
    for (let ch = 1; ch <= 5; ch++) store.commit(makeSnapshot(ch));
    const truth = store.rewind(3);
    expect(truth).toBeDefined();
    expect(truth?.worldClock.currentChapter).toBe(3);
    expect(store.list().map((s) => s.chapter)).toEqual([1, 2, 3]);
  });

  it("rewind returns undefined for an unknown chapter", () => {
    const store = new InMemorySnapshotStore();
    store.commit(makeSnapshot(1));
    expect(store.rewind(99)).toBeUndefined();
    // Nothing is dropped on a miss
    expect(store.size()).toBe(1);
  });

  it("clear removes everything", () => {
    const store = new InMemorySnapshotStore();
    store.commit(makeSnapshot(1));
    store.commit(makeSnapshot(2));
    store.clear();
    expect(store.size()).toBe(0);
    expect(store.list()).toEqual([]);
  });

  it("InMemorySnapshotStore.dirOf always returns undefined", () => {
    const store = new InMemorySnapshotStore();
    store.commit({
      chapter: 1,
      text: "x",
      truth: emptyRuntimeState(),
      candidates: null,
      traces: [],
      committedAt: "",
      promptVersions: {},
    });
    expect(store.dirOf(1)).toBeUndefined();
  });

  it("InMemorySnapshotStore.reloadFromDisk is a no-op (optional seam)", () => {
    const store = new InMemorySnapshotStore();
    store.commit(makeSnapshot(1));
    const before = store.get(1);
    store.reloadFromDisk();
    expect(store.get(1)).toBe(before);
    expect(store.size()).toBe(1);
  });
});
