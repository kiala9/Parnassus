import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexEntrySchema, type CodexEntry, type CodexOp } from "@muses/writing-contracts";
import { CodexStore, planCodexOpBatch } from "./fs-codex-store.js";

const NOW = "2026-07-20T10:00:00.000Z";
const roots: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function glossary(
  id: string,
  options: {
    name?: string;
    version?: number;
    status?: "active" | "archived";
  } = {},
): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "glossary",
    name: options.name ?? id,
    version: options.version ?? 1,
    status: options.status ?? "active",
    source: "manual",
    createdAt: "2026-07-19T00:00:00.000Z",
    updatedAt: "2026-07-19T00:00:00.000Z",
    data: { fields: {} },
  });
}

function character(
  id: string,
  options: { name?: string; version?: number } = {},
): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "character",
    name: options.name ?? id,
    version: options.version ?? 1,
    status: "active",
    source: "extracted",
    createdAt: "2026-07-19T00:00:00.000Z",
    updatedAt: "2026-07-19T00:00:00.000Z",
    data: { role: "minor", knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
  });
}

describe("planCodexOpBatch", () => {
  it("plans checkpoint-shaped upsert / patch / archive ops (distinct targets)", () => {
    const current = [
      character("codex:character:lin", { name: "林秋", version: 2 }),
      glossary("codex:glossary:old", { name: "旧词", version: 1 }),
    ];
    const ops: CodexOp[] = [
      {
        type: "upsert",
        expectedVersion: null,
        entry: {
          id: "codex:glossary:term",
          kind: "glossary",
          name: "灵根",
          data: { fields: { tier: "甲" } },
        },
      },
      {
        type: "patch",
        id: "codex:character:lin",
        expectedVersion: 2,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.currentLocation", value: "皇城" }],
        },
      },
      {
        type: "archive",
        id: "codex:glossary:old",
        expectedVersion: 1,
      },
    ];

    const plan = planCodexOpBatch(current, ops, "extracted", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.changedIds).toEqual([
      "codex:glossary:term",
      "codex:character:lin",
      "codex:glossary:old",
    ]);
    expect(plan.transitions).toHaveLength(3);

    const term = plan.finalEntries.find((e) => e.id === "codex:glossary:term");
    expect(term?.source).toBe("extracted");
    expect(term?.version).toBe(1);

    const lin = plan.finalEntries.find((e) => e.id === "codex:character:lin");
    expect((lin?.data as { currentLocation?: string }).currentLocation).toBe("皇城");
    expect(lin?.version).toBe(3);

    const old = plan.finalEntries.find((e) => e.id === "codex:glossary:old");
    expect(old?.status).toBe("archived");
    expect(old?.version).toBe(2);
  });

  it("same-batch sequential: later ops see earlier creates in finalEntries (distinct ids)", () => {
    const current = [glossary("codex:glossary:keep", { name: "keep", version: 1 })];
    const ops: CodexOp[] = [
      {
        type: "upsert",
        expectedVersion: null,
        entry: {
          id: "codex:character:new",
          kind: "character",
          name: "新人",
          data: { role: "minor", knownInfo: [], unknownInfo: [], behavioralConstraints: [] },
        },
      },
      {
        type: "patch",
        id: "codex:glossary:keep",
        expectedVersion: 1,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "kept-renamed" }],
        },
      },
      {
        type: "archive",
        id: "codex:character:new",
        expectedVersion: 1,
      },
    ];

    // create new @v1 then archive new @expectedVersion 1 — same-id chain is
    // legal for planCodexOpBatch (MutationIntent batch still rejects duplicates).
    const sameId = planCodexOpBatch([], [
      ops[0]!,
      { type: "archive", id: "codex:character:new", expectedVersion: 1 },
    ], "extracted", NOW);
    expect(sameId.ok).toBe(true);
    if (!sameId.ok) return;
    expect(sameId.finalEntries.find((e) => e.id === "codex:character:new")?.status).toBe(
      "archived",
    );
    expect(sameId.finalEntries.find((e) => e.id === "codex:character:new")?.version).toBe(2);

    // Distinct-id sequential batch: create + patch existing — both land in finalEntries.
    const plan = planCodexOpBatch(current, [ops[0]!, ops[1]!], "extracted", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.changedIds).toEqual(["codex:character:new", "codex:glossary:keep"]);
    expect(plan.finalEntries.map((e) => e.id).sort()).toEqual([
      "codex:character:new",
      "codex:glossary:keep",
    ]);
    expect(plan.finalEntries.find((e) => e.id === "codex:glossary:keep")?.name).toBe(
      "kept-renamed",
    );
    expect(plan.finalEntries.find((e) => e.id === "codex:character:new")?.version).toBe(1);
  });

  it("entries contract: write then no-op → [noop, write]; transitions stay op order", () => {
    const current = [
      glossary("codex:glossary:a", { name: "甲", version: 1 }),
      glossary("codex:glossary:b", { name: "乙", version: 1, status: "archived" }),
    ];
    const ops: CodexOp[] = [
      {
        type: "patch",
        id: "codex:glossary:a",
        expectedVersion: 1,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "甲-新" }],
        },
      },
      {
        type: "archive",
        id: "codex:glossary:b",
        expectedVersion: 1,
      },
    ];

    const plan = planCodexOpBatch(current, ops, "extracted", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.changedIds).toEqual(["codex:glossary:a"]);
    expect(plan.transitions.map((t) => t.after.id)).toEqual(["codex:glossary:a"]);
    expect(plan.entries.map((e) => e.id)).toEqual([
      "codex:glossary:b",
      "codex:glossary:a",
    ]);
    expect(plan.entries[0]!.status).toBe("archived");
    expect(plan.entries[1]!.name).toBe("甲-新");
  });

  it("entries contract: no-op then write → [noop, write]; transitions stay op order", () => {
    const current = [
      glossary("codex:glossary:a", { name: "甲", version: 1, status: "archived" }),
      glossary("codex:glossary:b", { name: "乙", version: 1 }),
    ];
    const ops: CodexOp[] = [
      {
        type: "archive",
        id: "codex:glossary:a",
        expectedVersion: 1,
      },
      {
        type: "patch",
        id: "codex:glossary:b",
        expectedVersion: 1,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "乙-新" }],
        },
      },
    ];

    const plan = planCodexOpBatch(current, ops, "extracted", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.changedIds).toEqual(["codex:glossary:b"]);
    expect(plan.transitions.map((t) => t.after.id)).toEqual(["codex:glossary:b"]);
    expect(plan.entries.map((e) => e.id)).toEqual([
      "codex:glossary:a",
      "codex:glossary:b",
    ]);
    expect(plan.entries[1]!.name).toBe("乙-新");
  });

  it("any failure yields structured error with zero plan result fields", () => {
    const current = [glossary("codex:glossary:a", { version: 1 })];
    const currentSnapshot = structuredClone(current);
    const ops: CodexOp[] = [
      {
        type: "upsert",
        expectedVersion: null,
        entry: {
          id: "codex:glossary:b",
          kind: "glossary",
          name: "b",
          data: { fields: {} },
        },
      },
      {
        type: "patch",
        id: "codex:glossary:a",
        expectedVersion: 99,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "stale" }],
        },
      },
    ];

    const plan = planCodexOpBatch(current, ops, "manual", NOW);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.error.code).toBe("version_mismatch");
    expect(current).toEqual(currentSnapshot);
    expect("transitions" in plan).toBe(false);
    expect("changedIds" in plan).toBe(false);
    expect("finalEntries" in plan).toBe(false);
  });

  it("rejects sneaky outer CodexOp keys with structured schema failure", () => {
    const plan = planCodexOpBatch(
      [],
      [
        {
          type: "upsert",
          expectedVersion: null,
          entry: { kind: "glossary", name: "g", data: { fields: {} } },
          sneaky: true,
        },
      ],
      "extracted",
      NOW,
    );
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.error.code).toBe("schema");
  });

  it("does not alias caller-owned entries or ops", () => {
    const current = [glossary("codex:glossary:a")];
    const ops: CodexOp[] = [
      {
        type: "patch",
        id: "codex:glossary:a",
        expectedVersion: 1,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "renamed" }],
        },
      },
    ];
    const currentSnapshot = structuredClone(current);
    const opsSnapshot = structuredClone(ops);

    const plan = planCodexOpBatch(current, ops, "manual", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    expect(current).toEqual(currentSnapshot);
    expect(ops).toEqual(opsSnapshot);
    expect(plan.finalEntries[0]).not.toBe(current[0]);
  });

  it("same-id patch→patch chains expectedVersion (hook upsert+resolve shape)", () => {
    const hook = CodexEntrySchema.parse({
      id: "codex:hook:h1",
      kind: "hook",
      name: "断剑",
      version: 1,
      status: "active",
      source: "extracted",
      createdAt: "2026-07-19T00:00:00.000Z",
      updatedAt: "2026-07-19T00:00:00.000Z",
      data: {
        description: "断剑",
        type: "mystery",
        startChapter: 1,
        expectedPayoff: "X",
        payoffTiming: "near-term",
        hookStatus: "planted",
        lastAdvancedChapter: 1,
      },
    });
    const ops: CodexOp[] = [
      {
        type: "patch",
        id: hook.id,
        expectedVersion: 1,
        patch: {
          kind: "hook",
          ops: [{ op: "set", field: "data.description", value: "断剑·加深" }],
        },
      },
      {
        type: "patch",
        id: hook.id,
        expectedVersion: 2,
        patch: {
          kind: "hook",
          ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
        },
      },
    ];
    const plan = planCodexOpBatch([hook], ops, "extracted", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.changedIds).toEqual([hook.id]);
    expect(plan.transitions).toHaveLength(2);
    const final = plan.finalEntries.find((e) => e.id === hook.id);
    expect(final?.version).toBe(3);
    expect(final?.kind).toBe("hook");
    if (final?.kind === "hook") {
      expect(final.data.description).toBe("断剑·加深");
      expect(final.data.hookStatus).toBe("resolved");
    }
  });

  it("same-id patch→archive chains expectedVersion (character upsert+remove)", () => {
    const lin = character("codex:character:lin", { name: "林", version: 1 });
    const ops: CodexOp[] = [
      {
        type: "patch",
        id: lin.id,
        expectedVersion: 1,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "name", value: "林惊蛰" }],
        },
      },
      {
        type: "archive",
        id: lin.id,
        expectedVersion: 2,
      },
    ];
    const plan = planCodexOpBatch([lin], ops, "extracted", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const final = plan.finalEntries.find((e) => e.id === lin.id);
    expect(final?.name).toBe("林惊蛰");
    expect(final?.status).toBe("archived");
    expect(final?.version).toBe(3);
  });

  it("same-id dual patch for secret upsert+setStatus shape", () => {
    const secret = CodexEntrySchema.parse({
      id: "codex:secret:s1",
      kind: "secret",
      name: "管家",
      version: 1,
      status: "active",
      source: "extracted",
      createdAt: "2026-07-19T00:00:00.000Z",
      updatedAt: "2026-07-19T00:00:00.000Z",
      data: {
        text: "管家",
        secretKind: "culprit",
        status: "hidden",
        revealChapter: 5,
        clues: [],
      },
    });
    const ops: CodexOp[] = [
      {
        type: "patch",
        id: secret.id,
        expectedVersion: 1,
        patch: {
          kind: "secret",
          ops: [{ op: "set", field: "data.text", value: "管家·修订" }],
        },
      },
      {
        type: "patch",
        id: secret.id,
        expectedVersion: 2,
        patch: {
          kind: "secret",
          ops: [{ op: "set", field: "data.status", value: "revealed" }],
        },
      },
    ];
    const plan = planCodexOpBatch([secret], ops, "extracted", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const final = plan.finalEntries.find((e) => e.id === secret.id);
    expect(final?.version).toBe(3);
    expect(final?.kind).toBe("secret");
    if (final?.kind === "secret") {
      expect(final.data.text).toBe("管家·修订");
      expect(final.data.status).toBe("revealed");
    }
  });
});

