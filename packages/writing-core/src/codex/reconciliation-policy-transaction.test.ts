import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodexMutationIntent } from "@muses/writing-contracts";
import { CodexStore } from "./fs-codex-store.js";
import {
  applyReconciliationAutoTransaction,
  ReconciliationAutoTransactionError,
} from "./reconciliation-policy-transaction.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeStore(): { store: CodexStore; id: string; root: string } {
  const root = mkdtempSync(join(tmpdir(), "recon-policy-tx-"));
  roots.push(root);
  const store = CodexStore.load(root);
  const entry = store.create({
    id: "codex:character:lin",
    kind: "character",
    name: "林秋",
    data: {
      role: "protagonist",
      knownInfo: [],
      unknownInfo: [],
      behavioralConstraints: [],
      currentLocation: "山门",
      currentState: "正常",
    },
  });
  return { store, id: entry.id, root };
}

function update(
  id: string,
  version: number,
  field: "data.currentLocation" | "name",
  value: string,
): CodexMutationIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion: version,
    baseVersion: version,
    patch: { kind: "character", ops: [{ op: "set", field, value }] },
    evidence: { note: "chapter evidence", refs: ["locationChanges/0"] },
    sourceChapter: 3,
  };
}

describe("applyReconciliationAutoTransaction", () => {
  it("applies a merged AUTO intent and undo restores memory, disk and version", () => {
    const { store, id, root } = makeStore();
    const before = store.get(id)!;
    const result = applyReconciliationAutoTransaction(store, [
      update(id, before.version, "data.currentLocation", "北境"),
    ]);

    expect(result.changedIds).toEqual([id]);
    expect(store.get(id)).toMatchObject({ version: before.version + 1 });
    expect(store.get(id)?.data).toMatchObject({ currentLocation: "北境" });

    result.undo();
    result.undo();
    expect(store.get(id)).toEqual(before);
    expect(CodexStore.load(root).get(id)).toEqual(before);
  });

  it("rejects review-required fields before writing", () => {
    const { store, id } = makeStore();
    const before = store.get(id)!;
    expect(() =>
      applyReconciliationAutoTransaction(store, [
        update(id, before.version, "name", "未审核新名"),
      ]),
    ).toThrow(ReconciliationAutoTransactionError);
    expect(store.get(id)).toEqual(before);
  });

  it("treats semantic no-op as zero changed ids and zero version bump", () => {
    const { store, id } = makeStore();
    const before = store.get(id)!;
    const result = applyReconciliationAutoTransaction(store, [
      update(id, before.version, "data.currentLocation", "山门"),
    ]);
    expect(result.changedIds).toEqual([]);
    expect(store.get(id)).toEqual(before);
  });
});
