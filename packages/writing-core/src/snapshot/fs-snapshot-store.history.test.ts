import { describe, it, expect } from "vitest";
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileSystemSnapshotStore } from "./fs-snapshot-store.js";
import type { ChapterSnapshot } from "./snapshot-store.js";

function snap(chapter: number, text: string): ChapterSnapshot {
  return {
    chapter,
    text,
    truth: {} as ChapterSnapshot["truth"],
    candidates: null,
    traces: [],
    committedAt: "",
    promptVersions: {},
  };
}

const CH = ".swarm/chapters/0001";

describe("FileSystemSnapshotStore — chapter overwrite snapshot", () => {
  it("does not snapshot on the first write of a chapter", () => {
    const root = mkdtempSync(join(tmpdir(), "snaphist-"));
    const store = new FileSystemSnapshotStore({ rootDir: root, hydrate: false });
    store.commit(snap(1, "v1"));
    expect(existsSync(join(root, CH, "history"))).toBe(false);
    expect(readFileSync(join(root, CH, "text.md"), "utf-8")).toBe("v1");
  });

  it("stashes the prior text.md under history/ before overwrite (injected clock)", () => {
    const root = mkdtempSync(join(tmpdir(), "snaphist-"));
    const store = new FileSystemSnapshotStore({
      rootDir: root,
      hydrate: false,
      now: () => "2026-05-30T12:00:00.000Z",
    });
    store.commit(snap(1, "v1"));
    store.commit(snap(1, "v2"));
    const histDir = join(root, CH, "history");
    const files = readdirSync(histDir);
    expect(files).toEqual(["text-2026-05-30T12-00-00-000Z.md"]);
    expect(readFileSync(join(histDir, files[0]), "utf-8")).toBe("v1");
    expect(readFileSync(join(root, CH, "text.md"), "utf-8")).toBe("v2");
  });

  it("still overwrites text.md when the history snapshot fails (best-effort)", () => {
    const root = mkdtempSync(join(tmpdir(), "snaphist-"));
    const store = new FileSystemSnapshotStore({
      rootDir: root,
      hydrate: false,
      now: () => {
        throw new Error("clock boom");
      },
    });
    store.commit(snap(1, "v1"));
    expect(() => store.commit(snap(1, "v2"))).not.toThrow();
    expect(readFileSync(join(root, CH, "text.md"), "utf-8")).toBe("v2");
  });
});
