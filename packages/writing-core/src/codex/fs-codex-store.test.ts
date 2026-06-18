import { describe, it, expect, beforeEach } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CodexStore } from "./fs-codex-store.js";

function freshBookRoot(): string {
  return mkdtempSync(join(tmpdir(), "codex-test-"));
}

function writeRaw(bookRoot: string, filename: string, obj: unknown): void {
  const dir = join(bookRoot, ".swarm", "codex");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, filename), JSON.stringify(obj), "utf8");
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
  data: { role: "protagonist" },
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
    writeRaw(bookRoot, "codex-character-a.json", charA);
    const store = CodexStore.load(bookRoot);
    expect(store.get("codex:character:a")?.name).toBe("沈砚");
    expect(store.byKind("character").length).toBe(1);
    expect(store.resolveName("沈砚").map((e) => e.id)).toEqual(["codex:character:a"]);
    expect(store.resolveName("沈三郎").map((e) => e.id)).toEqual(["codex:character:a"]);
  });

  it("resolveName returns ALL matches on name collision (HR M9)", () => {
    writeRaw(bookRoot, "codex-character-a.json", charA);
    writeRaw(bookRoot, "codex-glossary-b.json", {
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

describe("CodexStore.upsert + history + corrupt isolation", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = freshBookRoot();
  });

  it("creates v1, then re-upsert bumps to v2 and snapshots v1 to history", () => {
    const store = CodexStore.load(bookRoot);
    const v1 = store.upsert({ kind: "character", name: "沈砚", data: { role: "protagonist" } });
    expect(v1.version).toBe(1);
    expect(v1.id.startsWith("codex:character:")).toBe(true);

    const v2 = store.upsert({
      kind: "character",
      id: v1.id,
      name: "沈砚之",
      data: { role: "protagonist" },
    });
    expect(v2.version).toBe(2);
    expect(v2.createdAt).toBe(v1.createdAt);

    const hist = store.history(v1.id);
    expect(hist.map((h) => h.version)).toEqual([1]);
  });

  it("writes are atomic (no leftover .tmp) and reload sees latest", () => {
    const store = CodexStore.load(bookRoot);
    const e = store.upsert({ kind: "glossary", name: "暗影组织", data: { fields: { a: "b" } } });
    const reloaded = CodexStore.load(bookRoot);
    expect(reloaded.get(e.id)?.name).toBe("暗影组织");
    const dir = join(bookRoot, ".swarm", "codex");
    const stray = readdirSync(dir).filter((n) => n.endsWith(".tmp"));
    expect(stray).toEqual([]);
  });

  it("quarantines an unparseable file to .corrupt and still loads the rest", () => {
    const store = CodexStore.load(bookRoot);
    const good = store.upsert({ kind: "character", name: "阿萝", data: { role: "ally" } });
    writeRaw(bookRoot, "codex-character-broken.json", { id: "x", kind: "character" });
    const reloaded = CodexStore.load(bookRoot);
    expect(reloaded.get(good.id)?.name).toBe("阿萝");
    expect(existsSync(join(bookRoot, ".swarm", "codex", ".corrupt", "codex-character-broken.json"))).toBe(true);
  });

  it("quarantines RAW invalid JSON without crashing load (Blocker 2)", () => {
    const store = CodexStore.load(bookRoot);
    const good = store.upsert({ kind: "character", name: "阿萝", data: { role: "ally" } });
    const dir = join(bookRoot, ".swarm", "codex");
    writeFileSync(join(dir, "codex-bad-json.json"), "{ not json", "utf8");
    const reloaded = CodexStore.load(bookRoot);
    expect(reloaded.get(good.id)?.name).toBe("阿萝");
    expect(existsSync(join(dir, ".corrupt", "codex-bad-json.json"))).toBe(true);
  });

  it("does NOT snapshot history when an update fails validation (Major 6)", () => {
    const store = CodexStore.load(bookRoot);
    const v1 = store.upsert({ kind: "character", name: "沈砚", data: { role: "protagonist" } });
    expect(() =>
      store.upsert({
        kind: "character",
        id: v1.id,
        name: "沈砚",
        data: { role: "not-a-real-role" as never },
      }),
    ).toThrow();
    expect(store.history(v1.id)).toEqual([]);
  });

  it("rename updates byName index — old name no longer resolves (HR7 Blocker 3)", () => {
    const store = CodexStore.load(bookRoot);
    const v1 = store.upsert({ kind: "character", name: "旧名", data: { role: "minor" } });
    store.upsert({ kind: "character", id: v1.id, name: "新名", data: { role: "minor" } });
    expect(store.resolveName("旧名")).toEqual([]);
    expect(store.resolveName("新名").map((e) => e.id)).toEqual([v1.id]);
  });
});

describe("CodexStore.applyOps + archive + delete + integrity", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = freshBookRoot();
  });

  it("applyOps handles upsert, patch (base+data), and archive", () => {
    const store = CodexStore.load(bookRoot);
    const a = store.upsert({ kind: "character", name: "沈砚", data: { role: "protagonist" } });
    const res = store.applyOps([
      {
        type: "patch",
        id: a.id,
        patch: {
          kind: "character",
          base: { name: "沈砚之" },
          data: { contrastDetail: "冷面" },
        },
      },
      { type: "archive", id: a.id },
    ]);
    expect(res.length).toBe(2);
    const after = store.get(a.id)!;
    expect(after.name).toBe("沈砚之");
    expect(after.status).toBe("archived");
    expect((after as { data: { contrastDetail?: string } }).data.contrastDetail).toBe("冷面");
  });

  it("delete reports store-internal dangling links", () => {
    const store = CodexStore.load(bookRoot);
    const target = store.upsert({ kind: "character", name: "老周", data: { role: "antagonist" } });
    store.upsert({
      kind: "character",
      name: "沈砚",
      data: { role: "protagonist" },
      links: [{ targetId: target.id, role: "rival" }],
    });
    const { deleted, internalDangling } = store.delete(target.id);
    expect(deleted).toBe(true);
    expect(internalDangling).toContain(target.id);
  });

  it("applyOps stamps source='extracted' by default, 'manual' when asked (Major 4)", () => {
    const store = CodexStore.load(bookRoot);
    const [a] = store.applyOps([
      { type: "upsert", entry: { kind: "character", name: "沈砚", data: { role: "protagonist" } } },
    ]);
    expect(a.source).toBe("extracted");
    const [b] = store.applyOps(
      [{ type: "upsert", entry: { kind: "character", name: "阿萝", data: { role: "ally" } } }],
      "manual",
    );
    expect(b.source).toBe("manual");
  });

  it("applyOps treats kind-mismatch patch and missing-id ops as no-ops (Major 4)", () => {
    const store = CodexStore.load(bookRoot);
    const a = store.upsert({ kind: "character", name: "沈砚", data: { role: "protagonist" } });
    const res = store.applyOps([
      {
        type: "patch",
        id: a.id,
        patch: { kind: "hook", data: { description: "x", type: "mystery", startChapter: 1 } },
      },
      { type: "patch", id: "codex:character:missing", patch: { kind: "character", base: { name: "z" } } },
      { type: "archive", id: "codex:character:missing" },
    ]);
    expect(res).toEqual([]);
    expect(store.get(a.id)?.name).toBe("沈砚");
  });

  it("delete removes the entry from byName too (HR7)", () => {
    const store = CodexStore.load(bookRoot);
    const a = store.upsert({ kind: "character", name: "老周", data: { role: "antagonist" } });
    store.delete(a.id);
    expect(store.resolveName("老周")).toEqual([]);
    expect(store.get(a.id)).toBeNull();
  });
});
