/**
 * FileSystemSnapshotStore tests.
 *
 * Each test uses a temp dir so they don't trip over each other. The store
 * MUST write artifacts to disk on commit, hydrate on construction, and
 * physically delete chapter folders on rewind.
 */

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { emptyRuntimeState, type RuntimeState } from "@muses/writing-contracts";
import type { ChapterSnapshot } from "./snapshot-store.js";
import { FileSystemSnapshotStore } from "./fs-snapshot-store.js";

function makeSnapshot(
  chapter: number,
  overrides: Partial<ChapterSnapshot> = {},
): ChapterSnapshot {
  const truth: RuntimeState = {
    ...emptyRuntimeState(),
    worldClock: { currentChapter: chapter },
  };
  return {
    chapter,
    text: `Chapter ${chapter} body.`,
    truth,
    candidates: { chapter, picked: ["x", "y"] },
    traces: [],
    committedAt: new Date(2026, 4, 21, 12, 0, 0).toISOString(),
    promptVersions: { writer: "0.0.1" },
    ...overrides,
  };
}

describe("FileSystemSnapshotStore", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-fss-"));
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors on Windows file locks
    }
  });

  it("writes text.md / truth.json / extractor.json / llm-trace.jsonl / meta.json on commit", () => {
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    store.commit(makeSnapshot(1, { title: "腰牌与晨雾" }));
    const dir = path.join(tmp, ".swarm", "chapters", "0001");
    expect(existsSync(path.join(dir, "text.md"))).toBe(true);
    expect(existsSync(path.join(dir, "truth.json"))).toBe(true);
    expect(existsSync(path.join(dir, "extractor.json"))).toBe(true);
    expect(existsSync(path.join(dir, "llm-trace.jsonl"))).toBe(true);
    expect(existsSync(path.join(dir, "meta.json"))).toBe(true);

    const text = readFileSync(path.join(dir, "text.md"), "utf-8");
    expect(text).toContain("Chapter 1 body.");
    const truth = JSON.parse(
      readFileSync(path.join(dir, "truth.json"), "utf-8"),
    ) as RuntimeState;
    expect(truth.worldClock.currentChapter).toBe(1);
    const meta = JSON.parse(
      readFileSync(path.join(dir, "meta.json"), "utf-8"),
    ) as { title?: string };
    expect(meta.title).toBe("腰牌与晨雾");
  });

  it("zero-pads chapter folders to 4 digits", () => {
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    store.commit(makeSnapshot(47));
    expect(
      existsSync(path.join(tmp, ".swarm", "chapters", "0047", "text.md")),
    ).toBe(true);
  });

  it("hydrates on construction from existing disk state", () => {
    const a = new FileSystemSnapshotStore({ rootDir: tmp });
    a.commit(makeSnapshot(1, { title: "腰牌与晨雾" }));
    a.commit(makeSnapshot(2));
    // Build a fresh store with no in-memory cache; it must read disk.
    const b = new FileSystemSnapshotStore({ rootDir: tmp });
    expect(b.size()).toBe(2);
    expect(b.get(1)?.text).toBe("Chapter 1 body.");
    expect(b.get(1)?.title).toBe("腰牌与晨雾");
    expect(b.get(2)?.truth.worldClock.currentChapter).toBe(2);
    expect(b.get(2)?.title).toBeUndefined();
  });

  it("F: hydrates old truth.json missing cheatProgress with schema defaults", () => {
    const dir = path.join(tmp, ".swarm", "chapters", "0001");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), "legacy body", "utf-8");
    // Pre-P8-2 snapshot: omit cheatProgress entirely
    const legacyTruth = emptyRuntimeState() as Record<string, unknown>;
    delete legacyTruth.cheatProgress;
    writeFileSync(path.join(dir, "truth.json"), JSON.stringify(legacyTruth), "utf-8");
    writeFileSync(path.join(dir, "extractor.json"), "null", "utf-8");
    writeFileSync(
      path.join(dir, "meta.json"),
      JSON.stringify({ committedAt: "2026-01-01T00:00:00.000Z", promptVersions: {} }),
      "utf-8",
    );
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    const truth = store.get(1)?.truth;
    expect(truth).toBeDefined();
    expect(truth!.cheatProgress).toEqual([]);
  });

  it("P7b: strips the retired codex-seed flag from a pre-P7 truth.json (parse, don't reject)", () => {
    const dir = path.join(tmp, ".swarm", "chapters", "0001");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), "legacy body", "utf-8");
    // Pre-P7 snapshot carried the now-deleted seed flag; Zod's object strip must
    // drop it on hydrate rather than reject the whole snapshot.
    const legacyTruth = { ...emptyRuntimeState(), codexSeeded: true } as Record<string, unknown>;
    writeFileSync(path.join(dir, "truth.json"), JSON.stringify(legacyTruth), "utf-8");
    writeFileSync(path.join(dir, "extractor.json"), "null", "utf-8");
    writeFileSync(
      path.join(dir, "meta.json"),
      JSON.stringify({ committedAt: "2026-01-01T00:00:00.000Z", promptVersions: {} }),
      "utf-8",
    );
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    const truth = store.get(1)?.truth;
    expect(truth).toBeDefined();
    // The stray key is gone after hydrate; nothing throws.
    expect((truth as Record<string, unknown>).codexSeeded).toBeUndefined();
    expect(truth!.cheatProgress).toEqual([]);

    // open -> hydrate -> re-emit: committing the hydrated truth back through the
    // ordinary write path must serialize truth.json WITHOUT the retired key.
    store.commit({
      chapter: 2,
      text: "next chapter body",
      truth: truth!,
      candidates: undefined,
      traces: [],
      committedAt: "2026-01-02T00:00:00.000Z",
      promptVersions: { writer: "0.0.1" },
    });
    const reEmitted = readFileSync(
      path.join(tmp, ".swarm", "chapters", "0002", "truth.json"),
      "utf-8",
    );
    expect(reEmitted).not.toContain("codexSeeded");
    // And a fresh store re-hydrates the re-emitted snapshot without the key.
    const reloaded = new FileSystemSnapshotStore({ rootDir: tmp });
    expect((reloaded.get(2)?.truth as Record<string, unknown>).codexSeeded).toBeUndefined();
  });

  it("rewind drops chapter folders above target on disk", () => {
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    store.commit(makeSnapshot(1));
    store.commit(makeSnapshot(2));
    store.commit(makeSnapshot(3));
    const truthAt1 = store.rewind(1);
    expect(truthAt1?.worldClock.currentChapter).toBe(1);
    expect(store.size()).toBe(1);
    expect(
      existsSync(path.join(tmp, ".swarm", "chapters", "0001")),
    ).toBe(true);
    expect(
      existsSync(path.join(tmp, ".swarm", "chapters", "0002")),
    ).toBe(false);
    expect(
      existsSync(path.join(tmp, ".swarm", "chapters", "0003")),
    ).toBe(false);
  });

  it("rewind to missing chapter returns undefined and leaves disk alone", () => {
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    store.commit(makeSnapshot(1));
    expect(store.rewind(99)).toBeUndefined();
    expect(
      existsSync(path.join(tmp, ".swarm", "chapters", "0001")),
    ).toBe(true);
  });

  it("delete removes exactly one snapshot from memory and disk", () => {
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    store.commit(makeSnapshot(0));
    store.commit(makeSnapshot(1));

    store.delete(0);

    expect(store.get(0)).toBeUndefined();
    expect(existsSync(path.join(tmp, ".swarm", "chapters", "0000"))).toBe(false);
    expect(store.get(1)?.chapter).toBe(1);
    expect(existsSync(path.join(tmp, ".swarm", "chapters", "0001"))).toBe(true);
  });

  it("clear wipes both memory and disk", () => {
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    store.commit(makeSnapshot(1));
    store.clear();
    expect(store.size()).toBe(0);
    expect(existsSync(path.join(tmp, ".swarm", "chapters"))).toBe(false);
  });

  it("dirOf returns absolute chapter dir for present chapters, undefined otherwise", () => {
    const store = new FileSystemSnapshotStore({ rootDir: tmp });
    store.commit(makeSnapshot(1));
    const dir = store.dirOf(1);
    expect(dir).toBe(path.join(tmp, ".swarm", "chapters", "0001"));
    expect(store.dirOf(99)).toBeUndefined();
  });

  describe("reloadFromDisk", () => {
    it("preserves object identity and sees external manifest writes (add/update/delete)", () => {
      const store = new FileSystemSnapshotStore({ rootDir: tmp });
      store.commit(makeSnapshot(1, { text: "old-1" }));
      store.commit(makeSnapshot(2, { text: "old-2" }));
      const holder = store;

      // External UoW: update ch1, delete ch2, add ch3
      const writer = new FileSystemSnapshotStore({ rootDir: tmp, hydrate: false });
      writer.commit(makeSnapshot(1, { text: "new-1" }));
      writer.commit(makeSnapshot(3, { text: "new-3" }));
      // Remove ch2 from disk only (simulate transaction delete without going through store)
      rmSync(path.join(tmp, ".swarm", "chapters", "0002"), {
        recursive: true,
        force: true,
      });

      store.reloadFromDisk();
      expect(store).toBe(holder);
      expect(store.get(1)?.text).toBe("new-1");
      expect(store.get(2)).toBeUndefined();
      expect(store.get(3)?.text).toBe("new-3");
      expect(store.size()).toBe(2);
    });

    it("corrupt chapter causes reload throw and leaves prior cache intact", () => {
      const store = new FileSystemSnapshotStore({ rootDir: tmp });
      store.commit(makeSnapshot(1, { text: "keep-me" }));
      expect(store.get(1)?.text).toBe("keep-me");

      // Plant corrupt truth under a new chapter folder
      const badDir = path.join(tmp, ".swarm", "chapters", "0009");
      mkdirSync(badDir, { recursive: true });
      writeFileSync(path.join(badDir, "text.md"), "x", "utf-8");
      writeFileSync(path.join(badDir, "truth.json"), "{not-valid-json", "utf-8");
      writeFileSync(path.join(badDir, "extractor.json"), "null", "utf-8");

      expect(() => store.reloadFromDisk()).toThrow(/failed to hydrate chapter 9/i);
      // Prior cache unchanged; no partial pollution
      expect(store.get(1)?.text).toBe("keep-me");
      expect(store.size()).toBe(1);
      expect(store.get(9)).toBeUndefined();
    });
  });
});
