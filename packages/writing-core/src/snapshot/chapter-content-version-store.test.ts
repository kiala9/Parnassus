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

  it("inspects a frozen planning basis without materializing or writing files", () => {
    const dir = unpaddedChapterDir(2);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), "旧稿\n第二行", "utf-8");
    const before = readdirSync(tmp, { recursive: true }).map(String).sort();
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    const basis = store.inspect(2);

    expect(basis).toEqual({
      chapter: 2,
      chapterDir: ".swarm/chapters/2",
      currentText: "旧稿\n第二行",
      currentVersion: null,
    });
    expect(Object.isFrozen(basis)).toBe(true);
    expect(readdirSync(tmp, { recursive: true }).map(String).sort()).toEqual(before);
    expect(existsSync(path.join(dir, "content-version.json"))).toBe(false);
  });

  it("fails closed when partial padded and valid legacy-unpadded directories both exist", () => {
    const legacyDir = unpaddedChapterDir(2);
    mkdirSync(legacyDir, { recursive: true });
    writeFileSync(path.join(legacyDir, "text.md"), "legacy", "utf-8");
    writeFileSync(
      path.join(legacyDir, "content-version.json"),
      '{\n  "contentVersion": 4\n}\n',
      "utf-8",
    );
    mkdirSync(chapterDir(2), { recursive: true });
    writeFileSync(path.join(chapterDir(2), "meta.json"), "{}", "utf-8");
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(() => store.inspect(2)).toThrow(/ambiguous.*directories/i);
    expect(() => store.captureRef(2)).toThrow(/ambiguous.*directories/i);
    expect(() => store.commitVersion(2, { text: "new" })).toThrow(/ambiguous.*directories/i);
    expect(readFileSync(path.join(legacyDir, "text.md"), "utf-8")).toBe("legacy");
    expect(existsSync(path.join(chapterDir(2), "text.md"))).toBe(false);
  });

  it.each([
    ["malformed JSON", "{broken"],
    ["non-positive version", '{"contentVersion":0}'],
    ["non-integer version", '{"contentVersion":1.5}'],
    ["unsafe integer version", `{"contentVersion":${Number.MAX_SAFE_INTEGER + 1}}`],
    ["non-object JSON", "null"],
  ])("inspection reports null for an invalid sidecar: %s", (_label, sidecar) => {
    const dir = chapterDir(3);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), "legacy", "utf-8");
    writeFileSync(path.join(dir, "content-version.json"), sidecar, "utf-8");
    const before = readFileSync(path.join(dir, "content-version.json"), "utf-8");

    const basis = new ChapterContentVersionStore({ rootDir: tmp }).inspect(3);

    expect(basis.currentVersion).toBeNull();
    expect(readFileSync(path.join(dir, "content-version.json"), "utf-8")).toBe(before);
    expect(tmpFiles(dir)).toEqual([]);
  });

  it("rejects a positive sidecar with missing text as corrupt without writing", () => {
    const dir = chapterDir(5);
    mkdirSync(dir, { recursive: true });
    const sidecar = '{\n  "contentVersion": 3\n}\n';
    writeFileSync(path.join(dir, "content-version.json"), sidecar, "utf-8");
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(() => store.inspect(5)).toThrow(/content-version 3.*no text\.md/i);
    expect(() => store.commitVersion(5, { text: "replacement" })).toThrow(
      /content-version 3.*no text\.md/i,
    );
    expect(existsSync(path.join(dir, "text.md"))).toBe(false);
    expect(readFileSync(path.join(dir, "content-version.json"), "utf-8")).toBe(sidecar);
    expect(tmpFiles(dir)).toEqual([]);
  });

  it("rejects unsafe chapter numbers before resolving a directory", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });
    const unsafeChapter = Number.MAX_SAFE_INTEGER + 1;

    expect(() => store.inspect(unsafeChapter)).toThrow(/safe integer/i);
    expect(() => store.captureRef(unsafeChapter)).toThrow(/safe integer/i);
    expect(() => store.commitVersion(unsafeChapter, { text: "x" })).toThrow(/safe integer/i);
    expect(existsSync(path.join(tmp, ".swarm"))).toBe(false);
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

  it("accepts MAX_SAFE_INTEGER as current but fails before an overflowing change", () => {
    const dir = chapterDir(6);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), "max", "utf-8");
    const sidecar = `${JSON.stringify({ contentVersion: Number.MAX_SAFE_INTEGER }, null, 2)}\n`;
    writeFileSync(path.join(dir, "content-version.json"), sidecar, "utf-8");
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.inspect(6).currentVersion).toBe(Number.MAX_SAFE_INTEGER);
    expect(store.commitVersion(6, { text: "max" })).toEqual({
      chapterNumber: 6,
      contentVersion: Number.MAX_SAFE_INTEGER,
    });
    expect(() => store.commitVersion(6, { text: "overflow" })).toThrow(
      /cannot increment beyond Number\.MAX_SAFE_INTEGER/i,
    );
    expect(readFileSync(path.join(dir, "text.md"), "utf-8")).toBe("max");
    expect(readFileSync(path.join(dir, "content-version.json"), "utf-8")).toBe(sidecar);
    expect(existsSync(path.join(dir, ".history"))).toBe(false);
  });

  it("backfills malformed legacy sidecars with commitVersion parity", () => {
    const dir = chapterDir(4);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), "legacy", "utf-8");
    writeFileSync(path.join(dir, "content-version.json"), "{broken", "utf-8");
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.commitVersion(4, { text: "legacy" })).toEqual({
      chapterNumber: 4,
      contentVersion: 1,
    });
    expect(JSON.parse(readFileSync(path.join(dir, "content-version.json"), "utf-8"))).toEqual({
      contentVersion: 1,
    });
  });

  it("returns null for a missing historical version", () => {
    const store = new ChapterContentVersionStore({ rootDir: tmp });

    expect(store.readVersion({ chapterNumber: 9, contentVersion: 3 })).toBeNull();
  });
});
