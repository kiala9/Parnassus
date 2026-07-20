import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexEntrySchema, type CodexEntry } from "@muses/writing-contracts";
import {
  CodexStore,
  planCodexMutationBatch,
} from "./fs-codex-store.js";
import { codexEntryFilename } from "./codex-id.js";

const roots: string[] = [];
const NOW = "2026-07-20T08:09:10.111Z";
const evidence = { evidence: { note: "mutation-plan-test" }, sourceChapter: 99 } as const;

afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeStore(): { root: string; store: CodexStore } {
  const root = mkdtempSync(join(tmpdir(), "codex-mutation-plan-"));
  roots.push(root);
  return { root, store: CodexStore.load(root) };
}

function glossary(
  id: string,
  options: {
    name?: string;
    version?: number;
    status?: "active" | "archived";
    source?: "manual" | "extracted" | "migrated" | "architect" | "reconciler";
    sourceChapter?: number;
    createdAt?: string;
    updatedAt?: string;
  } = {},
): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "glossary",
    name: options.name ?? id,
    version: options.version ?? 1,
    status: options.status ?? "active",
    source: options.source ?? "manual",
    ...(options.sourceChapter === undefined ? {} : { sourceChapter: options.sourceChapter }),
    createdAt: options.createdAt ?? "2026-07-19T00:00:00.000Z",
    updatedAt: options.updatedAt ?? "2026-07-19T00:00:00.000Z",
    data: { fields: {} },
  });
}