describe("applyOps public throw shapes (compat)", () => {
  function tmpStore(): CodexStore {
    const root = mkdtempSync(join(tmpdir(), "codex-op-throw-"));
    roots.push(root);
    return CodexStore.load(root);
  }

  it("existing-id upsert keeps exact message and omits batchError", () => {
    const store = tmpStore();
    store.create({
      id: "codex:glossary:x",
      kind: "glossary",
      name: "x",
      data: { fields: {} },
    });

    let caught: unknown;
    try {
      store.applyOps([
        {
          type: "upsert",
          expectedVersion: null,
          entry: {
            id: "codex:glossary:x",
            kind: "glossary",
            name: "y",
            data: { fields: {} },
          },
        },
      ]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    const err = caught as Error & { code?: string; batchError?: unknown };
    expect(err.message).toBe("upsert is create-only; id codex:glossary:x exists");
    expect(err.code).toBe("version_mismatch");
    expect(err.batchError).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(err, "batchError")).toBe(false);
  });

  it("invalid raw op keeps schema message/code without batchError", () => {
    const store = tmpStore();
    let caught: unknown;
    try {
      store.applyOps([
        {
          type: "upsert",
          expectedVersion: null,
          entry: { kind: "glossary", name: "g", data: { fields: {} } },
          sneaky: true,
        } as never,
      ]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    const err = caught as Error & { code?: string; batchError?: unknown };
    expect(err.message.startsWith("schema:")).toBe(true);
    expect(err.code).toBe("schema");
    expect(err.batchError).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(err, "batchError")).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it("persistence failure message is unknown: <underlying> with batchError", () => {
    const store = tmpStore();
    const spy = vi
      .spyOn(
        CodexStore.prototype as unknown as {
          applyPreparedTransitions: (...args: unknown[]) => unknown;
        },
        "applyPreparedTransitions",
      )
      .mockImplementation(() => {
        throw new Error("disk full");
      });

    let caught: unknown;
    try {
      store.applyOps([
        {
          type: "upsert",
          expectedVersion: null,
          entry: {
            id: "codex:glossary:n",
            kind: "glossary",
            name: "n",
            data: { fields: {} },
          },
        },
      ]);
    } catch (error) {
      caught = error;
    } finally {
      spy.mockRestore();
    }

    expect(caught).toBeInstanceOf(Error);
    const err = caught as Error & {
      code?: string;
      batchError?: { code: string; message: string };
    };
    expect(err.message).toBe("unknown: disk full");
    expect(err.code).toBe("unknown");
    expect(err.batchError).toEqual({ code: "unknown", message: "disk full" });
  });

  it("persists same-id hook patch chain via applyOps", () => {
    const store = tmpStore();
    store.create({
      kind: "hook",
      id: "codex:hook:h1",
      name: "断剑",
      data: {
        description: "断剑",
        type: "mystery",
        startChapter: 1,
        expectedPayoff: "X",
        payoffTiming: "near-term",
        hookStatus: "planted",
        lastAdvancedChapter: 1,
      },
    });
    const base = store.get("codex:hook:h1")!;
    const { changedIds } = store.applyOps(
      [
        {
          type: "patch",
          id: base.id,
          expectedVersion: base.version,
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.description", value: "断剑·加深" }],
          },
        },
        {
          type: "patch",
          id: base.id,
          expectedVersion: base.version + 1,
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
          },
        },
      ],
      "extracted",
    );
    expect(changedIds).toEqual([base.id]);
    const after = store.get(base.id);
    expect(after?.version).toBe(base.version + 2);
    expect(after?.kind).toBe("hook");
    if (after?.kind === "hook") {
      expect(after.data.description).toBe("断剑·加深");
      expect(after.data.hookStatus).toBe("resolved");
    }
  });
});
