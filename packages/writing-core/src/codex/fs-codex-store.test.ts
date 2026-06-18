import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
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