describe("planCodexMutationBatch", () => {
  it("plans mixed create/update/archive with exact apply bytes and entry parity", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-19T00:00:00.000Z"));
    const { root, store } = makeStore();
    const updateBefore = store.create(
      {
        id: "codex:glossary:update",
        kind: "glossary",
        name: "before",
        sourceChapter: 7,
        data: { fields: { phase: "old" } },
      },
      "architect",
    );
    const archiveBefore = store.create(
      {
        id: "codex:glossary:archive",
        kind: "glossary",
        name: "archive",
        sourceChapter: 3,
        data: { fields: {} },
      },
      "migrated",
    );
    const noOpBefore = store.create({
      id: "codex:glossary:noop",
      kind: "glossary",
      name: "same",
      data: { fields: {} },
    });
    const current = store.list();
    const intents = [
      {
        action: "create",
        expectedVersion: null,
        entry: {
          id: "codex:glossary:create",
          kind: "glossary",
          name: "created",
          source: "reconciler",
          sourceChapter: 4,
          data: { fields: {} },
        },
        ...evidence,
      },
      {
        action: "update",
        id: updateBefore.id,
        kind: "glossary",
        expectedVersion: updateBefore.version,
        baseVersion: updateBefore.version,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "after" }],
        },
        ...evidence,
      },
      {
        action: "archive",
        id: archiveBefore.id,
        kind: "glossary",
        expectedVersion: archiveBefore.version,
        baseVersion: archiveBefore.version,
        ...evidence,
      },
      {
        action: "update",
        id: noOpBefore.id,
        kind: "glossary",
        expectedVersion: noOpBefore.version,
        baseVersion: noOpBefore.version,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "same" }],
        },
        ...evidence,
      },
    ] as const;

    const plan = planCodexMutationBatch(current, intents, "extracted", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.changedIds).toEqual([
      "codex:glossary:create",
      updateBefore.id,
      archiveBefore.id,
    ]);
    expect(plan.transitions).toHaveLength(3);
    expect(plan.entries[0]?.id).toBe(noOpBefore.id);

    vi.setSystemTime(new Date(NOW));
    const applied = store.applyMutationBatch(intents, "extracted");
    expect(applied).toEqual({
      ok: true,
      changedIds: plan.changedIds,
      entries: plan.entries,
    });
    expect(store.list()).toEqual(plan.finalEntries);

    for (const transition of plan.transitions) {
      const filename = codexEntryFilename(transition.after.id);
      const canonicalPath = join(root, ".swarm", "codex", filename);
      expect(readFileSync(canonicalPath, "utf8")).toBe(
        JSON.stringify(transition.after, null, 2),
      );
      if (transition.before) {
        const historyPath = join(
          root,
          ".swarm",
          "codex",
          ".history",
          filename.replace(/\.json$/, ""),
          `${transition.before.version}.json`,
        );
        expect(readFileSync(historyPath, "utf8")).toBe(
          JSON.stringify(transition.before, null, 2),
        );
      }
    }

    const created = store.get("codex:glossary:create")!;
    expect(created).toMatchObject({
      source: "reconciler",
      sourceChapter: 4,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(store.get(updateBefore.id)).toMatchObject({
      source: "architect",
      sourceChapter: 7,
      createdAt: updateBefore.createdAt,
      updatedAt: NOW,
    });
    expect(store.get(archiveBefore.id)).toMatchObject({
      source: "migrated",
      sourceChapter: 3,
      updatedAt: NOW,
    });
    expect(store.get(noOpBefore.id)?.updatedAt).toBe(noOpBefore.updatedAt);
  });

  it("returns failure without mutating planner inputs or durable store state", () => {
    const { root, store } = makeStore();
    const current = [glossary("codex:glossary:current")];
    const intents = [
      {
        action: "create",
        expectedVersion: null,
        entry: {
          id: "codex:glossary:would-create",
          kind: "glossary",
          name: "new",
          data: { fields: {} },
        },
        ...evidence,
      },
      {
        action: "archive",
        id: "codex:glossary:missing",
        kind: "glossary",
        expectedVersion: 1,
        baseVersion: 1,
        ...evidence,
      },
    ];
    const currentSnapshot = structuredClone(current);
    const intentSnapshot = structuredClone(intents);
    const plan = planCodexMutationBatch(current, intents, "manual", NOW);
    expect(plan).toMatchObject({ ok: false, error: { code: "missing_id" } });
    expect(current).toEqual(currentSnapshot);
    expect(intents).toEqual(intentSnapshot);

    store.create({
      id: "codex:glossary:current",
      kind: "glossary",
      name: "codex:glossary:current",
      data: { fields: {} },
    });
    const storeBefore = store.list();
    const applied = store.applyMutationBatch(intents);
    expect(applied).toMatchObject({ ok: false, error: { code: "missing_id" } });
    expect(store.list()).toEqual(storeBefore);
    expect(
      existsSync(
        join(
          root,
          ".swarm",
          "codex",
          codexEntryFilename("codex:glossary:would-create"),
        ),
      ),
    ).toBe(false);
  });

  it.each(["empty", "update"] as const)(
    "rejects duplicate current ids before planning %s intents without mutating inputs",
    (intentMode) => {
      const id = "codex:glossary:duplicate-current";
      const current = [
        glossary(id, { name: "version-one", version: 1 }),
        glossary(id, { name: "version-two", version: 2 }),
      ];
      const intents: unknown[] = intentMode === "empty"
        ? []
        : [
            {
              action: "update",
              id,
              kind: "glossary",
              expectedVersion: 1,
              baseVersion: 1,
              patch: {
                kind: "glossary",
                ops: [{ op: "set", field: "name", value: "updated" }],
              },
              ...evidence,
            },
          ];
      const currentSnapshot = structuredClone(current);
      const intentsSnapshot = structuredClone(intents);

      const plan = planCodexMutationBatch(current, intents, "manual", NOW);

      expect(plan).toEqual({
        ok: false,
        error: {
          code: "duplicate_id",
          message: `duplicate current entry id: ${id}`,
          id,
        },
      });
      expect(current).toEqual(currentSnapshot);
      expect(intents).toEqual(intentsSnapshot);
    },
  );

  it("omits update/archive no-op transitions and preserves target results", () => {
    const same = glossary("codex:glossary:same", { name: "same" });
    const archived = glossary("codex:glossary:archived", {
      status: "archived",
      version: 2,
    });
    const plan = planCodexMutationBatch(
      [same, archived],
      [
        {
          action: "update",
          id: same.id,
          kind: "glossary",
          expectedVersion: same.version,
          baseVersion: same.version,
          patch: {
            kind: "glossary",
            ops: [{ op: "set", field: "name", value: "same" }],
          },
          ...evidence,
        },
        {
          action: "archive",
          id: archived.id,
          kind: "glossary",
          expectedVersion: archived.version,
          baseVersion: archived.version,
          ...evidence,
        },
      ],
      "manual",
      NOW,
    );

    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.changedIds).toEqual([]);
    expect(plan.transitions).toEqual([]);
    expect(plan.entries).toEqual([same, archived]);
    expect(plan.finalEntries).toEqual([same, archived]);
  });

  it("resolves each anonymous create id exactly once and never aliases inputs or outputs", () => {
    const current = [glossary("codex:glossary:existing")];
    const intents = [
      {
        action: "create",
        expectedVersion: null,
        entry: { kind: "glossary", name: "anonymous", data: { fields: {} } },
        ...evidence,
      },
      {
        action: "create",
        expectedVersion: null,
        entry: {
          id: "codex:glossary:explicit",
          kind: "glossary",
          name: "explicit",
          data: { fields: {} },
        },
        ...evidence,
      },
    ];
    const currentSnapshot = structuredClone(current);
    const intentsSnapshot = structuredClone(intents);
    let calls = 0;
    const plan = planCodexMutationBatch(current, intents, "extracted", NOW, () => {
      calls += 1;
      return "codex:glossary:generated-once";
    });

    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(calls).toBe(1);
    expect(plan.changedIds).toEqual([
      "codex:glossary:generated-once",
      "codex:glossary:explicit",
    ]);
    expect(plan.transitions[0]?.after.id).toBe("codex:glossary:generated-once");
    expect(plan.transitions[0]?.after.updatedAt).toBe(NOW);
    expect(current).toEqual(currentSnapshot);
    expect(intents).toEqual(intentsSnapshot);

    intents[0]!.entry.name = "mutated input";
    current[0]!.name = "mutated current";
    plan.entries[0]!.name = "mutated result";
    plan.transitions[0]!.after.name = "mutated transition";
    expect(plan.finalEntries.find((entry) => entry.id === "codex:glossary:existing")?.name)
      .toBe("codex:glossary:existing");
    expect(plan.finalEntries.find((entry) => entry.id === "codex:glossary:generated-once")?.name)
      .toBe("anonymous");
  });

  it("persists an anonymous create with the planner-resolved id and single batch timestamp", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    const { root, store } = makeStore();
    const applied = store.applyMutationBatch(
      [
        {
          action: "create",
          expectedVersion: null,
          entry: { kind: "glossary", name: "anonymous", data: { fields: {} } },
          ...evidence,
        },
      ],
      "extracted",
    );

    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const id = applied.changedIds[0]!;
    expect(applied.entries).toHaveLength(1);
    expect(applied.entries[0]).toMatchObject({
      id,
      source: "extracted",
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(store.get(id)).toEqual(applied.entries[0]);
    expect(
      readFileSync(join(root, ".swarm", "codex", codexEntryFilename(id)), "utf8"),
    ).toBe(JSON.stringify(applied.entries[0], null, 2));
  });
});
