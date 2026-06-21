import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ChapterContentVersionStore } from "./chapter-content-version-store.js";

describe("ChapterContentVersionStore", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-content-version-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  const chapterDir = (chapter: number): string =>
    path.join(tmp, ".swarm", "chapters", String(chapter).padStart(4, "0"));

  const unpaddedChapterDir = (chapter: number): string =>
    path.join(tmp, ".swarm", "chapters", String(chapter));

  const historyText = (chapter: number, version: number): string =>
    path.join(chapterDir(chapter), ".history", String(version), "text.md");

  const tmpFiles = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir, { recursive: true }).map((entry) => String(entry)).filter((entry) => entry.endsWith(".tmp"))
      : [];

  it("captureRef returns null and writes no sidecar when text.md is missing", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.captureRef(1)).toBeNull();
    expect(existsSync(path.join(chapterDir(1), "content-version.json"))).toBe(false);
  });

  it("commits changed text as monotonic versions and archives replaced text", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.commitVersion(1, { text: "v1" })).toEqual({ chapterNumber: 1, contentVersion: 1 });
    expect(readFileSync(path.join(chapterDir(1), "text.md"), "utf-8")).toBe("v1");
    expect(store.commitVersion(1, { text: "v2" })).toEqual({ chapterNumber: 1, contentVersion: 2 });

    expect(store.readVersion({ chapterNumber: 1, contentVersion: 1 })?.text).toBe("v1");
    expect(readFileSync(path.join(chapterDir(1), "text.md"), "utf-8")).toBe("v2");
    expect(tmpFiles(chapterDir(1))).toEqual([]);
  });

  it("resolves the current ref immediately after the first commit", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    const ref = store.commitVersion(1, { text: "v1" });

    expect(store.readVersion(ref)?.text).toBe("v1");
    expect(existsSync(historyText(1, 1))).toBe(false);
  });

  it("tracks currentVersion across v1 -> v2 -> v3", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    store.commitVersion(1, { text: "v1" });
    expect(store.currentVersion(1)).toBe(1);
    store.commitVersion(1, { text: "v2" });
    expect(store.currentVersion(1)).toBe(2);
    store.commitVersion(1, { text: "v3" });

    expect(store.currentVersion(1)).toBe(3);
    expect(existsSync(path.join(chapterDir(1), ".history", "1"))).toBe(true);
    expect(existsSync(path.join(chapterDir(1), ".history", "2"))).toBe(true);
  });

  it("does not bump when truth-only re-persist writes the same non-empty text", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.commitVersion(1, { text: "same" })).toEqual({ chapterNumber: 1, contentVersion: 1 });
    expect(store.commitVersion(1, { text: "same" })).toEqual({ chapterNumber: 1, contentVersion: 1 });

    expect(store.currentVersion(1)).toBe(1);
    expect(existsSync(path.join(chapterDir(1), ".history"))).toBe(false);
  });

  it("does not bump for repeated empty text but bumps when real text arrives", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.commitVersion(1, { text: "" })).toEqual({ chapterNumber: 1, contentVersion: 1 });
    expect(store.commitVersion(1, { text: "" })).toEqual({ chapterNumber: 1, contentVersion: 1 });
    expect(existsSync(path.join(chapterDir(1), ".history"))).toBe(false);
    expect(store.commitVersion(1, { text: "real" })).toEqual({ chapterNumber: 1, contentVersion: 2 });

    expect(store.readVersion({ chapterNumber: 1, contentVersion: 1 })?.text).toBe("");
    expect(store.readVersion({ chapterNumber: 1, contentVersion: 2 })?.text).toBe("real");
  });

  it("backfills existing text.md into version 1", () => {
    const dir = chapterDir(2);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(unpaddedChapterDir(2), { recursive: true });
    writeFileSync(path.join(unpaddedChapterDir(2), "text.md"), "legacy", "utf-8");
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.captureRef(2)).toEqual({ chapterNumber: 2, contentVersion: 1 });
    expect(store.readVersion({ chapterNumber: 2, contentVersion: 1 })?.text).toBe("legacy");
    expect(readFileSync(path.join(unpaddedChapterDir(2), "content-version.json"), "utf-8")).toContain("\"contentVersion\": 1");
  });

  it("returns null for a missing historical version", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.readVersion({ chapterNumber: 9, contentVersion: 3 })).toBeNull();
  });
});
