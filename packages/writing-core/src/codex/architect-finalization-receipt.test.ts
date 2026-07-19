import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ArchitectFinalizationReceiptStore,
  type ArchitectFinalizationReceipt,
} from "./architect-finalization-receipt.js";

function receipt(revision: number): ArchitectFinalizationReceipt {
  return {
    schemaVersion: 1,
    bookId: "book-1",
    draftIndex: 2,
    revision,
    foundationVersion: 2,
    contentHash: `hash-${revision}`,
    entryVersions: { "codex:character:lead": revision },
    committedAt: "2026-07-19T00:00:00.000Z",
  };
}

function root(): string {
  return mkdtempSync(join(tmpdir(), "muses-architect-receipt-"));
}

describe("ArchitectFinalizationReceiptStore", () => {
  it("writes, parses, and returns detached values", () => {
    const store = new ArchitectFinalizationReceiptStore(root());
    const written = store.write(receipt(1));
    written.receipt.entryVersions["codex:character:lead"] = 99;

    expect(store.read()).toEqual(receipt(1));
  });

  it("undo removes a first receipt and is idempotent", () => {
    const store = new ArchitectFinalizationReceiptStore(root());
    const written = store.write(receipt(1));

    written.undo();
    written.undo();
    expect(store.read()).toBeNull();
  });

  it("undo restores the exact previous receipt bytes", () => {
    const bookRoot = root();
    const store = new ArchitectFinalizationReceiptStore(bookRoot);
    store.write(receipt(1));
    const path = join(bookRoot, ".swarm", "architect-finalization", "receipt.json");
    const before = readFileSync(path);

    const second = store.write(receipt(2));
    second.undo();

    expect(readFileSync(path)).toEqual(before);
    expect(store.read()).toEqual(receipt(1));
  });

  it("fails loud on a corrupt receipt without deleting forensic bytes", () => {
    const bookRoot = root();
    const store = new ArchitectFinalizationReceiptStore(bookRoot);
    store.write(receipt(1));
    const path = join(bookRoot, ".swarm", "architect-finalization", "receipt.json");
    writeFileSync(path, "{broken", "utf8");

    expect(() => store.read()).toThrow(/not valid JSON/);
    expect(readFileSync(path, "utf8")).toBe("{broken");
  });
});
