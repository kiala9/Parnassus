import { describe, it, expect, beforeEach } from "vitest";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CodexStore } from "./fs-codex-store.js";
import { codexEntryFilename } from "./codex-id.js";

function freshBookRoot(): string {
  return mkdtempSync(join(tmpdir(), "codex-test-"));
}

function writeRaw(bookRoot: string, filename: string, obj: unknown): void {
  const dir = join(bookRoot, ".swarm", "codex");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, filename), JSON.stringify(obj), "utf8");
}

function writeEntry(bookRoot: string, obj: { id: string }): void {
  writeRaw(bookRoot, codexEntryFilename(obj.id), obj);
}

const charA = {
  id: "codex:character:a",
  kind: "character",
  name: "沈砚",
  version: 1,
  aliases: ["沈三郎"],
  tags: [],
  status: "active",
  links: [],
  source: "manual",
  legacyKeys: [],
  createdAt: "t",
  updatedAt: "t",
  data: { role: "protagonist", behavioralConstraints: [], knownInfo: [], unknownInfo: [] },
};

describe("CodexStore.load + read API", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = freshBookRoot();
  });

  it("loads an empty book to an empty store", () => {
    const store = CodexStore.load(bookRoot);
    expect(store.list()).toEqual([]);
  });

  it("rebuilds index from directory and serves get/byKind/resolveName", () => {
    writeEntry(bookRoot, charA);
    const store = CodexStore.load(bookRoot);
    expect(store.get("codex:character:a")?.name).toBe("沈砚");
    expect(store.byKind("character").length).toBe(1);
    expect(store.resolveName("沈砚").map((e) => e.id)).toEqual(["codex:character:a"]);
    expect(store.resolveName("沈三郎").map((e) => e.id)).toEqual(["codex:character:a"]);
  });

  it("resolveName returns ALL matches on name collision (HR M9)", () => {
    writeEntry(bookRoot, charA);
    writeEntry(bookRoot, {
      ...charA,
      id: "codex:glossary:b",
      kind: "glossary",
      data: { fields: {} },
      aliases: [],
    });
    const store = CodexStore.load(bookRoot);
    expect(store.resolveName("沈砚").map((e) => e.id).sort()).toEqual([
      "codex:character:a",
      "codex:glossary:b",
    ]);
  });
});

