import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodexEntry, CodexOp } from "@muses/writing-contracts";
import { CodexStore } from "./fs-codex-store.js";
import { previewApplyCodexOps } from "./route-delta.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function seededStore(): { store: CodexStore; entry: CodexEntry } {
  const root = mkdtempSync(join(tmpdir(), "codex-preview-"));
  roots.push(root);
  const store = CodexStore.load(root);
  const entry = store.create({
    id: "codex:character:a",
    kind: "character",
    name: "A",
    description: "remove me",
    links: [],
    data: {
      role: "protagonist",
      knownInfo: ["old"],
      growthArc: {
        initialFlaw: "fear",
        currentStage: "denial",
        milestoneChapters: [],
      },
    },
  });
  return { store, entry };
}

function stable(entry: CodexEntry): unknown {
  const { createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = entry;
  return rest;
}

describe("previewApplyCodexOps matches the canonical Store evaluator", () => {
  it("applies appendUnique, nested paths, unset, and version exactly once", () => {
    const { store, entry } = seededStore();
    const ops: CodexOp[] = [
      {
        type: "patch",
        id: entry.id,
        expectedVersion: entry.version,
        patch: {
          kind: "character",
          ops: [
            { op: "appendUnique", field: "data.knownInfo", value: "new" },
            {
              op: "appendUnique",
              field: "links",
              value: { targetId: "codex:character:b", role: "knows" },
            },
            {
              op: "set",
              field: "data.growthArc.currentStage",
              value: "acceptance",
            },
            { op: "unset", field: "description" },
          ],
        },
      },
    ];
    const preview = previewApplyCodexOps([entry], ops)[0]!;
    const applied = store.applyOps(ops, "manual").entries[0]!;
    expect(stable(preview)).toEqual(stable(applied));
  });

  it("keeps semantic no-ops at the same version", () => {
    const { entry } = seededStore();
    const preview = previewApplyCodexOps([entry], [
      {
        type: "patch",
        id: entry.id,
        expectedVersion: entry.version,
        patch: {
          kind: "character",
          ops: [{ op: "appendUnique", field: "data.knownInfo", value: "old" }],
        },
      },
    ])[0]!;
    expect(preview.version).toBe(entry.version);
    expect(preview.data).toEqual(entry.data);
  });

  it("rejects stale versions and existing-id create-only upserts", () => {
    const { entry } = seededStore();
    expect(() =>
      previewApplyCodexOps([entry], [
        {
          type: "patch",
          id: entry.id,
          expectedVersion: entry.version + 1,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "name", value: "stale" }],
          },
        },
      ]),
    ).toThrow(/version/i);
    expect(() =>
      previewApplyCodexOps([entry], [
        {
          type: "upsert",
          expectedVersion: null,
          entry: { id: entry.id, kind: "character", name: "duplicate", data: { role: "minor" } },
        },
      ]),
    ).toThrow(/create|exist|version/i);
  });
});
