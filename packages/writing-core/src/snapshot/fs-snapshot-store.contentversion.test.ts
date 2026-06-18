import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { emptyRuntimeState, type RuntimeState } from "@muses/writing-contracts";

import { ChapterContentVersionStore } from "./chapter-content-version-store.js";
import { FileSystemSnapshotStore } from "./fs-snapshot-store.js";
import type { ChapterSnapshot } from "./snapshot-store.js";

function makeSnapshot(chapter: number, text: string): ChapterSnapshot {
  const truth: RuntimeState = {
    ...emptyRuntimeState(),
    worldClock: { currentChapter: chapter },
  };
  return {
    chapter,
    text,
    truth,
    candidates: null,
    traces: [],
    committedAt: "2026-06-19T00:00:00.000Z",
    promptVersions: {},
  };
}

describe("FileSystemSnapshotStore chapter content-version seam", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-fss-content-version-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("routes committed chapter text through ChapterContentVersionStore", () => {
    const chapterSeam = new ChapterContentVersionStore({ rootDir: tmp });
    const store = new FileSystemSnapshotStore({ rootDir: tmp, chapterSeam });

    store.commit(makeSnapshot(1, "v1"));
    store.commit(makeSnapshot(1, "v2"));

    expect(chapterSeam.currentVersion(1)).toBe(2);
    expect(chapterSeam.readVersion({ chapterNumber: 1, contentVersion: 1 })?.text).toBe("v1");
    expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001", "history"))).toBe(false);
  });

  it("does not bump contentVersion for truth-only re-persist with same text including empty text", () => {
    const chapterSeam = new ChapterContentVersionStore({ rootDir: tmp });
    const store = new FileSystemSnapshotStore({ rootDir: tmp, chapterSeam });

    store.commit(makeSnapshot(1, ""));
    store.commit(makeSnapshot(1, ""));
    expect(chapterSeam.currentVersion(1)).toBe(1);

    store.commit(makeSnapshot(1, "real"));
    store.commit(makeSnapshot(1, "real"));
    expect(chapterSeam.currentVersion(1)).toBe(2);
  });
});
