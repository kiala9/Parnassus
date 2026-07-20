import { afterEach, describe, expect, it } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CodexAutoJournalEntry,
  CodexEntry,
  CodexMutationIntent,
} from "@muses/writing-contracts";
import { codexAutoJournalFileName } from "./book-transaction-file-plan.js";
import { buildCodexAutoJournal } from "./codex-auto-journal.js";
import { CodexAutoJournalStore } from "./codex-auto-journal-store.js";

const BOOK_ID = "book:one";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "muses-auto-journal-store-"));
  roots.push(root);
  return root;
}

function store(root: string): CodexAutoJournalStore {
  return new CodexAutoJournalStore({ bookRoot: root, bookId: BOOK_ID });
}

function isSymlinkPermissionError(error: unknown): boolean {
  return (
    typeof error === "object"
    && error !== null
    && "code" in error
    && ((error as { code: unknown }).code === "EPERM"
      || (error as { code: unknown }).code === "EACCES")
  );
}

function character(location: string, version: number): CodexEntry {
  return {
    id: "codex:character:alice",
    kind: "character",
    name: "Alice",
    version,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    sourceChapter: 0,
    legacyKeys: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: {
      role: "minor",
      knownInfo: [],
      unknownInfo: [],
      behavioralConstraints: [],
      currentLocation: location,
      currentState: "normal",
    },
  } as CodexEntry;
}

function journal(
  txId: string,
  appliedAt: string,
  bookId = "book:one",
): CodexAutoJournalEntry {
  const before = character("old", 1);
  const after = {
    ...before,
    version: 2,
    data: { ...before.data, currentLocation: "new" },
  } as CodexEntry;
  const intent: CodexMutationIntent = {
    action: "update",
    id: before.id,
    kind: "character",
    expectedVersion: 1,
    baseVersion: 1,
    patch: {
      kind: "character",
      ops: [{ op: "set", field: "data.currentLocation", value: "new" }],
    },
    evidence: { note: "AUTO", refs: ["locationChanges/0"] },
    sourceChapter: 1,
  };
  return buildCodexAutoJournal({
    bookId,
    txId,
    intents: [intent],
    before: [before],
    after: [after],
    appliedAt,
    provenance: { agent: "reconciler" },
  });
}

function writeJournal(
  root: string,
  entry: CodexAutoJournalEntry,
  fileName = codexAutoJournalFileName(entry.id),
): void {
  const dir = join(root, ".swarm", "codex-auto-journals");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, fileName), `${JSON.stringify(entry, null, 2)}\n`, "utf8");
}