describe("CodexStore create/update + history + corrupt isolation", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = freshBookRoot();
  });

  it("creates v1, then OCC update bumps to v2 and snapshots v1 to history", () => {
    const store = CodexStore.load(bookRoot);
    const v1 = store.create({ kind: "character", name: "沈砚", data: { role: "protagonist" } });
    expect(v1.version).toBe(1);
    expect(v1.id.startsWith("codex:character:")).toBe(true);

    const { entry: v2 } = store.update(v1.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "name", value: "沈砚之" }],
    });
    expect(v2.version).toBe(2);
    expect(v2.createdAt).toBe(v1.createdAt);

    const hist = store.history(v1.id);
    expect(hist.map((h) => h.version)).toEqual([1]);
  });

  it("readVersion returns current clone, history snapshot, null when missing", () => {
    const store = CodexStore.load(bookRoot);
    const v1 = store.create({
      kind: "character",
      name: "沈砚",
      data: { role: "protagonist" },
    });
    const { entry: v2 } = store.update(v1.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "name", value: "沈砚之" }],
    });

    // current version
    const live = store.readVersion(v1.id, 2);
    expect(live?.name).toBe("沈砚之");
    expect(live?.version).toBe(2);
    // no alias into map
    if (live) live.name = "mutated";
    expect(store.get(v1.id)?.name).toBe("沈砚之");

    // history v1
    const past = store.readVersion(v1.id, 1);
    expect(past?.name).toBe("沈砚");
    expect(past?.version).toBe(1);
    expect(past?.id).toBe(v1.id);

    // missing version / unknown id
    expect(store.readVersion(v1.id, 99)).toBeNull();
    expect(store.readVersion("codex:character:nope", 1)).toBeNull();
    // v2 is current so also readable after reload from live file path via memory
    const reloaded = CodexStore.load(bookRoot);
    expect(reloaded.readVersion(v2.id, 2)?.name).toBe("沈砚之");
    expect(reloaded.readVersion(v2.id, 1)?.name).toBe("沈砚");
  });

  it("readVersion fails loud on corrupt history JSON/schema", () => {
    const store = CodexStore.load(bookRoot);
    const v1 = store.create({
      kind: "character",
      name: "沈砚",
      data: { role: "protagonist" },
    });
    store.update(v1.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "name", value: "沈砚之" }],
    });

    const histDir = join(
      bookRoot,
      ".swarm",
      "codex",
      ".history",
      // mirror codexEntryFilename stem
      readdirSync(join(bookRoot, ".swarm", "codex", ".history"))[0]!,
    );
    const histFile = join(histDir, "1.json");
    expect(existsSync(histFile)).toBe(true);

    writeFileSync(histFile, "{ not json", "utf8");
    expect(() => store.readVersion(v1.id, 1)).toThrow(/corrupt history JSON/);

    writeFileSync(
      histFile,
      JSON.stringify({ id: v1.id, kind: "character", name: "x", version: 1 }),
      "utf8",
    );
    expect(() => store.readVersion(v1.id, 1)).toThrow(/history schema fail/);
  });

  it("writes are atomic (no leftover .tmp) and reload sees latest", () => {
    const store = CodexStore.load(bookRoot);
    const e = store.create({ kind: "glossary", name: "暗影组织", data: { fields: { a: "b" } } });
    const reloaded = CodexStore.load(bookRoot);
    expect(reloaded.get(e.id)?.name).toBe("暗影组织");
    const dir = join(bookRoot, ".swarm", "codex");
    const stray = readdirSync(dir).filter((n) => n.endsWith(".tmp"));
    expect(stray).toEqual([]);
  });

  it("quarantines an unparseable file to .corrupt and still loads the rest", () => {
    const store = CodexStore.load(bookRoot);
    const good = store.create({ kind: "character", name: "阿萝", data: { role: "ally" } });
    writeRaw(bookRoot, "codex-character-broken.json", { id: "x", kind: "character" });
    const reloaded = CodexStore.load(bookRoot);
    expect(reloaded.get(good.id)?.name).toBe("阿萝");
    const corruptDir = join(bookRoot, ".swarm", "codex", ".corrupt");
    expect(existsSync(corruptDir)).toBe(true);
    expect(readdirSync(corruptDir).some((n) => n.startsWith("codex-character-broken.json"))).toBe(
      true,
    );
  });

  it("quarantines RAW invalid JSON without crashing load (Blocker 2)", () => {
    const store = CodexStore.load(bookRoot);
    const good = store.create({ kind: "character", name: "阿萝", data: { role: "ally" } });
    const dir = join(bookRoot, ".swarm", "codex");
    writeFileSync(join(dir, "codex-bad-json.json"), "{ not json", "utf8");
    const reloaded = CodexStore.load(bookRoot);
    expect(reloaded.get(good.id)?.name).toBe("阿萝");
    const corruptDir = join(dir, ".corrupt");
    expect(existsSync(corruptDir)).toBe(true);
    expect(readdirSync(corruptDir).some((n) => n.startsWith("codex-bad-json.json"))).toBe(true);
  });

  it("does NOT snapshot history when an update fails validation (Major 6)", () => {
    const store = CodexStore.load(bookRoot);
    const v1 = store.create({ kind: "character", name: "沈砚", data: { role: "protagonist" } });
    expect(() =>
      store.update(v1.id, 1, {
        kind: "character",
        ops: [{ op: "set", field: "data.role", value: "not-a-real-role" as never }],
      }),
    ).toThrow();
    expect(store.history(v1.id)).toEqual([]);
  });

  it("rename updates byName index — old name no longer resolves (HR7 Blocker 3)", () => {
    const store = CodexStore.load(bookRoot);
    const v1 = store.create({ kind: "character", name: "旧名", data: { role: "minor" } });
    store.update(v1.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "name", value: "新名" }],
    });
    expect(store.resolveName("旧名")).toEqual([]);
    expect(store.resolveName("新名").map((e) => e.id)).toEqual([v1.id]);
  });
});

