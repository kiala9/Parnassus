import { createHash } from "node:crypto";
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
import { OutlineNodeSchema, type OutlineSnapshotPayload } from "@muses/writing-contracts";

import { OutlineSnapshotStore } from "./outline-snapshot-store.js";

const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;

function snapshotStem(nodeId: string): string {
  const safe = nodeId.replace(WIN_RESERVED, "-");
  const hash = createHash("sha1").update(nodeId).digest("hex").slice(0, 8);
  return `${safe}-${hash}`;
}

describe("OutlineSnapshotStore", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-outline-snapshots-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  const payload = (nodeId = "n1", title = "第一章"): OutlineSnapshotPayload => {
    const node = OutlineNodeSchema.parse({
      id: nodeId,
      type: "chapter",
      version: 2,
      title,
      synopsis: {
        synopsisTemplate: "chapter-default",
        summary: "主角入场",
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: "human_draft",
      },
      contentStatus: "completed",
      provenance: { source: "human" },
      children: [],
      pipelineChapter: 1,
      wordCount: 1200,
      createdAt: "2026-06-18T00:00:00Z",
      updatedAt: "2026-06-18T00:00:01Z",
    });
    return {
      node,
      capturedNodeVersion: node.version,
      contentRef: { chapterNumber: 1, contentVersion: 1 },
    };
  };

  const nodeDir = (nodeId: string): string =>
    path.join(tmp, ".swarm", "outline-snapshots", snapshotStem(nodeId));

  const strayTmpFiles = (): string[] => {
    const root = path.join(tmp, ".swarm", "outline-snapshots");
    if (!existsSync(root)) {
      return [];
    }
    return readdirSync(root, { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => entry.endsWith(".tmp"));
  };

  it("loads an empty book to empty history", () => {
    const store = OutlineSnapshotStore.load(tmp);
    expect(store.list("n1")).toEqual([]);
  });

  it("snapshots per-node records with monotonic versions and sorted refs", () => {
    const store = OutlineSnapshotStore.load(tmp);

    const v1 = store.snapshot("n1", payload("n1", "第一章"), { label: "one", trigger: "auto" });
    const v2 = store.snapshot("n1", payload("n1", "第二章"), { label: "two", trigger: "manual", protected: true });
    const v3 = store.snapshot("n1", payload("n1", "第三章"), { label: "three", trigger: "auto" });

    expect([v1.version, v2.version, v3.version]).toEqual([1, 2, 3]);
    expect(store.list("n1").map((ref) => ref.version)).toEqual([1, 2, 3]);
    expect(store.list("n1")[1]).toMatchObject({
      id: v2.id,
      nodeId: "n1",
      version: 2,
      label: "two",
      trigger: "manual",
      protected: true,
    });
  });

  it("reads records and reloads max version from disk", () => {
    const store = OutlineSnapshotStore.load(tmp);
    store.snapshot("n1", payload("n1", "第一章"), { label: "one", trigger: "auto" });
    store.snapshot("n1", payload("n1", "第二章"), { label: "two", trigger: "manual" });

    const reloaded = OutlineSnapshotStore.load(tmp);
    expect(reloaded.read("n1", 2)?.payload.node.title).toBe("第二章");
    expect(reloaded.snapshot("n1", payload("n1", "第三章"), { label: "three", trigger: "auto" }).version).toBe(3);
  });

  it("quarantines corrupt files and still loads valid snapshots", () => {
    const store = OutlineSnapshotStore.load(tmp);
    store.snapshot("n1", payload("n1"), { label: "one", trigger: "auto" });
    writeFileSync(path.join(nodeDir("n1"), "broken.json"), "{ not json", "utf-8");

    const reloaded = OutlineSnapshotStore.load(tmp);

    expect(reloaded.list("n1").map((ref) => ref.version)).toEqual([1]);
    expect(existsSync(path.join(tmp, ".swarm", "outline-snapshots", ".corrupt", snapshotStem("n1"), "broken.json"))).toBe(true);
  });

  it("rejects invalid records before writing and leaves no partial file", () => {
    const store = OutlineSnapshotStore.load(tmp);

    expect(() => store.snapshot("n1", {
      ...payload("n1"),
      contentRef: { chapterNumber: 0, contentVersion: 1 },
    }, { label: "bad", trigger: "auto" })).toThrow();

    expect(store.list("n1")).toEqual([]);
    expect(existsSync(nodeDir("n1"))).toBe(false);
  });

  it("writes atomically with no leftover tmp files", () => {
    const store = OutlineSnapshotStore.load(tmp);

    store.snapshot("n1", payload("n1"), { label: "one", trigger: "auto" });

    expect(strayTmpFiles()).toEqual([]);
  });

  it("dropHistory removes disk history and resets in-memory max version", () => {
    const store = OutlineSnapshotStore.load(tmp);
    store.snapshot("n1", payload("n1"), { label: "one", trigger: "auto" });
    store.snapshot("n1", payload("n1"), { label: "two", trigger: "auto" });
    expect(existsSync(nodeDir("n1"))).toBe(true);

    store.dropHistory("n1");

    expect(store.list("n1")).toEqual([]);
    expect(existsSync(nodeDir("n1"))).toBe(false);
    expect(store.snapshot("n1", payload("n1"), { label: "reset", trigger: "manual" }).version).toBe(1);
  });
});