describe("CodexAutoJournalStore", () => {
  it("returns empty results when the journal directory does not exist", () => {
    const journalStore = store(makeRoot());
    expect(journalStore.list()).toEqual([]);
    expect(journalStore.read("missing")).toBeNull();
  });

  it("lists by actual-applied epoch then id and reads from fresh disk each call", () => {
    const root = makeRoot();
    const later = journal("tx:later", "2026-07-20T02:00:00.000Z");
    const sameTimeB = journal("tx:same-b", "2026-07-20T01:00:00.000Z");
    const sameTimeA = journal("tx:same-a", "2026-07-20T01:00:00.000Z");
    writeJournal(root, later);
    writeJournal(root, sameTimeB);

    const journalStore = store(root);
    expect(journalStore.list().map((entry) => entry.id)).toEqual([
      sameTimeB.id,
      later.id,
    ]);

    writeJournal(root, sameTimeA);
    expect(journalStore.read(sameTimeA.id)).toEqual(sameTimeA);
    expect(journalStore.list().map((entry) => entry.id)).toEqual([
      sameTimeA.id,
      sameTimeB.id,
      later.id,
    ]);
  });

  it("lists fractional appliedAt chronologically (not lexical) and equal-time by id", () => {
    const root = makeRoot();
    // Lexical trap: no-fraction Z sorts after .500Z incorrectly.
    const plain = journal("approve-01", "2026-07-20T05:00:00Z");
    const half = journal("approve-00", "2026-07-20T05:00:00.500Z");
    writeJournal(root, half);
    writeJournal(root, plain);
    const journalStore = store(root);
    const listed = journalStore.list();
    expect(listed.map((e) => e.appliedAt)).toEqual([
      "2026-07-20T05:00:00Z", // earlier instant
      "2026-07-20T05:00:00.500Z", // later .500
    ]);
    // Equal-time: approve-00 id < approve-01 id when same ms (use forced same appliedAt via rebuild)
    const sameA = { ...journal("tx-eq-a", "2026-07-20T06:00:00.000Z"), id: "approve-00" };
    const sameB = { ...journal("tx-eq-b", "2026-07-20T06:00:00.000Z"), id: "approve-01" };
    // rewrite with forced ids + matching filenames
    const dir = join(root, ".swarm", "codex-auto-journals");
    for (const f of readdirSync(dir)) {
      if (f.endsWith(".json")) rmSync(join(dir, f));
    }
    writeJournal(root, sameB, codexAutoJournalFileName(sameB.id));
    writeJournal(root, sameA, codexAutoJournalFileName(sameA.id));
    expect(store(root).list().map((e) => e.id)).toEqual([
      "approve-00",
      "approve-01",
    ]);
  });

  it("returns deep clones with no caller alias", () => {
    const root = makeRoot();
    const entry = journal("tx:alias", "2026-07-20T01:00:00.000Z");
    writeJournal(root, entry);
    const journalStore = store(root);

    const readResult = journalStore.read(entry.id)!;
    const listResult = journalStore.list()[0]!;
    (readResult.changedIds as string[]).push("mutated");
    (listResult.before[0]!.data as { currentLocation: string }).currentLocation = "mutated";

    expect(journalStore.read(entry.id)).toEqual(entry);
    expect(journalStore.list()).toEqual([entry]);
  });

  it("fails closed on invalid JSON and schema-invalid data", () => {
    const invalidJsonRoot = makeRoot();
    const invalidJsonDir = join(invalidJsonRoot, ".swarm", "codex-auto-journals");
    mkdirSync(invalidJsonDir, { recursive: true });
    writeFileSync(join(invalidJsonDir, "broken.json"), "{", "utf8");
    expect(() => store(invalidJsonRoot).list()).toThrow(/invalid JSON/);

    const invalidSchemaRoot = makeRoot();
    const invalidSchemaDir = join(invalidSchemaRoot, ".swarm", "codex-auto-journals");
    mkdirSync(invalidSchemaDir, { recursive: true });
    writeFileSync(join(invalidSchemaDir, "broken.json"), "{}", "utf8");
    expect(() => store(invalidSchemaRoot).read("missing"))
      .toThrow(/schema validation failed/);
  });

  it("fails closed on a non-canonical filename", () => {
    const root = makeRoot();
    writeJournal(root, journal("tx:name", "2026-07-20T01:00:00.000Z"), "wrong.json");
    expect(() => store(root).list())
      .toThrow(/canonical filename mismatch/);
  });

  it("fails closed on duplicate ids", () => {
    const root = makeRoot();
    const entry = journal("tx:duplicate", "2026-07-20T01:00:00.000Z");
    writeJournal(root, entry);
    writeJournal(root, entry, "zz-duplicate.json");
    expect(() => store(root).list()).toThrow(/duplicate journal id/);
  });

  it("fails closed when journals from different books are mixed", () => {
    const root = makeRoot();
    writeJournal(root, journal("tx:one", "2026-07-20T01:00:00.000Z", "book:one"));
    writeJournal(root, journal("tx:two", "2026-07-20T02:00:00.000Z", "book:two"));
    expect(() => store(root).read("missing"))
      .toThrow(/foreign journal/);
  });

  it("fails closed when a single journal belongs to another book", () => {
    const root = makeRoot();
    writeJournal(root, journal("tx:foreign", "2026-07-20T01:00:00.000Z", "book:foreign"));
    expect(() => store(root).list()).toThrow(/foreign journal/);
  });

  it("fails closed when every journal belongs to another book", () => {
    const root = makeRoot();
    writeJournal(root, journal("tx:foreign-a", "2026-07-20T01:00:00.000Z", "book:foreign"));
    writeJournal(root, journal("tx:foreign-b", "2026-07-20T02:00:00.000Z", "book:foreign"));
    expect(() => store(root).read("missing")).toThrow(/foreign journal/);
  });

  it("refuses a symlinked .swarm spine", (context) => {
    const root = makeRoot();
    const external = makeRoot();
    try {
      symlinkSync(external, join(root, ".swarm"), "dir");
    } catch (error) {
      if (isSymlinkPermissionError(error)) {
        context.skip();
        return;
      }
      throw error;
    }
    expect(() => store(root).list()).toThrow(/symlink/);
  });

  it("refuses a symlinked journal directory", (context) => {
    const root = makeRoot();
    const external = makeRoot();
    mkdirSync(join(root, ".swarm"), { recursive: true });
    try {
      symlinkSync(external, join(root, ".swarm", "codex-auto-journals"), "dir");
    } catch (error) {
      if (isSymlinkPermissionError(error)) {
        context.skip();
        return;
      }
      throw error;
    }
    expect(() => store(root).list()).toThrow(/symlink/);
  });

  it("refuses a symlinked JSON journal leaf", (context) => {
    const root = makeRoot();
    const external = makeRoot();
    const entry = journal("tx:linked", "2026-07-20T01:00:00.000Z");
    const externalFile = join(external, "journal.json");
    writeFileSync(externalFile, JSON.stringify(entry), "utf8");
    const dir = join(root, ".swarm", "codex-auto-journals");
    mkdirSync(dir, { recursive: true });
    try {
      symlinkSync(externalFile, join(dir, codexAutoJournalFileName(entry.id)), "file");
    } catch (error) {
      if (isSymlinkPermissionError(error)) {
        context.skip();
        return;
      }
      throw error;
    }
    expect(() => store(root).read(entry.id)).toThrow(/symlink/);
  });

  it("refuses a dangling JSON journal symlink", (context) => {
    const root = makeRoot();
    const dir = join(root, ".swarm", "codex-auto-journals");
    mkdirSync(dir, { recursive: true });
    try {
      symlinkSync(
        join(root, "does-not-exist.json"),
        join(dir, "dangling.json"),
        "file",
      );
    } catch (error) {
      if (isSymlinkPermissionError(error)) {
        context.skip();
        return;
      }
      throw error;
    }
    expect(() => store(root).list()).toThrow(/symlink/);
  });
});