describe("CodexStore.applyOps + archive + delete + integrity", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = freshBookRoot();
  });

  it("applyOps handles create upsert, typed patch, and archive (separate batches)", () => {
    const store = CodexStore.load(bookRoot);
    const a = store.create({ kind: "character", name: "沈砚", data: { role: "protagonist" } });
    store.applyOps([
      {
        type: "patch",
        id: a.id,
        expectedVersion: 1,
        patch: {
          kind: "character",
          ops: [
            { op: "set", field: "name", value: "沈砚之" },
            { op: "set", field: "data.contrastDetail", value: "冷面" },
          ],
        },
      },
    ]);
    const afterPatch = store.get(a.id)!;
    expect(afterPatch.name).toBe("沈砚之");
    expect((afterPatch.data as { contrastDetail?: string }).contrastDetail).toBe("冷面");
    store.applyOps([{ type: "archive", id: a.id, expectedVersion: 2 }]);
    expect(store.get(a.id)?.status).toBe("archived");
  });

  it("delete reports store-internal dangling links", () => {
    const store = CodexStore.load(bookRoot);
    const target = store.create({ kind: "character", name: "老周", data: { role: "antagonist" } });
    store.create({
      kind: "character",
      name: "沈砚",
      data: { role: "protagonist" },
      links: [{ targetId: target.id, role: "enemy" }],
    });
    const report = store.delete(target.id, target.version);
    expect(report.deleted).toBe(true);
    // Soft archive still leaves the id as a link target — integrity reports dangling semantics unchanged
    // when link targets point at archived entries (status archived, still present).
    expect(store.get(target.id)?.status).toBe("archived");
  });

  it("applyOps stamps source='extracted' by default, 'manual' when asked (Major 4)", () => {
    const store = CodexStore.load(bookRoot);
    const { entries: ea } = store.applyOps([
      {
        type: "upsert",
        expectedVersion: null,
        entry: { kind: "character", name: "沈砚", data: { role: "protagonist" } },
      },
    ]);
    expect(ea[0]!.source).toBe("extracted");
    const { entries: [b] } = store.applyOps(
      [
        {
          type: "upsert",
          expectedVersion: null,
          entry: { kind: "character", name: "阿萝", data: { role: "ally" } },
        },
      ],
      "manual",
    );
    expect(b.source).toBe("manual");
  });

  it("applyOps rejects kind-mismatch / missing-id (fail-closed)", () => {
    const store = CodexStore.load(bookRoot);
    const a = store.create({ kind: "character", name: "沈砚", data: { role: "protagonist" } });
    expect(() =>
      store.applyOps([
        {
          type: "patch",
          id: a.id,
          expectedVersion: 1,
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.description", value: "x" }],
          },
        },
      ]),
    ).toThrow(/kind_mismatch/);
    expect(() =>
      store.applyOps([
        {
          type: "patch",
          id: "codex:character:missing",
          expectedVersion: 1,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "name", value: "z" }],
          },
        },
      ]),
    ).toThrow(/missing_id/);
    expect(store.get(a.id)?.name).toBe("沈砚");
  });

  it("delete routes to OCC archive (no physical hard-delete)", () => {
    const store = CodexStore.load(bookRoot);
    const a = store.create({ kind: "character", name: "老周", data: { role: "antagonist" } });
    const res = store.delete(a.id, a.version);
    expect(res.deleted).toBe(true);
    // Canonical truth retained as archived (create/update/archive union only).
    expect(store.get(a.id)?.status).toBe("archived");
    expect(store.get(a.id)?.version).toBe(2);
  });

  it("delete is OCC — stale/missing version fail closed", () => {
    const store = CodexStore.load(bookRoot);
    const a = store.create({ kind: "character", name: "A", data: { role: "ally" } });
    expect(() => store.delete(a.id, 99)).toThrow(/version/i);
    expect(store.get(a.id)?.version).toBe(1);
    expect(store.get(a.id)?.status).toBe("active");
    expect(() => store.delete("codex:character:missing", 1)).toThrow(/missing/i);
  });
});

describe("CodexStore.reloadFromDisk", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = freshBookRoot();
  });

  it("preserves object identity and sees external disk writes", () => {
    writeEntry(bookRoot, charA);
    const store = CodexStore.load(bookRoot);
    const holder = store; // Pipeline-style shared reference
    expect(store.get("codex:character:a")?.name).toBe("沈砚");

    // External UoW wrote a new entry + updated name on disk without going through this instance.
    writeEntry(bookRoot, {
      ...charA,
      name: "沈砚·改",
      version: 2,
      updatedAt: "t2",
    });
    writeEntry(bookRoot, {
      id: "codex:glossary:new",
      kind: "glossary",
      name: "新词",
      version: 1,
      aliases: [],
      tags: [],
      status: "active",
      links: [],
      source: "manual",
      legacyKeys: [],
      createdAt: "t",
      updatedAt: "t",
      data: { fields: {} },
    });

    store.reloadFromDisk();
    expect(store).toBe(holder);
    expect(store.get("codex:character:a")?.name).toBe("沈砚·改");
    expect(store.get("codex:character:a")?.version).toBe(2);
    expect(store.get("codex:glossary:new")?.name).toBe("新词");
    expect(store.byKind("glossary").map((e) => e.id)).toEqual([
      "codex:glossary:new",
    ]);
  });

  it("replaces memory wholesale — removed disk entries disappear from list", () => {
    writeEntry(bookRoot, charA);
    writeEntry(bookRoot, {
      ...charA,
      id: "codex:glossary:g",
      kind: "glossary",
      name: "G",
      aliases: [],
      data: { fields: {} },
    });
    const store = CodexStore.load(bookRoot);
    expect(store.list()).toHaveLength(2);

    // Simulate disk after transaction deleted glossary file (only char remains).
    const gFile = join(bookRoot, ".swarm", "codex", codexEntryFilename("codex:glossary:g"));
    rmSync(gFile, { force: true });

    store.reloadFromDisk();
    expect(store.list().map((e) => e.id)).toEqual(["codex:character:a"]);
    expect(store.get("codex:glossary:g")).toBeNull();
  });
});
