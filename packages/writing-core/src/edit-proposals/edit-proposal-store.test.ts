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

import { EditProposalStore } from "./edit-proposal-store.js";

describe("EditProposalStore", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-edit-proposals-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  const proposal = (id = "proposal-1", target: "node" | "bible" = "node") => ({
    id,
    target: target === "node"
      ? { kind: "node" as const, nodeId: "node-1", chapterNumber: 1 }
      : { kind: "bible" as const, section: "roles" as const },
    baseRef: target === "node"
      ? {
        kind: "node" as const,
        contentRef: { chapterNumber: 1, contentVersion: 2 },
        nodeVersion: 4,
        textHash: "hash-node-base",
      }
      : { kind: "bible" as const, revision: 3 },
    segments: [
      {
        id: "segment-1",
        anchor: { before: "before", oldText: "old", after: "after" },
        newText: "new",
      },
    ],
    createdAt: "2026-06-19T00:00:00.000Z",
    updatedAt: "2026-06-19T00:00:00.000Z",
  });

  const storeDir = (): string => path.join(tmp, ".swarm", "edit-proposals");
  const file = (id: string): string => path.join(storeDir(), `${id}.json`);
  const strayTmpFiles = (): string[] => {
    if (!existsSync(storeDir())) return [];
    return readdirSync(storeDir(), { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => entry.endsWith(".tmp"));
  };

  it("loads an empty book to an empty proposal list", () => {
    const store = EditProposalStore.load(tmp);
    expect(store.list()).toEqual([]);
  });

  it("creates, reads, and reloads parsed proposals with defaults", () => {
    const store = EditProposalStore.load(tmp);
    const created = store.create(proposal());

    expect(created.status).toBe("pending");
    expect(created.segments[0]?.status).toBe("pending");
    expect(store.read("proposal-1")).toEqual(created);
    expect(JSON.parse(readFileSync(file("proposal-1"), "utf-8"))).toMatchObject({
      id: "proposal-1",
      status: "pending",
    });

    const reloaded = EditProposalStore.load(tmp);
    expect(reloaded.read("proposal-1")).toEqual(created);
  });

  it("rejects duplicate create unless caller uses update", () => {
    const store = EditProposalStore.load(tmp);
    store.create(proposal());

    expect(() => store.create(proposal())).toThrow(/already exists/);

    const updated = store.update({
      ...proposal(),
      status: "resolved",
      updatedAt: "2026-06-19T00:01:00.000Z",
    });
    expect(updated.status).toBe("resolved");
  });

  it("quarantines invalid JSON and schema mismatches during load", () => {
    const dir = storeDir();
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(file("broken-json"), "{ bad json", "utf-8");
    writeFileSync(file("bad-schema"), JSON.stringify({
      ...proposal("bad-schema"),
      target: { kind: "bible", section: "rawPendingHooks" },
      baseRef: { kind: "bible", revision: 1 },
    }), "utf-8");
    writeFileSync(file("valid"), JSON.stringify(proposal("valid")), "utf-8");

    const store = EditProposalStore.load(tmp);

    expect(store.list().map((item) => item.id)).toEqual(["valid"]);
    expect(existsSync(path.join(storeDir(), ".corrupt", "broken-json.json"))).toBe(true);
    expect(existsSync(path.join(storeDir(), ".corrupt", "bad-schema.json"))).toBe(true);
  });

  it("writes atomically with no leftover tmp files", () => {
    const store = EditProposalStore.load(tmp);

    store.create(proposal());

    expect(strayTmpFiles()).toEqual([]);
  });

  it("filters by bible section and node id", () => {
    const store = EditProposalStore.load(tmp);
    store.create(proposal("node-1", "node"));
    store.create({
      ...proposal("node-2", "node"),
      target: { kind: "node" as const, nodeId: "node-2", chapterNumber: 1 },
    });
    store.create(proposal("bible-roles", "bible"));
    store.create({
      ...proposal("bible-rules", "bible"),
      target: { kind: "bible" as const, section: "bookRules" as const },
    });

    expect(store.list({
      target: { kind: "node", nodeId: "node-1", chapterNumber: 1 },
    }).map((item) => item.id)).toEqual(["node-1"]);
    expect(store.list({
      target: { kind: "bible", section: "roles" },
    }).map((item) => item.id)).toEqual(["bible-roles"]);
  });

  it("delete and dropByTarget remove matching sidecars", () => {
    const store = EditProposalStore.load(tmp);
    store.create(proposal("node-1", "node"));
    store.create({
      ...proposal("node-2", "node"),
      target: { kind: "node" as const, nodeId: "node-2", chapterNumber: 1 },
    });

    store.delete("node-1");
    expect(store.read("node-1")).toBeNull();
    expect(existsSync(file("node-1"))).toBe(false);

    store.dropByTarget({ kind: "node", nodeId: "node-2", chapterNumber: 1 });
    expect(store.list()).toEqual([]);
    expect(existsSync(file("node-2"))).toBe(false);
  });
});
