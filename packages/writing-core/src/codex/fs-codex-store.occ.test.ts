import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertCodexReadyForGeneration, CodexStore } from "./fs-codex-store.js";
import { codexEntryFilename } from "./codex-id.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmpStore(): CodexStore {
  const d = mkdtempSync(join(tmpdir(), "codex-occ-"));
  dirs.push(d);
  return CodexStore.load(d);
}

const ev = { evidence: { note: "t" } as const, sourceChapter: 0 as const };

describe("CodexStore OCC batch (REOPEN-2)", () => {
  it("rejects whole batch on missing id with zero writes", () => {
    const store = tmpStore();
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:glossary:missing",
        kind: "glossary",
        expectedVersion: 1,
        baseVersion: 1,
        patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "x" }] },
        ...ev,
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("missing_id");
    expect(store.list()).toHaveLength(0);
  });

  it("rejects version mismatch with zero writes", () => {
    const store = tmpStore();
    store.create(
      { kind: "glossary", id: "codex:glossary:g", name: "g", data: { fields: { a: "1" } } },
      "manual",
    );
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:glossary:g",
        kind: "glossary",
        expectedVersion: 99,
        baseVersion: 99,
        patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "g2" }] },
        ...ev,
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("version_mismatch");
    expect(store.get("codex:glossary:g")?.version).toBe(1);
  });

  it("rejects duplicate target ids in one batch (no sequential sim)", () => {
    const store = tmpStore();
    store.create(
      { kind: "glossary", id: "codex:glossary:g", name: "g", data: { fields: {} } },
      "manual",
    );
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:glossary:g",
        kind: "glossary",
        expectedVersion: 1,
        baseVersion: 1,
        patch: { kind: "glossary", ops: [{ op: "set", field: "name", value: "g1" }] },
        ...ev,
      },
      {
        action: "archive",
        id: "codex:glossary:g",
        kind: "glossary",
        expectedVersion: 2,
        baseVersion: 2,
        ...ev,
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("duplicate_id");
    expect(store.get("codex:glossary:g")?.name).toBe("g");
    expect(store.get("codex:glossary:g")?.version).toBe(1);
  });

  it("create null succeeds; existing-id create fails; upsert create-only", () => {
    const store = tmpStore();
    const ok = store.applyMutationBatch([
      {
        action: "create",
        expectedVersion: null,
        entry: {
          kind: "character",
          id: "codex:character:lin",
          name: "林",
          data: { role: "protagonist", behavioralConstraints: ["冷静"] },
          source: "architect",
        },
        evidence: { note: "occ-create" },
        sourceChapter: 0,
      },
    ]);
    expect(ok.ok).toBe(true);
    expect(() =>
      store.upsert({
        kind: "character",
        id: "codex:character:lin",
        name: "林2",
        data: { role: "protagonist" },
      }),
    ).toThrow(/create-only|exists/);
  });

  it("typed field ops execute; set-same is true no-op (no version bump)", () => {
    const store = tmpStore();
    store.create(
      {
        kind: "character",
        id: "codex:character:a",
        name: "A",
        data: { role: "protagonist", knownInfo: ["k1"], behavioralConstraints: ["lock-a"] },
        notes: "temp",
      },
      "manual",
    );
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:character:a",
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: "character",
          ops: [
            { op: "set", field: "data.role", value: "ally" },
            { op: "unset", field: "notes" },
            { op: "appendUnique", field: "data.knownInfo", value: "k2" },
            { op: "appendUnique", field: "data.knownInfo", value: "k1" },
          ],
        },
        ...ev,
      },
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.changedIds).toEqual(["codex:character:a"]);
    const e = store.get("codex:character:a")!;
    expect(e.version).toBe(2);
    expect(e.notes).toBeUndefined();
    expect(e.data).toMatchObject({ role: "ally", knownInfo: ["k1", "k2"] });

    const noop = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:character:a",
        kind: "character",
        expectedVersion: 2,
        baseVersion: 2,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.role", value: "ally" }],
        },
        ...ev,
      },
    ]);
    expect(noop.ok).toBe(true);
    if (noop.ok) expect(noop.changedIds).toEqual([]);
    expect(store.get("codex:character:a")?.version).toBe(2);
  });

  it("applyOps rejects existing-id upsert and returns changedIds", () => {
    const store = tmpStore();
    store.create({ kind: "character", id: "codex:character:x", name: "X", data: { role: "minor" } });
    expect(() =>
      store.applyOps([
        {
          type: "upsert",
          expectedVersion: null,
          entry: { kind: "character", id: "codex:character:x", name: "Y", data: { role: "minor" } },
        },
      ]),
    ).toThrow(/create-only|exists/);
    const { entries, changedIds } = store.applyOps([
      {
        type: "upsert",
        expectedVersion: null,
        entry: { kind: "glossary", id: "codex:glossary:n", name: "N", data: { fields: {} } },
      },
    ]);
    expect(entries).toHaveLength(1);
    expect(changedIds).toEqual(["codex:glossary:n"]);
  });

  it("rejects data.role value 42 at schema parse", () => {
    const store = tmpStore();
    store.create({
      kind: "character",
      id: "codex:character:a",
      name: "A",
      data: { role: "protagonist" },
    });
    const res = store.applyMutationBatch([
      {
        action: "update",
        id: "codex:character:a",
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.role", value: 42 as never }],
        },
        ...ev,
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("schema");
  });

  it("forensic blockers persist across restart until same filename is repaired", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-forensic-"));
    dirs.push(root);
    const codexDir = join(root, ".swarm", "codex");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      join(codexDir, codexEntryFilename("codex:glossary:bad")),
      JSON.stringify({ kind: "glossary", id: "codex:glossary:bad", name: "x" }),
      "utf8",
    );
    const store = CodexStore.load(root);
    expect(store.listReadinessBlockers().some((b) => b.code === "generation_blocked")).toBe(true);
    expect(store.isReadyForGeneration()).toBe(false);
    const again = CodexStore.load(root);
    expect(again.isReadyForGeneration()).toBe(false);
    again.create(
      { kind: "glossary", id: "codex:glossary:bad", name: "fixed", data: { fields: { k: "v" } } },
      "manual",
    );
    expect(again.isReadyForGeneration()).toBe(true);
    expect(CodexStore.load(root).isReadyForGeneration()).toBe(true);
  });
});
